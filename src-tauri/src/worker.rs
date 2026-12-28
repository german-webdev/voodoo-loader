use super::*;
use aria::Aria;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Info {
    phase: String,
    seeds: Option<u64>,
    peers: Option<u64>,
    connections: Option<u64>,
    upload: String,
    uploaded: String,
    last_change: u64,
    downloaded: u64,
    trackers: Vec<String>,
    files: Vec<String>,
    sources: Vec<String>,
    checked_at: u64,
}
fn activity(x: &mut QueueItem, v: &Value, metadata: bool, done: u64, speed: u64) {
    let info = &mut x.info;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    if info.downloaded != done {
        info.last_change = now;
        info.downloaded = done;
    }
    info.connections = v["connections"].as_str().and_then(|s| s.parse().ok());
    info.seeds = v["numSeeders"]
        .as_str()
        .and_then(|s| s.parse().ok())
        .or(info.seeds);
    info.upload = format!("{}/s", bytes(number(&v["uploadSpeed"])));
    info.uploaded = bytes(number(&v["uploadLength"]));
    info.phase = if v["status"] == "complete" {
        "done"
    } else if v["verifyIntegrityPending"] == "true" || v["verifiedLength"].is_string() {
        "check"
    } else if metadata {
        "meta"
    } else if speed > 0 {
        "transfer"
    } else if !v["infoHash"].is_null() && info.connections == Some(0) {
        "search"
    } else if info.connections.unwrap_or(0) > 0 {
        "idle"
    } else {
        "connect"
    }
    .into();
    let host = |u: &Value| {
        url::Url::parse(u.as_str()?)
            .ok()?
            .host_str()
            .map(str::to_string)
    };
    info.trackers = v["bittorrent"]["announceList"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|x| x.as_array().into_iter().flatten())
        .filter_map(host)
        .take(16)
        .collect();
    info.sources = v["files"][0]["uris"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|u| host(&u["uri"]))
        .take(12)
        .collect();
}

fn peers(rpc: &Aria, gid: &str, x: &mut QueueItem, s: &Value) {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    if s["infoHash"].is_null()
        || s["status"] != "active"
        || now.saturating_sub(x.info.checked_at) < 3
    {
        return;
    }
    x.info.checked_at = now;
    let list = rpc.call("getPeers", vec![json!(gid)]).ok();
    x.info.peers = list.as_ref().and_then(Value::as_array).map(|p| {
        let seeds = p.iter().filter(|v| v["seeder"] == "true").count();
        x.info.seeds = Some(seeds as u64);
        (p.len() - seeds) as u64
    });
}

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
                "connections",
                "numSeeders",
                "uploadSpeed",
                "uploadLength",
                "verifiedLength",
                "verifyIntegrityPending"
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
    activity(x, v, metadata, done, speed);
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
    if !metadata {
        files::track(x, &selected, done);
        x.info.files = selected
            .iter()
            .filter_map(|s| Path::new(s).file_name()?.to_str().map(str::to_owned))
            .take(120)
            .collect();
    }
    if let Some(name) = v["bittorrent"]["info"]["name"].as_str() {
        x.file_name = name.into();
    } else if !metadata {
        if let Some(name) = selected.first().and_then(|p| Path::new(p).file_name()) {
            x.file_name = x
                .options
                .file_name
                .as_ref()
                .map(|n| files::named(n, &name.to_string_lossy()))
                .unwrap_or_else(|| name.to_string_lossy().into_owned());
        }
    }
    if state == "complete" {
        files::finish(x, &selected, !v["infoHash"].is_null())?;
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
    fn sync(
        &mut self,
        work: &mut [QueueItem],
        running: bool,
        detach: &HashSet<String>,
        data: Option<&Path>,
    ) -> Result<(), String> {
        if self.rpc.is_none() && running {
            self.rpc = Some(Aria::online(&aria::binary()?, data)?);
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
            if detach.contains(id)
                || item.as_ref().is_none_or(|x| {
                    matches!(x.status.as_str(), "Canceled" | "Failed" | "Completed")
                })
            {
                if !matches!(s["status"].as_str(), Some("error" | "removed" | "complete")) {
                    let _ = rpc.call("forceRemove", vec![json!(gid)]);
                    if !status(rpc, gid).is_ok_and(|v| {
                        matches!(v["status"].as_str(), Some("error" | "removed" | "complete"))
                    }) {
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
            if wanted {
                peers(rpc, gid, x, &s);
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
            if running
                && !detach.contains(&x.id)
                && x.status == "Downloading"
                && !self.gids.contains_key(&x.id)
                && rpc.ready_for(x)
            {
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

pub fn spawn(app: AppHandle, store: Arc<QueueStore>) -> thread::JoinHandle<bool> {
    let handle = thread::spawn(move || {
        let mut worker = Worker::default();
        let mut previous = Vec::new();
        let mut last = std::time::Instant::now();
        #[cfg(windows)]
        let mut save_failed = false;
        while !store.exit.load(std::sync::atomic::Ordering::Acquire) {
            #[cfg(windows)]
            if updater::check_setup(&app, &store, &mut save_failed) {
                // Do not schedule more transfers while Tauri dispatches Exit.
                while !store.exit.load(std::sync::atomic::Ordering::Acquire) {
                    thread::sleep(Duration::from_millis(25));
                }
                break;
            }
            tick(&store, &mut worker, |snapshot| {
                let _ = emit_snapshot(&app, snapshot);
            });
            if last.elapsed() >= Duration::from_secs(3) {
                if let Err(e) = session::checkpoint(&store, &mut previous) {
                    let _ = app.emit(
                        "desktop-error",
                        format!("Не удалось сохранить очередь: {e}"),
                    );
                }
                last = std::time::Instant::now();
            }
            thread::sleep(Duration::from_millis(300));
        }
        finish(worker, &store)
    });
    // Shutdown joins this thread before the WebView runtime exits.
    handle
}

fn finish(worker: Worker, store: &QueueStore) -> bool {
    #[cfg(windows)]
    let stopped = worker.rpc.is_none_or(Aria::shutdown);
    #[cfg(not(windows))]
    let stopped = {
        drop(worker);
        true
    };
    // Always save, including after a failed stop. Only a clean stop AND
    // successful final checkpoint allow setup to proceed.
    if let Err(e) = session::checkpoint(store, &mut Vec::new()) {
        eprintln!("Queue save failed: {e}");
        return false;
    }
    stopped
}

fn tick(store: &QueueStore, worker: &mut Worker, emit: impl FnOnce(&QueueSnapshot)) {
    let _gate = store.gate.lock().unwrap();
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
    let detach = store.detach.lock().unwrap().clone();
    let data = store.disk.get().and_then(|path| path.parent());
    if let Err(e) = worker.sync(&mut work, running, &detach, data) {
        for x in &mut work {
            if x.status == "Downloading" || worker.gids.contains_key(&x.id) {
                fail(x, e.clone());
            }
        }
        *worker = Worker::default();
    }
    *store.live.lock().unwrap() = worker.gids.keys().cloned().collect();
    let snapshot = {
        let mut q = store.runtime.lock().unwrap();
        let mut messages = vec![];
        for (res, original) in work.into_iter().zip(before) {
            let Some(x) = q.items.iter_mut().find(|x| x.id == res.id) else {
                continue;
            };
            x.storage = res.storage;
            x.info = res.info;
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
            q.is_paused = false;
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
    fn shutdown_requires_a_successful_final_save() {
        let dir = tempfile::tempdir().unwrap();
        let store = QueueStore::default();
        store
            .disk
            .set(dir.path().join("missing/queue.json"))
            .unwrap();
        assert!(!finish(Worker::default(), &store));
    }

    #[test]
    #[ignore = "requires local seeder and HTTP fixture: node scripts/test-engine.cjs"]
    fn real_transfers() {
        let source = std::path::PathBuf::from(std::env::var("VL_SOURCE").unwrap());
        let expected = std::fs::read(source.join("payload.bin")).unwrap();
        let data = STANDARD.encode(std::fs::read(source.join("demo.torrent")).unwrap());
        let root = tempfile::tempdir().unwrap();
        let base = std::env::var("VL_HTTP").unwrap();
        {
            let store = QueueStore::default();
            let mut worker = Worker {
                rpc: Some(Aria::spawn(&aria::binary().unwrap(), true).unwrap()),
                ..Default::default()
            };
            for i in 0..5 {
                insert_tasks(
                    &store,
                    vec![format!("{base}/payload.bin")],
                    root.path().join(format!("dst{i}")).display().to_string(),
                    aria::Options::default(),
                )
                .unwrap();
            }
            store.runtime.lock().unwrap().is_running = true;
            for _ in 0..120 {
                tick(&store, &mut worker, |_| {});
                if !store.runtime.lock().unwrap().is_running {
                    break;
                }
                thread::sleep(Duration::from_millis(100));
            }
            for i in 0..5 {
                assert!(
                    std::fs::read(root.path().join(format!("dst{i}/payload.bin"))).unwrap()
                        == expected
                );
            }
            eprintln!("5 parallel transfers: destinations verified");
        }
        {
            let store = QueueStore::default();
            let mut worker = Worker {
                rpc: Some(Aria::spawn(&aria::binary().unwrap(), true).unwrap()),
                ..Default::default()
            };
            for i in 0..2 {
                insert_tasks(
                    &store,
                    vec![format!("{base}/payload.bin")],
                    root.path().join(format!("swap{i}")).display().to_string(),
                    aria::Options::default(),
                )
                .unwrap();
            }
            insert_tasks(
                &store,
                vec!["local.torrent".into()],
                root.path().join("swapped").display().to_string(),
                aria::Options {
                    torrent: Some(Arc::new(data.clone())),
                    ..Default::default()
                },
            )
            .unwrap();
            {
                let mut q = store.runtime.lock().unwrap();
                q.max_simultaneous_downloads = 2;
                q.is_running = true;
            }
            tick(&store, &mut worker, |_| {});
            let (victim, chosen) = {
                let mut q = store.runtime.lock().unwrap();
                let a = q.items[0].id.clone();
                let c = q.items[2].id.clone();
                assert_eq!(q.items[2].status, "Queued");
                task_control::apply(&mut q, task_control::TaskAction::Start, &c, Some(&a), 2)
                    .unwrap();
                (a, c)
            };
            tick(&store, &mut worker, |_| {});
            thread::sleep(Duration::from_millis(450));
            let rpc = worker.rpc.as_ref().unwrap();
            assert_eq!(
                status(rpc, &worker.gids[&victim]).unwrap()["status"],
                "paused"
            );
            assert_eq!(
                status(rpc, &worker.gids[&chosen]).unwrap()["status"],
                "active"
            );
            eprintln!("2 slots: verified preemption via RPC");
        }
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
            if name == "http" {
                opts.file_name = Some("Мой файл".into());
            }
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
                if matches!(name, "http" | "torrent" | "magnet")
                    && !paused
                    && x.progress > 0.
                    && x.progress < 80.
                {
                    store.runtime.lock().unwrap().is_running = false;
                    tick(&store, &mut worker, |_| {});
                    thread::sleep(Duration::from_millis(450));
                    let gid = worker.gids.values().next().unwrap();
                    assert_eq!(
                        status(worker.rpc.as_ref().unwrap(), gid).unwrap()["status"],
                        "paused"
                    );
                    drop(worker);
                    let path = root.path().join("session.json");
                    store.disk.set(path.clone()).unwrap();
                    store.runtime.lock().unwrap().is_paused = true;
                    session::checkpoint(&store, &mut vec![]).unwrap();
                    let mut restored = session::decode(&std::fs::read(path).unwrap()).unwrap();
                    assert!(restored.is_paused);
                    let id = restored.items[0].id.clone();
                    task_control::apply(
                        &mut restored,
                        task_control::TaskAction::Start,
                        &id,
                        None,
                        5,
                    )
                    .unwrap();
                    assert!(restored.is_running && !restored.is_paused);
                    *store.runtime.lock().unwrap() = restored;
                    worker = Worker {
                        rpc: Some(Aria::spawn(&aria::binary().unwrap(), true).unwrap()),
                        ..Default::default()
                    };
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
            if name == "http" {
                assert_eq!(x.file_name, "Мой файл.bin");
                assert!(source.join("ranged").is_file(), "lost partial download");
            }
            assert!(std::fs::read(x.path.unwrap()).unwrap() == expected);
            if matches!(name, "http" | "torrent" | "magnet") {
                assert!(paused, "missed restart for {name}");
            }
            eprintln!("{name}: byte-for-byte match {}", expected.len());
        }
    }
}

#[cfg(all(test, windows))]
mod nsis_test;
