use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum TaskAction {
    Pause,
    Enqueue,
    Start,
    Defer,
    Move,
    Limit,
}

fn idle(item: &mut QueueItem, state: &str) {
    item.status = state.to_owned();
    item.speed = "0 MB/s".into();
    item.eta = "--".into();
}

fn apply(
    queue: &mut QueueRuntime,
    action: TaskAction,
    id: &str,
    target_id: Option<&str>,
    limit: u32,
) -> Result<(), String> {
    if matches!(action, TaskAction::Limit) {
        queue.max_simultaneous_downloads = limit;
        return Ok(());
    }
    let items = &mut queue.items;
    let index = items
        .iter()
        .position(|i| i.id == id)
        .ok_or("Task no longer exists")?;
    let status = items[index].status.as_str();
    let target = target_id.and_then(|key| items.iter().position(|i| i.id == key));
    match action {
        TaskAction::Pause if matches!(status, "Queued" | "Downloading") => {
            idle(&mut items[index], "Paused")
        }
        TaskAction::Enqueue if status == "Paused" => idle(&mut items[index], "Queued"),
        TaskAction::Defer if status == "Downloading" => {
            let mut item = items.remove(index);
            idle(&mut item, "Queued");
            items.push(item);
        }
        TaskAction::Move if status == "Queued" => {
            let to = target
                .filter(|&n| items[n].status == "Queued")
                .ok_or("Queue changed")?;
            let item = items.remove(index);
            items.insert(to, item);
        }
        TaskAction::Start if matches!(status, "Queued" | "Paused") => {
            if queue.is_paused {
                return Err("Resume the queue first.".into());
            }
            let busy = items.iter().filter(|i| i.status == "Downloading").count();
            if limit != 0 && busy >= limit as usize {
                let other = target
                    .filter(|&n| items[n].status == "Downloading")
                    .ok_or("Queue changed. Select an active task again.")?;
                items[index].status = "Downloading".into();
                let mut displaced = items.remove(other);
                idle(&mut displaced, "Queued");
                items.insert(0, displaced);
            } else {
                items[index].status = "Downloading".into();
            }
            queue.max_simultaneous_downloads = limit;
            queue.is_running = true;
        }
        _ => return Err("Queue changed. Please try again.".into()),
    }
    Ok(())
}

#[tauri::command]
pub(super) fn control_task(
    app: AppHandle,
    state: State<'_, Arc<QueueStore>>,
    action: TaskAction,
    id: String,
    target_id: Option<String>,
    limit: u32,
) -> Result<QueueSnapshot, String> {
    let (snapshot, spawn) = {
        let mut queue = state.runtime.lock().map_err(|_| "Queue unavailable")?;
        apply(&mut queue, action, &id, target_id.as_deref(), limit)?;
        let spawn = queue.is_running && !queue.ticker_active;
        if spawn {
            queue.ticker_active = true;
        }
        (snapshot_from_runtime(&queue), spawn)
    };
    if spawn {
        spawn_queue_worker(app.clone(), state.inner().clone());
    }
    let _ = emit_snapshot(&app, &snapshot);
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn queue() -> QueueRuntime {
        let mut q = QueueRuntime::default();
        for (i, id) in ["a", "b", "c"].iter().enumerate() {
            q.items.push(QueueItem {
                id: id.to_string(),
                status: if i == 0 { "Downloading" } else { "Queued" }.into(),
                progress: 24.,
                selected: false,
                attempts: 0,
                created_order: 0,
                file_name: String::new(),
                url: String::new(),
                destination: String::new(),
                eta: String::new(),
                speed: String::new(),
                total_size: String::new(),
                priority: String::new(),
            });
        }
        q
    }
    #[test]
    fn reorder_and_pause_preserve_progress() {
        let mut q = queue();
        apply(&mut q, TaskAction::Move, "c", Some("b"), 1).unwrap();
        apply(&mut q, TaskAction::Pause, "a", None, 1).unwrap();
        q.max_simultaneous_downloads = 1;
        run_queue_tick(&mut q);
        assert_eq!(q.items[0].progress, 24.);
        assert_eq!(q.items[0].status, "Paused");
        assert_eq!(q.items[1].id, "c");
        assert_eq!(q.items[1].status, "Downloading");
    }
    #[test]
    fn global_pause_blocks_individual_start_even_before_first_tick() {
        let mut q = queue();
        q.is_paused = true;
        idle(&mut q.items[0], "Queued");
        assert!(apply(&mut q, TaskAction::Start, "b", None, 1).is_err());
        assert!(!q.is_running);
        assert!(q.items.iter().all(|i| i.status == "Queued"));
    }

    #[test]
    fn start_only_replaces_confirmed_active_task() {
        let mut q = queue();
        assert!(apply(&mut q, TaskAction::Start, "c", Some("b"), 1).is_err());
        assert_eq!(q.items[0].status, "Downloading");
        apply(&mut q, TaskAction::Start, "c", Some("a"), 1).unwrap();
        assert_eq!(q.items[0].status, "Queued");
        assert_eq!(q.items[0].progress, 24.);
        assert_eq!(q.items[2].status, "Downloading");
    }
}
