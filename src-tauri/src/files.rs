use super::*;
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
pub struct Storage {
    stage: Option<PathBuf>,
    partial: Vec<PathBuf>,
    results: Vec<Stamp>,
    replace: bool,
    #[serde(default)]
    resume: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Stamp {
    path: PathBuf,
    size: u64,
    modified: SystemTime,
}
fn stamp(path: &Path) -> Result<Stamp, String> {
    let md = fs::symlink_metadata(path).map_err(err)?;
    if !md.is_file() {
        return Err("Ожидался файл".into());
    }
    Ok(Stamp {
        path: path.to_owned(),
        size: md.len(),
        modified: md.modified().map_err(err)?,
    })
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn unchanged(f: &Stamp) -> bool {
    stamp(&f.path).is_ok_and(|s| s.size == f.size && s.modified == f.modified)
}

pub fn named(name: &str, source: &str) -> String {
    let source = percent_encoding::percent_decode_str(source).decode_utf8_lossy();
    let lower = source.to_ascii_lowercase();
    let ext = [
        "tar.gz", "tar.xz", "tar.bz2", "tar.zst", "tar.lz", "tar.lzma",
    ]
    .into_iter()
    .find(|e| lower.ends_with(&format!(".{e}")))
    .or_else(|| Path::new(lower.as_str()).extension()?.to_str())
    .unwrap_or("");
    if ext.is_empty()
        || ext.len() > 24
        || !ext.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'.')
        || name.to_ascii_lowercase().ends_with(&format!(".{ext}"))
    {
        name.to_owned()
    } else {
        format!("{name}.{ext}")
    }
}

fn safe(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    let mut parent = root.to_owned();
    for c in relative.components() {
        let Component::Normal(name) = c else {
            return false;
        };
        parent.push(name);
        if fs::symlink_metadata(&parent).is_ok_and(|m| m.is_symlink()) {
            return false;
        }
    }
    fs::canonicalize(root)
        .is_ok_and(|base| fs::canonicalize(path).is_ok_and(|p| p.starts_with(&base) && p != base))
}
pub fn stage(x: &mut QueueItem) -> Result<PathBuf, String> {
    let root = Path::new(&x.destination);
    fs::create_dir_all(root).map_err(err)?;
    if let Some(dir) = x.storage.stage.as_ref() {
        if dir.parent() != Some(root)
            || !dir
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .starts_with(".vl-")
            || !safe(root, dir)
        {
            return Err("Папка незавершённой загрузки недоступна".into());
        }
        if x.storage.resume && !x.storage.partial.iter().any(|p| p.is_file()) {
            return Err("Частичные данные не найдены. Выберите «Скачать заново».".into());
        }
        return Ok(dir.clone());
    }
    let dir = tempfile::Builder::new()
        .prefix(".vl-")
        .tempdir_in(root)
        .map_err(err)?
        .keep();
    x.storage.stage = Some(dir.clone());
    Ok(dir)
}
fn control(path: &Path) -> PathBuf {
    let mut p = path.as_os_str().to_owned();
    p.push(".aria2");
    p.into()
}
pub fn track(x: &mut QueueItem, paths: &[&str], done: u64) {
    if paths.is_empty() {
        return;
    }
    if let Some(dir) = &x.storage.stage {
        x.storage.partial = paths
            .iter()
            .map(PathBuf::from)
            .filter(|p| p.starts_with(dir))
            .collect();
        if done > 0 && !x.storage.partial.is_empty() {
            x.storage.resume = true;
        }
    }
}

fn vacant(path: &Path) -> Result<PathBuf, String> {
    if !path.try_exists().map_err(err)? {
        return Ok(path.to_owned());
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Недопустимый путь")?;
    let cut = name.rfind('.').filter(|i| *i > 0).unwrap_or(name.len());
    for i in 1..10000 {
        let p = path.with_file_name(format!("{} ({i}){}", &name[..cut], &name[cut..]));
        if !p.try_exists().map_err(err)? {
            return Ok(p);
        }
    }
    Err("Слишком много одноимённых файлов".into())
}

// Publish only complete, selected files; never merge a torrent with an existing directory.
pub fn finish(x: &mut QueueItem, paths: &[&str], bt: bool) -> Result<(), String> {
    let dir = x.storage.stage.clone().ok_or("Нет рабочей папки")?;
    let root = Path::new(&x.destination);
    let mut published = Vec::new();
    let mut top = None;
    for raw in paths {
        let src = Path::new(raw);
        if !safe(&dir, src) || !src.is_file() {
            return Err("Некорректный путь результата".into());
        }
        let mut relative = src.strip_prefix(&dir).map_err(err)?.components();
        let first = relative.next().ok_or("Нет имени")?.as_os_str();
        let tail = relative.as_path();
        let mut target = root.join(first);
        if !bt {
            if let Some(name) = &x.options.file_name {
                let new = named(name, &first.to_string_lossy());
                if !aria::safe_name(&new) {
                    return Err("Недопустимое имя файла".into());
                }
                target = root.join(new);
            }
        }
        if !tail.as_os_str().is_empty() {
            let folder = if let Some(ref folder) = top {
                folder
            } else {
                let chosen = if x.storage.replace {
                    target.clone()
                } else {
                    vacant(&target)?
                };
                if !chosen.exists() {
                    fs::create_dir(&chosen).map_err(err)?;
                }
                top.insert(chosen)
            };
            target = folder.join(tail);
            let parent = target.parent().ok_or("Нет папки")?;
            let mut current = root.to_path_buf();
            for c in parent.strip_prefix(root).map_err(err)?.components() {
                let Component::Normal(name) = c else {
                    return Err("Недопустимый путь".into());
                };
                current.push(name);
                if !current.exists() {
                    fs::create_dir(&current).map_err(err)?;
                }
                if !safe(root, &current) {
                    return Err("Небезопасный путь".into());
                }
            }
        }
        if x.storage.replace && target.exists() {
            if !x
                .storage
                .results
                .iter()
                .any(|f| f.path == target && unchanged(f))
                || !safe(root, &target)
            {
                return Err("Исходный файл изменился. Замена отменена.".into());
            }
            trash::delete(&target).map_err(err)?;
        }
        target = vacant(&target)?;
        if fs::hard_link(src, &target).is_err() {
            let mut out = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&target)
                .map_err(err)?;
            std::io::copy(&mut fs::File::open(src).map_err(err)?, &mut out).map_err(err)?;
            out.sync_all().map_err(err)?;
        }
        published.push(stamp(&target)?);
        let _ = fs::remove_file(src);
        let mut parent = src.parent();
        while let Some(p) = parent.filter(|p| *p != dir && p.starts_with(&dir)) {
            if fs::remove_dir(p).is_err() {
                break;
            }
            parent = p.parent();
        }
    }
    let _ = fs::remove_dir(&dir);
    let first = published.first().ok_or("Нет файлов")?;
    x.path = Some(first.path.display().to_string());
    x.file_name = top
        .as_ref()
        .unwrap_or(&first.path)
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    x.storage = Storage {
        results: published,
        ..Default::default()
    };
    Ok(())
}

fn listed(x: &QueueItem) -> Vec<PathBuf> {
    let mut list = x
        .storage
        .results
        .iter()
        .filter(|f| unchanged(f) && safe(Path::new(&x.destination), &f.path))
        .map(|f| f.path.clone())
        .collect::<Vec<_>>();
    if let Some(dir) = x
        .storage
        .stage
        .as_ref()
        .filter(|d| safe(Path::new(&x.destination), d))
    {
        for p in &x.storage.partial {
            if safe(dir, p) && p.is_file() {
                list.push(p.clone());
            }
            if let Ok(rel) = p.strip_prefix(dir) {
                if let Some(first) = rel.components().next() {
                    let ctl = control(&dir.join(first));
                    if ctl.is_file() && safe(dir, &ctl) {
                        list.push(ctl);
                    }
                }
            }
        }
    }
    list
}
fn candidates(q: &QueueRuntime, ids: &[String]) -> Vec<PathBuf> {
    let mut out = vec![];
    for x in &q.items {
        if ids.contains(&x.id) {
            out.extend(listed(x))
        }
    }
    out.sort();
    out.dedup();
    out.retain(|p| {
        !q.items
            .iter()
            .any(|i| !ids.contains(&i.id) && i.storage.results.iter().any(|f| f.path == *p))
    });
    out
}
#[tauri::command]
pub fn preview_files(state: State<'_, Arc<QueueStore>>, ids: Vec<String>) -> Vec<PathBuf> {
    candidates(&state.runtime.lock().unwrap(), &ids)
}

fn change(
    store: &QueueStore,
    ids: &[String],
    action: &str,
    approved: &[PathBuf],
    limit: u32,
) -> Result<QueueSnapshot, String> {
    let _gate = store.gate.lock().unwrap();
    let mut q = store.runtime.lock().unwrap();
    let choose = |x: &QueueItem| ids.contains(&x.id);
    if ids.is_empty() || q.items.iter().filter(|x| choose(x)).count() != ids.len() {
        return Err("Проверьте выбранные задачи".into());
    }
    if matches!(action, "trash" | "replace" | "copy") {
        if store.live.lock().unwrap().iter().any(|id| ids.contains(id)) {
            return Err("Передача ещё активна. Подождите и повторите.".into());
        }
        let paths = candidates(&q, ids);
        if approved != paths {
            return Err("Список файлов изменился. Откройте подтверждение заново.".into());
        }
        if action == "trash" {
            if paths.is_empty() {
                return Err("Нет файлов для удаления".into());
            }
            trash::delete_all(&paths).map_err(err)?;
        }
        if action == "replace"
            && q.items.iter().filter(|x| choose(x)).any(|x| {
                x.storage
                    .results
                    .iter()
                    .any(|f| f.path.exists() && !paths.contains(&f.path))
            })
        {
            return Err("Файл изменён или используется другой задачей".into());
        }
    }
    match action {
        "remove" | "trash" => q.items.retain(|x| !choose(x)),
        "pause" | "start" | "copy" | "replace" => {
            if action == "start" && q.is_paused {
                if !q
                    .items
                    .iter()
                    .any(|x| choose(x) && (is_active_status(&x.status) || x.status == "Paused"))
                {
                    return Err("Проверьте выбранные задачи".into());
                }
                task_control::split_global_pause(&mut q);
            }
            let mut start = false;
            for x in q.items.iter_mut().filter(|x| choose(x)) {
                match action {
                    "pause" if is_active_status(&x.status) => {
                        x.status = "Paused".into();
                        x.speed = "0 MB/s".into();
                        x.eta = "--".into();
                    }
                    "start" if matches!(x.status.as_str(), "Paused" | "Queued") => {
                        x.status = "Queued".into();
                        x.paused_by_queue = false;
                        start = true;
                    }
                    "copy" | "replace"
                        if matches!(x.status.as_str(), "Completed" | "Failed" | "Canceled") =>
                    {
                        let replace = action == "replace";
                        let old = x.storage.clone();
                        if replace {
                            let partial = listed(&QueueItem {
                                storage: Storage {
                                    results: vec![],
                                    ..old.clone()
                                },
                                destination: x.destination.clone(),
                                ..Default::default()
                            });
                            if !partial.is_empty() {
                                trash::delete_all(&partial).map_err(err)?;
                            }
                        }
                        x.storage = Storage {
                            replace,
                            results: if replace { old.results } else { vec![] },
                            ..Default::default()
                        };
                        x.info = Default::default();
                        reset_item_for_retry(x);
                        start = true;
                    }
                    _ => {}
                }
            }
            if start && action == "start" {
                q.items
                    .sort_by_key(|x| !(choose(x) && x.status == "Queued"));
            }
            if start && !q.is_paused {
                q.is_running = true;
                q.max_simultaneous_downloads = if action == "start" {
                    limit
                } else {
                    limit.clamp(1, 32)
                };
            }
        }
        _ => return Err("Неизвестная команда".into()),
    }
    if !q.items.iter().any(|x| is_active_status(&x.status)) {
        q.is_running = false;
        q.is_paused = false
    }
    Ok(snapshot_from_runtime(&q))
}

#[tauri::command]
pub async fn batch(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    ids: Vec<String>,
    action: String,
    approved: Vec<PathBuf>,
    limit: u32,
) -> Result<QueueSnapshot, String> {
    let store = state.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if action == "trash" {
            {
                let _gate = store.gate.lock().unwrap();
                let mut q = store.runtime.lock().unwrap();
                if candidates(&q, &ids) != approved || approved.is_empty() {
                    return Err("Проверьте список файлов".into());
                }
                for x in q
                    .items
                    .iter_mut()
                    .filter(|x| ids.contains(&x.id) && is_active_status(&x.status))
                {
                    x.status = "Paused".into();
                    x.speed = "0 MB/s".into();
                    x.eta = "--".into();
                }
                store.detach.lock().unwrap().extend(ids.iter().cloned());
            }
            for _ in 0..50 {
                if !store.live.lock().unwrap().iter().any(|id| ids.contains(id)) {
                    break;
                }
                thread::sleep(Duration::from_millis(100));
            }
        }
        let result = change(&store, &ids, &action, &approved, limit);
        if action == "trash" {
            store.detach.lock().unwrap().retain(|id| !ids.contains(id));
        }
        result
    })
    .await
    .map_err(err)??;
    emit_snapshot(&app, &result)?;
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn group_start_from_global_pause_uses_only_selected_slots() {
        let store = QueueStore::default();
        {
            let mut q = store.runtime.lock().unwrap();
            q.is_paused = true;
            for (id, status) in [
                ("a", "Downloading"),
                ("b", "Queued"),
                ("c", "Paused"),
                ("d", "Queued"),
            ] {
                q.items.push(QueueItem {
                    id: id.into(),
                    status: status.into(),
                    ..Default::default()
                });
            }
        }
        change(&store, &["b".into(), "c".into()], "start", &[], 0).unwrap();
        let mut q = store.runtime.lock().unwrap();
        worker::schedule(&mut q);
        assert!(q.is_running && !q.is_paused);
        for item in &q.items {
            let selected = matches!(item.id.as_str(), "b" | "c");
            assert_eq!(item.status, if selected { "Downloading" } else { "Paused" });
            assert_eq!(item.paused_by_queue, !selected);
        }
    }
    #[test]
    fn group_start_prioritizes_selected_without_interrupting_unselected() {
        let store = QueueStore::default();
        for (id, status) in [
            ("a", "Queued"),
            ("b", "Paused"),
            ("c", "Downloading"),
            ("d", "Queued"),
        ] {
            store.runtime.lock().unwrap().items.push(QueueItem {
                id: id.into(),
                status: status.into(),
                ..Default::default()
            });
        }
        let chosen = ["b".to_string(), "d".to_string()];
        change(&store, &chosen, "start", &[], 2).unwrap();
        change(&store, &chosen, "pause", &[], 2).unwrap();
        let q = store.runtime.lock().unwrap();
        assert_eq!(
            q.items
                .iter()
                .map(|x| (x.id.as_str(), x.status.as_str()))
                .collect::<Vec<_>>(),
            [
                ("b", "Paused"),
                ("d", "Paused"),
                ("a", "Queued"),
                ("c", "Downloading")
            ]
        );
    }
    #[test]
    fn suffix() {
        assert_eq!(named("Архив", "source.tar.xz"), "Архив.tar.xz");
        assert_eq!(named("test.xz", "source.xz"), "test.xz");
        assert_eq!(named("test", "no-extension"), "test");
    }
    #[test]
    fn unrelated_files_are_not_owned() {
        let dir = tempfile::tempdir().unwrap();
        let mut x = QueueItem {
            destination: dir.path().display().to_string(),
            ..Default::default()
        };
        let p = stage(&mut x).unwrap().join("test.bin");
        fs::write(&p, "data").unwrap();
        fs::write(dir.path().join("test.bin"), "old").unwrap();
        finish(&mut x, &[p.to_str().unwrap()], false).unwrap();
        let file = dir.path().join("test (1).bin");
        assert_eq!(listed(&x), vec![file.clone()]);
        fs::write(file, "changed").unwrap();
        assert!(listed(&x).is_empty());
    }
}
