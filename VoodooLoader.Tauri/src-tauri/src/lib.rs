use rfd::FileDialog;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

mod aria;
mod desktop;
mod dht;
mod files;
mod session;
#[cfg(windows)]
mod setup;
mod task_control;
mod updater;
mod worker;
const QUEUE_SNAPSHOT_EVENT: &str = "queue://snapshot";

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueueItem {
    id: String,
    selected: bool,
    file_name: String,
    url: String,
    destination: String,
    status: String,
    progress: f32,
    speed: String,
    eta: String,
    total_size: String,
    priority: String,
    attempts: u32,
    created_order: u64,
    #[serde(skip)]
    options: aria::Options,
    #[serde(skip)]
    storage: files::Storage,
    #[serde(default)]
    info: worker::Info,
    error: Option<String>,
    path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LogEntry {
    level: String,
    message: String,
    timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueueSnapshot {
    revision: u64,
    is_running: bool,
    is_paused: bool,
    items: Vec<QueueItem>,
    logs: Vec<LogEntry>,
}

#[derive(Default)]
struct QueueStore {
    runtime: Mutex<QueueRuntime>,
    disk: std::sync::OnceLock<std::path::PathBuf>,
    gate: Mutex<()>,
    live: Mutex<HashSet<String>>,
    detach: Mutex<HashSet<String>>,
    exit: std::sync::atomic::AtomicBool,
}

#[derive(Default)]
struct QueueRuntime {
    next_id: u64,
    is_running: bool,
    is_paused: bool,
    max_simultaneous_downloads: u32,
    close_to_tray: Option<bool>,
    items: Vec<QueueItem>,
    logs: Vec<LogEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreviewCommandInput {
    url: String,
    destination: String,
    file_name: Option<String>,
    auth_mode: String,
    token: Option<String>,
    username: Option<String>,
    password: Option<String>,
    extra_headers: Option<String>,
    continue_download: bool,
    max_connections: u32,
    connections: u32,
    splits: u32,
    chunk_size: Option<String>,
    user_agent: Option<String>,
}

fn now_timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    secs.to_string()
}

fn is_active_status(status: &str) -> bool {
    status.eq_ignore_ascii_case("queued") || status.eq_ignore_ascii_case("downloading")
}

fn is_retryable_status(status: &str) -> bool {
    status.eq_ignore_ascii_case("failed") || status.eq_ignore_ascii_case("canceled")
}

fn priority_rank(priority: &str) -> u8 {
    let normalized = priority.trim().to_ascii_lowercase();
    if normalized == "high" {
        0
    } else if normalized == "medium" {
        1
    } else if normalized == "low" {
        2
    } else {
        3
    }
}

fn file_name_from_url(url: &str) -> String {
    let without_fragment = url.split('#').next().unwrap_or(url);
    let without_query = without_fragment
        .split('?')
        .next()
        .unwrap_or(without_fragment);
    let trimmed = without_query.trim().trim_end_matches('/');
    if let Some(last) = trimmed.rsplit('/').next() {
        if !last.is_empty() {
            return last.to_string();
        }
    }
    "download.bin".to_string()
}

#[cfg(test)]
fn format_total_size(mb: u64) -> String {
    if mb >= 1024 {
        format!("{:.1} GB", (mb as f64) / 1024.0)
    } else {
        format!("{mb} MB")
    }
}

fn parse_url_lines(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(ToOwned::to_owned)
        .collect()
}

fn push_log(runtime: &mut QueueRuntime, level: &str, message: String) {
    runtime.logs.push(LogEntry {
        level: level.to_string(),
        message,
        timestamp: now_timestamp(),
    });

    if runtime.logs.len() > 250 {
        let drain = runtime.logs.len() - 250;
        runtime.logs.drain(0..drain);
    }
}

fn snapshot_from_runtime(runtime: &QueueRuntime) -> QueueSnapshot {
    // Called with the queue lock held. IPC replies and events can arrive out of order.
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    QueueSnapshot {
        revision: NEXT.fetch_add(1, Ordering::Relaxed),
        is_running: runtime.is_running,
        is_paused: runtime.is_paused,
        items: runtime.items.clone(),
        logs: runtime.logs.clone(),
    }
}

fn emit_snapshot(app: &AppHandle, snapshot: &QueueSnapshot) -> Result<(), String> {
    app.emit(QUEUE_SNAPSHOT_EVENT, snapshot)
        .map_err(|e| format!("failed to emit queue snapshot: {e}"))
}

fn reset_item_for_retry(item: &mut QueueItem) {
    item.status = "Queued".to_string();
    item.error = None;
    item.path = None;
    item.progress = 0.0;
    item.speed = "0 MB/s".to_string();
    item.eta = "--".to_string();
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn mask_secret(value: &str) -> String {
    if value.trim().is_empty() {
        String::new()
    } else {
        "******".to_string()
    }
}

fn mask_header_line(line: &str) -> String {
    if let Some((key, value)) = line.split_once(':') {
        let key_trimmed = key.trim();
        let key_lower = key_trimmed.to_ascii_lowercase();
        let value_trimmed = value.trim();
        if key_lower.contains("authorization")
            || key_lower.contains("token")
            || key_lower.contains("password")
            || key_lower.contains("cookie")
        {
            format!("{key_trimmed}: {}", mask_secret(value_trimmed))
        } else {
            format!("{key_trimmed}: {value_trimmed}")
        }
    } else {
        line.trim().to_string()
    }
}

fn add_extra_headers(args: &mut Vec<String>, raw: Option<&str>) {
    if let Some(raw_headers) = raw {
        for line in raw_headers.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let masked = mask_header_line(trimmed);
            args.push(format!("--header={}", shell_quote(&masked)));
        }
    }
}

#[tauri::command]
fn queue_snapshot(state: State<'_, Arc<QueueStore>>) -> QueueSnapshot {
    let runtime = state
        .runtime
        .lock()
        .expect("queue runtime mutex should not be poisoned");
    snapshot_from_runtime(&runtime)
}

fn insert_tasks(
    store: &QueueStore,
    urls: Vec<String>,
    destination: String,
    options: aria::Options,
) -> Result<QueueSnapshot, String> {
    if urls.is_empty() || urls.len() > 10000 {
        return Err("Укажите от 1 до 10000 ссылок".into());
    }
    if !std::path::Path::new(&destination).is_absolute()
        || destination.chars().any(char::is_control)
    {
        return Err("Выберите папку с абсолютным путём".into());
    }
    if options.user_agent.chars().any(char::is_control) {
        return Err("Некорректный User-Agent".into());
    }
    let mut tasks = vec![];
    for url in urls {
        let file_name = if let Some(data) = &options.torrent {
            let info = aria::parse(data)?;
            if options
                .selection
                .iter()
                .any(|i| *i == 0 || *i > info.files.len())
            {
                return Err("Нет такого файла в раздаче".into());
            }
            info.name
        } else {
            aria::validate_url(&url)?;
            if url.starts_with("magnet:") {
                url::Url::parse(&url)
                    .unwrap()
                    .query_pairs()
                    .find(|(k, _)| k == "dn")
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or("Magnet".to_owned())
            } else if let Some(name) = &options.file_name {
                if !aria::safe_name(name) {
                    return Err("Недопустимое имя файла".into());
                }
                files::named(name, &file_name_from_url(&url))
            } else {
                file_name_from_url(&url)
            }
        };
        tasks.push(QueueItem {
            file_name,
            url,
            destination: destination.clone(),
            status: "Queued".into(),
            speed: "0 MB/s".into(),
            eta: "--".into(),
            total_size: "—".into(),
            priority: "Medium".into(),
            options: options.clone(),
            ..Default::default()
        });
    }
    let mut q = store.runtime.lock().map_err(|_| "Queue unavailable")?;
    let count = q.items.len();
    for mut x in tasks {
        if q.items.iter().any(|r| {
            !is_retryable_status(&r.status)
                && r.status != "Completed"
                && r.destination == x.destination
                && r.url == x.url
                && r.options.torrent == x.options.torrent
                && r.options.file_name == x.options.file_name
        }) {
            continue;
        }
        q.next_id += 1;
        x.id = format!("q-{:06}", q.next_id);
        x.created_order = q.next_id;
        q.items.push(x);
    }
    let added = q.items.len() - count;
    if added == 0 {
        return Err("Уже в очереди".into());
    }
    push_log(&mut q, "INFO", format!("Добавлено: {added}"));
    Ok(snapshot_from_runtime(&q))
}

#[tauri::command]
fn add_queue_item(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    url: String,
    destination: String,
    file_name: Option<String>,
    options: Option<aria::Options>,
    torrent: Option<String>,
) -> Result<QueueSnapshot, String> {
    let mut opts = options.unwrap_or_default();
    opts.file_name = file_name;
    let url = if let Some(data) = torrent {
        opts.torrent = Some(Arc::new(data));
        "local.torrent".into()
    } else {
        url.trim().to_owned()
    };
    let result = insert_tasks(&state, vec![url], destination, opts)?;
    let _ = emit_snapshot(&app, &result);
    Ok(result)
}

#[tauri::command]
fn add_queue_items_from_text(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    text: String,
    destination: String,
    options: Option<aria::Options>,
) -> Result<QueueSnapshot, String> {
    let result = insert_tasks(
        &state,
        parse_url_lines(&text),
        destination,
        options.unwrap_or_default(),
    )?;
    let _ = emit_snapshot(&app, &result);
    Ok(result)
}

#[tauri::command]
fn downloads_folder(app: AppHandle) -> Result<String, String> {
    app.path()
        .download_dir()
        .map(|p| p.join("Voodoo Loader").display().to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_result(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    id: String,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let (path, dir) = {
        let q = state.runtime.lock().map_err(|_| "Queue unavailable")?;
        let x = q
            .items
            .iter()
            .find(|x| x.id == id && x.status == "Completed")
            .ok_or("Загрузка не завершена")?;
        (x.path.clone().ok_or("Нет файла")?, x.destination.clone())
    };
    let target = std::fs::canonicalize(&path).map_err(|_| "Нет файла")?;
    if !target.is_file()
        || !target.starts_with(std::fs::canonicalize(dir).map_err(|_| "Нет папки")?)
    {
        return Err("Проверьте путь".into());
    }
    let ext = target
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "png"
            | "jpeg"
            | "jpg"
            | "webp"
            | "gif"
            | "mp4"
            | "mp3"
            | "avi"
            | "mkv"
            | "wav"
            | "flac"
            | "ogg"
            | "pdf"
            | "txt"
            | "zip"
            | "7z"
            | "rar"
            | "webm"
            | "mov"
    ) {
        return app
            .opener()
            .reveal_item_in_dir(path)
            .map_err(|e| e.to_string());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !std::path::Path::new(&path).is_dir() {
        return Err("Папка ещё не создана".into());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_queue_item(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    id: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let before = runtime.items.len();
        runtime.items.retain(|item| item.id != id);
        if runtime.items.is_empty() {
            runtime.is_paused = false;
        }

        if before == runtime.items.len() {
            push_log(&mut runtime, "WARN", format!("Queue item not found: {id}"));
        } else {
            push_log(&mut runtime, "INFO", format!("Removed item: {id}"));
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn retry_queue_item(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    id: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let log_message = if let Some(idx) = runtime.items.iter().position(|item| item.id == id) {
            let item = &mut runtime.items[idx];
            if item.status.eq_ignore_ascii_case("downloading") {
                (
                    "WARN",
                    format!("Cannot retry active item: {}", item.file_name),
                )
            } else {
                reset_item_for_retry(item);
                ("INFO", format!("Retried item: {}", item.file_name))
            }
        } else {
            ("WARN", format!("Retry skipped: item not found ({id})"))
        };

        push_log(&mut runtime, log_message.0, log_message.1);

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn retry_failed_items(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let mut retried_count = 0usize;
        for item in runtime.items.iter_mut() {
            if is_retryable_status(&item.status) {
                reset_item_for_retry(item);
                retried_count += 1;
            }
        }

        if retried_count == 0 {
            push_log(&mut runtime, "WARN", "No failed items to retry".to_string());
        } else {
            push_log(
                &mut runtime,
                "INFO",
                format!("Retried {retried_count} failed item(s)"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn remove_failed_items(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let before = runtime.items.len();
        runtime
            .items
            .retain(|item| !is_retryable_status(&item.status));
        if runtime.items.is_empty() {
            runtime.is_paused = false;
        }
        let removed = before.saturating_sub(runtime.items.len());

        if removed == 0 {
            push_log(
                &mut runtime,
                "WARN",
                "No failed items to remove".to_string(),
            );
        } else {
            push_log(
                &mut runtime,
                "INFO",
                format!("Removed {removed} failed item(s)"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn set_queue_item_selected(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    id: String,
    selected: bool,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        if let Some(item) = runtime.items.iter_mut().find(|item| item.id == id) {
            item.selected = selected;
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn set_all_queue_items_selected(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    selected: bool,
    ids: HashSet<String>,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        for item in runtime.items.iter_mut() {
            if ids.contains(&item.id) {
                item.selected = selected;
            }
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn remove_selected_items(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    ids: HashSet<String>,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let before = runtime.items.len();
        runtime
            .items
            .retain(|item| !item.selected || !ids.contains(&item.id));
        if runtime.items.is_empty() {
            runtime.is_paused = false;
        }
        let removed = before.saturating_sub(runtime.items.len());

        if removed == 0 {
            push_log(
                &mut runtime,
                "WARN",
                "No selected items to remove".to_string(),
            );
        } else {
            push_log(
                &mut runtime,
                "INFO",
                format!("Removed {removed} selected item(s)"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn retry_selected_items(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    ids: HashSet<String>,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let mut retried_count = 0usize;
        for item in runtime.items.iter_mut() {
            if item.selected && ids.contains(&item.id) && is_retryable_status(&item.status) {
                reset_item_for_retry(item);
                retried_count += 1;
            }
        }

        if retried_count == 0 {
            push_log(
                &mut runtime,
                "WARN",
                "No selected failed items to retry".to_string(),
            );
        } else {
            push_log(
                &mut runtime,
                "INFO",
                format!("Retried {retried_count} selected item(s)"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn set_queue_item_priority(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    id: String,
    priority: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let normalized = priority.trim().to_ascii_lowercase();
        let resolved = if normalized == "high" {
            "High"
        } else if normalized == "low" {
            "Low"
        } else {
            "Medium"
        };

        if let Some(index) = runtime.items.iter().position(|item| item.id == id) {
            let file_name = {
                let item = &mut runtime.items[index];
                item.priority = resolved.to_string();
                item.file_name.clone()
            };
            push_log(
                &mut runtime,
                "INFO",
                format!("Priority updated: {} -> {}", file_name, resolved),
            );
        } else {
            push_log(
                &mut runtime,
                "WARN",
                format!("Priority update skipped: item not found ({id})"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn set_selected_items_priority(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    priority: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let normalized = priority.trim().to_ascii_lowercase();
        let resolved = if normalized == "high" {
            "High"
        } else if normalized == "low" {
            "Low"
        } else {
            "Medium"
        };

        let mut changed = 0usize;
        for item in runtime.items.iter_mut() {
            if item.selected {
                item.priority = resolved.to_string();
                changed += 1;
            }
        }

        if changed == 0 {
            push_log(
                &mut runtime,
                "WARN",
                "Priority change skipped: no selected items".to_string(),
            );
        } else {
            push_log(
                &mut runtime,
                "INFO",
                format!("Priority updated to {resolved} for {changed} selected item(s)"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn move_queue_item(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    id: String,
    direction: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        if let Some(index) = runtime.items.iter().position(|item| item.id == id) {
            let dir = direction.trim().to_ascii_lowercase();
            let mut target = index;
            if dir == "up" {
                target = index.saturating_sub(1);
            } else if dir == "down" {
                target = (index + 1).min(runtime.items.len().saturating_sub(1));
            } else if dir == "top" {
                target = 0;
            } else if dir == "bottom" {
                target = runtime.items.len().saturating_sub(1);
            }

            if target != index {
                runtime.items.swap(index, target);
            }

            push_log(
                &mut runtime,
                "INFO",
                format!("Moved item {id} ({direction})"),
            );
        } else {
            push_log(
                &mut runtime,
                "WARN",
                format!("Move skipped: item not found ({id})"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn reorder_queue_item(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    dragged_id: String,
    target_id: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let source_index = runtime.items.iter().position(|item| item.id == dragged_id);
        let target_index = runtime.items.iter().position(|item| item.id == target_id);

        if let (Some(source), Some(target)) = (source_index, target_index) {
            if source != target {
                let moved_item = runtime.items.remove(source);
                let final_target = target.min(runtime.items.len());
                runtime.items.insert(final_target, moved_item);
            }
            push_log(
                &mut runtime,
                "INFO",
                format!("Reordered item {dragged_id} relative to {target_id}"),
            );
        } else {
            push_log(
                &mut runtime,
                "WARN",
                format!("Reorder skipped: item not found ({dragged_id} -> {target_id})"),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn sort_queue(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    sort_by: String,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        let key = sort_by.trim().to_ascii_lowercase();
        if key == "extension" {
            runtime.items.sort_by(|a, b| {
                let ext_a = a
                    .file_name
                    .rsplit('.')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let ext_b = b
                    .file_name
                    .rsplit('.')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase();
                ext_a
                    .cmp(&ext_b)
                    .then(a.created_order.cmp(&b.created_order))
            });
            push_log(
                &mut runtime,
                "INFO",
                "Queue sorted by extension".to_string(),
            );
        } else if key == "priority" {
            runtime.items.sort_by(|a, b| {
                priority_rank(&a.priority)
                    .cmp(&priority_rank(&b.priority))
                    .then(a.created_order.cmp(&b.created_order))
            });
            push_log(&mut runtime, "INFO", "Queue sorted by priority".to_string());
        } else {
            runtime.items.sort_by_key(|item| item.created_order);
            push_log(
                &mut runtime,
                "INFO",
                "Queue sorted by date added".to_string(),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn start_queue(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    max_simultaneous_downloads: Option<u32>,
) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state.runtime.lock().map_err(|_| "Queue unavailable")?;
        if let Some(max) = max_simultaneous_downloads {
            runtime.max_simultaneous_downloads = max;
        }
        runtime.is_paused = false;
        runtime.is_running = runtime.items.iter().any(|it| is_active_status(&it.status));
        snapshot_from_runtime(&runtime)
    };
    let _ = emit_snapshot(&app, &snapshot);

    Ok(snapshot)
}

#[tauri::command]
fn pause_queue(app: AppHandle, state: State<'_, Arc<QueueStore>>) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;

        if runtime.is_running {
            runtime.is_running = false;
            runtime.is_paused = !runtime.items.is_empty();
            push_log(
                &mut runtime,
                "INFO",
                "Queue paused (resume with Start)".to_string(),
            );
        } else {
            push_log(
                &mut runtime,
                "WARN",
                "Pause ignored: queue is not running".to_string(),
            );
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn stop_queue(app: AppHandle, state: State<'_, Arc<QueueStore>>) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;
        runtime.is_running = false;
        runtime.is_paused = false;

        let mut canceled = 0usize;
        for item in runtime.items.iter_mut() {
            if is_active_status(&item.status) {
                item.status = "Canceled".to_string();
                item.speed = "0 MB/s".to_string();
                item.eta = "--".to_string();
                canceled += 1;
            }
        }

        if canceled > 0 {
            push_log(
                &mut runtime,
                "WARN",
                format!("Queue stopped: canceled {canceled} active item(s)"),
            );
        } else {
            push_log(&mut runtime, "INFO", "Queue stopped".to_string());
        }

        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn clear_logs(app: AppHandle, state: State<'_, Arc<QueueStore>>) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;
        runtime.logs.clear();
        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn clear_queue(app: AppHandle, state: State<'_, Arc<QueueStore>>) -> Result<QueueSnapshot, String> {
    let snapshot = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "queue runtime lock failed".to_string())?;
        runtime.items.clear();
        runtime.is_running = false;
        runtime.is_paused = false;
        push_log(&mut runtime, "INFO", "Queue cleared".to_string());
        snapshot_from_runtime(&runtime)
    };

    emit_snapshot(&app, &snapshot)?;
    Ok(snapshot)
}

#[tauri::command]
fn pick_folder() -> Option<String> {
    FileDialog::new()
        .pick_folder()
        .map(|path| path.display().to_string())
}

#[tauri::command]
fn pick_file() -> Option<String> {
    FileDialog::new()
        .add_filter("Executable", &["exe"])
        .pick_file()
        .map(|path| path.display().to_string())
}

#[tauri::command]
fn build_preview_command(input: PreviewCommandInput) -> Result<String, String> {
    if input.url.trim().is_empty() {
        return Err("URL is required for command preview".to_string());
    }

    let mut args = vec![
        "aria2c".to_string(),
        format!("--dir={}", shell_quote(input.destination.trim())),
    ];

    if let Some(file_name) = input.file_name.as_deref() {
        if !file_name.trim().is_empty() {
            args.push(format!("-o {}", shell_quote(file_name.trim())));
        }
    }

    if input.continue_download {
        args.push("-c".to_string());
    }

    if input.max_connections > 0 {
        args.push(format!(
            "--max-connection-per-server={}",
            input.max_connections
        ));
    }

    if input.connections > 0 {
        args.push(format!("-x {}", input.connections));
    }

    if input.splits > 0 {
        args.push(format!("-s {}", input.splits));
    }

    if let Some(chunk_size) = input.chunk_size.as_deref() {
        if !chunk_size.trim().is_empty() {
            args.push(format!("-k {}", shell_quote(chunk_size.trim())));
        }
    }

    if let Some(user_agent) = input.user_agent.as_deref() {
        if !user_agent.trim().is_empty() {
            args.push(format!("--user-agent={}", shell_quote(user_agent.trim())));
        }
    }

    let mode = input.auth_mode.trim().to_ascii_lowercase();
    if mode == "token" {
        if let Some(token) = input.token.as_deref() {
            if !token.trim().is_empty() {
                let header = format!("Authorization: Bearer {}", mask_secret(token));
                args.push(format!("--header={}", shell_quote(&header)));
            }
        }
    } else if mode == "basic" || mode == "login_password" {
        if let Some(user) = input.username.as_deref() {
            if !user.trim().is_empty() {
                args.push(format!("--http-user={}", shell_quote(user.trim())));
            }
        }
        if let Some(pass) = input.password.as_deref() {
            if !pass.trim().is_empty() {
                args.push(format!(
                    "--http-passwd={}",
                    shell_quote(&mask_secret(pass.trim()))
                ));
            }
        }
    }

    add_extra_headers(&mut args, input.extra_headers.as_deref());
    args.push(shell_quote(input.url.trim()));

    Ok(args.join(" "))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = Arc::<QueueStore>::default();
    #[cfg(windows)]
    let setup = setup::Shutdown::register();
    #[cfg(windows)]
    if setup.as_ref().is_some_and(setup::Shutdown::requested) {
        // A second launch during file replacement must not open the queue.
        return;
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            desktop::show(app)
        }))
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .setup(|app| {
            session::init(app.handle())?;
            desktop::init(app.handle());
            Ok(())
        })
        .on_window_event(desktop::window_event)
        .manage(store.clone())
        .manage(updater::Updater::default())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            aria::inspect_torrent,
            updater::install_update,
            desktop::preferences,
            desktop::disks,
            files::batch,
            files::preview_files,
            downloads_folder,
            open_result,
            open_folder,
            task_control::control_task,
            queue_snapshot,
            add_queue_item,
            add_queue_items_from_text,
            remove_queue_item,
            retry_queue_item,
            retry_failed_items,
            remove_failed_items,
            set_queue_item_selected,
            set_all_queue_items_selected,
            remove_selected_items,
            retry_selected_items,
            set_queue_item_priority,
            set_selected_items_priority,
            move_queue_item,
            reorder_queue_item,
            sort_queue,
            start_queue,
            pause_queue,
            stop_queue,
            clear_logs,
            clear_queue,
            pick_folder,
            pick_file,
            build_preview_command
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application");
    #[cfg(windows)]
    if let Some(signal) = setup {
        app.manage(signal);
    }
    let mut handle = Some(worker::spawn(app.handle().clone(), store.clone()));
    app.run(move |_app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            store.exit.store(true, std::sync::atomic::Ordering::Release);
            if let Some(h) = handle.take() {
                let _ready = h.join().unwrap_or(false);
                #[cfg(windows)]
                if _ready {
                    if let Some(signal) = _app.try_state::<setup::Shutdown>() {
                        signal.confirm();
                    }
                }
                #[cfg(any(windows, target_os = "linux"))]
                updater::after_shutdown(_app, _ready);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_url_lines_skips_comments_and_empty_lines() {
        let parsed = parse_url_lines(
            "
            # comment
            https://example.com/file1.bin

            https://example.com/file2.bin
            ",
        );

        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0], "https://example.com/file1.bin");
        assert_eq!(parsed[1], "https://example.com/file2.bin");
    }

    #[test]
    fn priority_rank_orders_known_values() {
        assert!(priority_rank("high") < priority_rank("medium"));
        assert!(priority_rank("medium") < priority_rank("low"));
        assert!(priority_rank("low") < priority_rank("unknown"));
    }

    #[test]
    fn format_total_size_switches_to_gb() {
        assert_eq!(format_total_size(512), "512 MB");
        assert_eq!(format_total_size(2048), "2.0 GB");
    }

    #[test]
    fn file_name_from_url_ignores_query_and_fragment() {
        assert_eq!(
            file_name_from_url("https://example.com/models/model.safetensors?download=1#section"),
            "model.safetensors"
        );
        assert_eq!(file_name_from_url("https://example.com/path/"), "path");
    }

    #[test]
    fn build_preview_command_masks_sensitive_token() {
        let input = PreviewCommandInput {
            url: "https://example.com/archive.zip".to_string(),
            destination: "C:\\Downloads".to_string(),
            file_name: None,
            auth_mode: "token".to_string(),
            token: Some("super-secret-token".to_string()),
            username: None,
            password: None,
            extra_headers: None,
            continue_download: true,
            max_connections: 0,
            connections: 8,
            splits: 8,
            chunk_size: Some("1M".to_string()),
            user_agent: Some("Mozilla/5.0".to_string()),
        };

        let command = build_preview_command(input).expect("preview command should be generated");
        assert!(command.contains("Authorization: Bearer"));
        assert!(!command.contains("super-secret-token"));
        assert!(command.contains("***"));
    }

    #[test]
    fn reorder_down_places_item_at_expected_target_index() {
        let mut items = vec![
            QueueItem {
                id: "q-1".to_string(),
                selected: false,
                file_name: "a.bin".to_string(),
                url: "https://example.com/a.bin".to_string(),
                destination: "C:\\Downloads".to_string(),
                status: "Queued".to_string(),
                progress: 0.0,
                speed: "0 MB/s".to_string(),
                eta: "--".to_string(),
                total_size: "1 MB".to_string(),
                priority: "Medium".to_string(),
                attempts: 0,
                created_order: 1,
                ..Default::default()
            },
            QueueItem {
                id: "q-2".to_string(),
                selected: false,
                file_name: "b.bin".to_string(),
                url: "https://example.com/b.bin".to_string(),
                destination: "C:\\Downloads".to_string(),
                status: "Queued".to_string(),
                progress: 0.0,
                speed: "0 MB/s".to_string(),
                eta: "--".to_string(),
                total_size: "1 MB".to_string(),
                priority: "Medium".to_string(),
                attempts: 0,
                created_order: 2,
                ..Default::default()
            },
            QueueItem {
                id: "q-3".to_string(),
                selected: false,
                file_name: "c.bin".to_string(),
                url: "https://example.com/c.bin".to_string(),
                destination: "C:\\Downloads".to_string(),
                status: "Queued".to_string(),
                progress: 0.0,
                speed: "0 MB/s".to_string(),
                eta: "--".to_string(),
                total_size: "1 MB".to_string(),
                priority: "Medium".to_string(),
                attempts: 0,
                created_order: 3,
                ..Default::default()
            },
            QueueItem {
                id: "q-4".to_string(),
                selected: false,
                file_name: "d.bin".to_string(),
                url: "https://example.com/d.bin".to_string(),
                destination: "C:\\Downloads".to_string(),
                status: "Queued".to_string(),
                progress: 0.0,
                speed: "0 MB/s".to_string(),
                eta: "--".to_string(),
                total_size: "1 MB".to_string(),
                priority: "Medium".to_string(),
                attempts: 0,
                created_order: 4,
                ..Default::default()
            },
        ];

        let source = items
            .iter()
            .position(|item| item.id == "q-2")
            .expect("source index should exist");
        let target = items
            .iter()
            .position(|item| item.id == "q-4")
            .expect("target index should exist");

        let moved = items.remove(source);
        let final_target = target.min(items.len());
        items.insert(final_target, moved);

        let ordered_ids: Vec<String> = items.iter().map(|item| item.id.clone()).collect();
        assert_eq!(ordered_ids, vec!["q-1", "q-3", "q-4", "q-2"]);
    }
}
