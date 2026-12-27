use super::*;
use aria::Aria;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

pub fn schedule(q: &mut QueueRuntime) {
    if !q.is_running {
        return;
    }
    let mut count = q.items.iter().filter(|x| x.status == "Downloading").count();
    for x in &mut q.items {
        if q.max_simultaneous_downloads > 0 && count >= q.max_simultaneous_downloads as usize {
            break;
        }
        if x.status == "Queued" {
            x.status = "Downloading".into();
            count += 1;
        }
    }
}

fn bytes(n: u64) -> String {
    if n >= 1 << 30 {
        format!("{:.2} GB", n as f64 / 1073741824.)
    } else if n >= 1 << 20 {
        format!("{:.2} MB", n as f64 / 1048576.)
    } else if n >= 1024 {
        format!("{:.1} KB", n as f64 / 1024.)
    } else {
        format!("{n} B")
    }
}

fn status(rpc: &Aria, gid: &str) -> Result<Value, String> {
    rpc.call(
        "tellStatus",
        vec![
            json!(gid),
            json!([
                "status",
                "totalLength",
                "completedLength",
                "downloadSpeed",
                "files",
                "errorCode",
                "followedBy",
                "bittorrent",
                "infoHash",
                "connections"
            ]),
        ],
    )
}

fn number(v: &Value) -> u64 {
    v.as_str().and_then(|s| s.parse().ok()).unwrap_or_default()
}
fn why(code: &str) -> &'static str {
    match code {
        "2" => "Тайм-аут соединения",
        "3" => "Файл не найден",
        "6" => "Проблема сети",
        "8" => "Сервер не поддерживает докачку",
        "9" => "Недостаточно места",
        "13" => "Файл уже существует",
        "16" => "Ошибка записи",
        "18" => "Невозможно создать папку",
        "19" => "Не удалось разрешить имя сервера",
        "22" => "Ошибка HTTP",
        "23" => "Слишком много перенаправлений",
        "24" => "Требуется авторизация",
        "25" => "Не удалось разобрать метаданные",
        "29" => "Сервер временно недоступен",
        "32" => "Неверная контрольная сумма",
        _ => "Ошибка загрузки",
    }
}

fn update(x: &mut QueueItem, v: &Value) -> Result<(), String> {
    let state = v["status"].as_str().ok_or("Нет статуса aria2c")?;
    if state == "error" || state == "removed" {
        let code = v["errorCode"].as_str().unwrap_or("?");
        return Err(format!("{} · aria2c {code}", why(code)));
    }
    let metadata = x.url.starts_with("magnet:") && v["bittorrent"]["info"]["name"].is_null();
    if metadata && state == "complete" {
        return Err("Нет данных после получения метаданных".into());
    }
    let total = number(&v["totalLength"]);
    let done = number(&v["completedLength"]);
    let speed = number(&v["downloadSpeed"]);
    x.total_size = if metadata {
        "Метаданные".into()
    } else if total == 0 {
        bytes(done)
    } else {
        bytes(total)
    };
    x.progress = if total == 0 || metadata {
        0.
    } else {
        (done as f64 * 100. / total as f64).min(99.9) as f32
    };
    x.speed = if speed == 0 {
        "0 MB/s".into()
    } else {
        format!("{}/s", bytes(speed))
    };
    x.eta = if speed > 0 && total > done {
        let t = (total - done) / speed;
        format!("{:02}:{:02}:{:02}", t / 3600, t / 60 % 60, t % 60)
    } else {
        "--".into()
    };
    let selected: Vec<_> = v["files"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|f| f["selected"] != "false")
        .filter_map(|f| f["path"].as_str())
        .filter(|p| !p.is_empty())
        .collect();
    if let Some(name) = v["bittorrent"]["info"]["name"].as_str() {
        x.file_name = name.into();
    } else if !metadata {
        if let Some(name) = selected.first().and_then(|p| Path::new(p).file_name()) {
            x.file_name = name.to_string_lossy().into_owned();
        }
    }
    if state == "complete" {
        let root = std::fs::canonicalize(&x.destination).map_err(|_| "Папка не найдена")?;
        if selected.is_empty() {
            return Err("Движок не вернул путь к файлу".into());
        }
        for path in &selected {
            let canon = std::fs::canonicalize(path).map_err(|_| "Файл не найден на диске")?;
            if !canon.starts_with(&root) || !canon.is_file() {
                return Err("Некорректный путь результата".into());
            }
        }
        x.path = Some(selected[0].to_owned());
        x.progress = 100.;
        x.status = "Completed".into();
        x.speed = "0 MB/s".into();
        x.eta = "--".into();
    }
    Ok(())
}

#[derive(Default)]
pub struct Worker {
    rpc: Option<Aria>,
    gids: HashMap<String, String>,
}

impl Worker {
    fn sync(&mut self, work: &mut [QueueItem], running: bool) -> Result<(), String> {
        if self.rpc.is_none() && running {
            self.rpc = Some(Aria::spawn(&aria::binary()?, false)?);
        }
        let Some(rpc) = self.rpc.as_mut() else {
            return Ok(());
        };
        if !rpc.healthy() {
            return Err("aria2c неожиданно завершился".into());
        }
        // Pause or remove old transfers before filling any vacated slots.
        let mut forget = vec![];
        for (id, gid) in &mut self.gids {
            let item = work.iter_mut().find(|x| &x.id == id);
            let mut s = status(rpc, gid)?;
            if let Some(next) = s["followedBy"][0].as_str() {
                let old = std::mem::replace(gid, next.to_owned());
                let _ = rpc.call("removeDownloadResult", vec![json!(old)]);
                s = status(rpc, gid)?;
            }
            if item
                .as_ref()
                .is_none_or(|x| matches!(x.status.as_str(), "Canceled" | "Failed" | "Completed"))
            {
                if !matches!(s["status"].as_str(), Some("error" | "removed" | "complete")) {
                    if rpc.call("forceRemove", vec![json!(gid)]).is_err() {
                        // A magnet may have just switched to its payload GID.
                        continue;
                    }
                }
                forget.push(id.clone());
                continue;
            }
            let x = item.unwrap();
            let wanted = running && x.status == "Downloading";
            match s["status"].as_str() {
                Some("active" | "waiting") if !wanted => {
                    // Completion can race a pause. Reconcile this GID on the next tick.
                    let _ = rpc.call("forcePause", vec![json!(gid)]);
                }
                Some("paused") if wanted => {
                    let _ = rpc.call("unpause", vec![json!(gid)]);
                }
                _ => {}
            }
            if let Err(e) = update(x, &s) {
                fail(x, e);
            }
            if !wanted {
                x.speed = "0 MB/s".into();
                x.eta = "--".into();
            }
            if matches!(x.status.as_str(), "Completed" | "Failed") {
                let _ = rpc.call("removeDownloadResult", vec![json!(gid)]);
                forget.push(id.clone());
            }
        }
        for id in forget {
            self.gids.remove(&id);
        }
        for x in work {
            if running && x.status == "Downloading" && !self.gids.contains_key(&x.id) {
                match rpc.add(x) {
                    Ok(gid) => {
                        self.gids.insert(x.id.clone(), gid);
                    }
                    Err(e) => {
                        fail(x, e);
                    }
                }
            }
        }
        Ok(())
    }
}

fn fail(x: &mut QueueItem, msg: String) {
    x.error = Some(msg);
    x.status = "Failed".into();
    x.speed = "0 MB/s".into();
    x.eta = "--".into();
    x.attempts += 1;
}

pub fn spawn(app: AppHandle, store: Arc<QueueStore>) -> thread::JoinHandle<()> {
    let handle = thread::spawn(move || {
        let mut worker = Worker::default();
        while !store.exit.load(std::sync::atomic::Ordering::Acquire) {
            tick(&store, &mut worker, |snapshot| {
                let _ = emit_snapshot(&app, snapshot);
            });
            thread::sleep(Duration::from_millis(300));
        }
    });
    // Shutdown joins this thread before the WebView runtime exits.
    handle
}

fn tick(store: &QueueStore, worker: &mut Worker, emit: impl FnOnce(&QueueSnapshot)) {
    let (mut work, running) = {
        let mut q = store.runtime.lock().unwrap();
        if !q.is_running && worker.gids.is_empty() {
            return;
        }
        schedule(&mut q);
        (q.items.clone(), q.is_running)
    };
    // Never block a GUI command on a network call or engine startup.
    let before = work.iter().map(|x| x.status.clone()).collect::<Vec<_>>();
    if let Err(e) = worker.sync(&mut work, running) {
        for x in &mut work {
            if x.status == "Downloading" || worker.gids.contains_key(&x.id) {
                fail(x, e.clone());
            }
        }
        *worker = Worker::default();
    }
    let snapshot = {
        let mut q = store.runtime.lock().unwrap();
        let mut messages = vec![];
        for (res, original) in work.into_iter().zip(before) {
            let Some(x) = q.items.iter_mut().find(|x| x.id == res.id) else {
                continue;
            };
            if x.status != original
                && (!matches!(res.status.as_str(), "Failed" | "Completed")
                    || x.status == "Canceled")
            {
                continue;
            }
            if original != res.status {
                messages.push((
                    if res.error.is_some() {
                        "ERROR"
                    } else {
                        "SUCCESS"
                    },
                    format!(
                        "{} · {}",
                        res.file_name,
                        res.error.as_deref().unwrap_or("Готово")
                    ),
                ));
            }
            x.path = res.path;
            x.file_name = res.file_name;
            x.status = res.status;
            x.error = res.error;
            x.speed = res.speed;
            x.progress = res.progress;
            x.total_size = res.total_size;
            x.eta = res.eta;
            x.attempts = res.attempts;
        }
        for (level, msg) in messages {
            push_log(&mut q, level, msg);
        }
        if !q.items.iter().any(|i| is_active_status(&i.status)) {
            q.is_running = false;
        }
        snapshot_from_runtime(&q)
    };
    emit(&snapshot);
}
#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    #[test]
    #[ignore = "requires local seeder and HTTP fixture: node scripts/test-engine.cjs"]
    fn real_transfers() {
        let source = std::path::PathBuf::from(std::env::var("VL_SOURCE").unwrap());
        let expected = std::fs::read(source.join("payload.bin")).unwrap();
        let data = STANDARD.encode(std::fs::read(source.join("demo.torrent")).unwrap());
        let root = tempfile::tempdir().unwrap();
        let base = std::env::var("VL_HTTP").unwrap();
        for (name, url) in [
            ("http", format!("{base}/redirect")),
            ("404", format!("{base}/missing")),
            ("torrent", "local.torrent".to_owned()),
            ("selection", "multi.torrent".to_owned()),
            ("remote", format!("{base}/demo.torrent")),
            ("magnet", std::env::var("VL_MAGNET").unwrap()),
        ] {
            let store = QueueStore::default();
            let mut worker = Worker {
                rpc: Some(Aria::spawn(&aria::binary().unwrap(), true).unwrap()),
                ..Default::default()
            };
            let mut opts = aria::Options {
                connections: 16,
                splits: 16,
                chunk_size: "1M".into(),
                user_agent: "Mozilla/5.0".into(),
                ..Default::default()
            };
            if name == "torrent" {
                opts.torrent = Some(Arc::new(data.clone()));
                opts.selection = vec![1];
            }
            if name == "selection" {
                opts.torrent = Some(Arc::new(
                    STANDARD.encode(std::fs::read(source.join("multi.torrent")).unwrap()),
                ));
                opts.selection = vec![2];
            }
            let dst = root.path().join(name);
            insert_tasks(&store, vec![url], dst.display().to_string(), opts).unwrap();
            store.runtime.lock().unwrap().is_running = true;
            let mut paused = false;
            for i in 0..500 {
                tick(&store, &mut worker, |_| {});
                let x = store.runtime.lock().unwrap().items[0].clone();
                if i % 50 == 0 {
                    eprintln!("{name}: {} {} {}%", x.status, x.total_size, x.progress);
                }
                if name == "http" && !paused && x.progress > 0. && x.progress < 100. {
                    store.runtime.lock().unwrap().is_running = false;
                    tick(&store, &mut worker, |_| {});
                    thread::sleep(Duration::from_millis(450));
                    let gid = worker.gids.values().next().unwrap();
                    assert_eq!(
                        status(worker.rpc.as_ref().unwrap(), gid).unwrap()["status"],
                        "paused"
                    );
                    store.runtime.lock().unwrap().is_running = true;
                    paused = true;
                }
                if matches!(x.status.as_str(), "Completed" | "Failed") {
                    break;
                }
                thread::sleep(Duration::from_millis(120));
            }
            let x = store.runtime.lock().unwrap().items[0].clone();
            if name == "404" {
                assert_eq!(x.status, "Failed");
                assert!(x.path.is_none());
                continue;
            }
            assert_eq!(x.status, "Completed", "{name}: {:?}", x.error);
            let expected = if name == "selection" {
                assert!(x.path.as_ref().unwrap().ends_with("b.bin"));
                assert!(!dst.join("folder/a.bin").exists());
                &expected[524288..]
            } else {
                expected.as_slice()
            };
            assert!(std::fs::read(x.path.unwrap()).unwrap() == expected);
            if name == "http" {
                assert!(paused);
            }
            eprintln!("{name}: byte-for-byte match {}", expected.len());
        }
    }
}
