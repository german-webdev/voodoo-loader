use super::*;
use std::io::{self, Write};
use std::path::Path;

#[derive(Serialize, Deserialize)]
struct Session {
    next_id: u64,
    paused: bool,
    limit: u32,
    tray: Option<bool>,
    rows: Vec<(QueueItem, aria::Options, files::Storage)>,
}

fn encode(q: &QueueRuntime) -> io::Result<Vec<u8>> {
    let saved = Session {
        next_id: q.next_id,
        paused: q.is_paused || q.is_running,
        limit: q.max_simultaneous_downloads,
        tray: q.close_to_tray,
        rows: q
            .items
            .iter()
            .map(|x| (x.clone(), x.options.clone(), x.storage.clone()))
            .collect(),
    };
    Ok(serde_json::to_vec(&saved)?)
}

pub(super) fn decode(data: &[u8]) -> io::Result<QueueRuntime> {
    let s: Session = serde_json::from_slice(data)?;
    let mut q = QueueRuntime {
        next_id: s.next_id,
        max_simultaneous_downloads: s.limit,
        close_to_tray: s.tray,
        ..Default::default()
    };
    for (mut x, options, storage) in s.rows {
        x.options = options;
        x.storage = storage;
        x.selected = false;
        x.info = Default::default();
        x.speed = "0 MB/s".into();
        x.eta = "--".into();
        if x.status == "Downloading" {
            x.status = "Queued".into();
        }
        q.items.push(x);
    }
    q.is_paused = s.paused && q.items.iter().any(|i| is_active_status(&i.status));
    Ok(q)
}

pub fn init(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let store = app.state::<Arc<QueueStore>>();
    let dir = app.path().app_local_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let path = dir.join("session-v1.json");
    if path.try_exists()? {
        let bytes = std::fs::read(&path)?;
        *store.runtime.lock().unwrap() = match decode(&bytes) {
            Ok(q) => q,
            Err(_) => {
                let backup = dir.join(format!("session-invalid-{}.json", rand::random::<u64>()));
                std::fs::rename(&path, backup)?;
                let mut q = QueueRuntime::default();
                push_log(
                    &mut q,
                    "ERROR",
                    "Не удалось восстановить очередь. Сохранена резервная копия.".into(),
                );
                q
            }
        };
    }
    let _ = store.disk.set(path);
    Ok(())
}

pub fn atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|e| e.error)?;
    Ok(())
}

pub fn checkpoint(store: &QueueStore, prev: &mut Vec<u8>) -> io::Result<()> {
    let Some(path) = store.disk.get() else {
        return Ok(());
    };
    let data = encode(&store.runtime.lock().unwrap())?;
    if data != *prev {
        atomic(path, &data)?;
        *prev = data;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restart_keeps_order_and_pauses() {
        let mut q = QueueRuntime {
            is_running: true,
            next_id: 10,
            ..Default::default()
        };
        for status in ["Downloading", "Queued", "Paused", "Failed", "Completed"] {
            q.items.push(QueueItem {
                status: status.into(),
                progress: 35.,
                options: aria::Options {
                    selection: vec![2],
                    torrent: Some(Arc::new("test".into())),
                    ..Default::default()
                },
                ..Default::default()
            });
        }
        let restored = decode(&encode(&q).unwrap()).unwrap();
        assert!(restored.is_paused && !restored.is_running);
        assert_eq!(
            restored
                .items
                .iter()
                .map(|x| x.status.as_str())
                .collect::<Vec<_>>(),
            ["Queued", "Queued", "Paused", "Failed", "Completed"]
        );
        assert_eq!(restored.items[0].options.selection, [2]);
        assert_eq!(restored.items[0].progress, 35.);
    }
}
