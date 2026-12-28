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
    item.paused_by_queue = false;
    item.speed = "0 MB/s".into();
    item.eta = "--".into();
}

// Convert a global pause into per-task holds before letting the scheduler run.
// Only these holds, not explicit individual pauses, are lifted by Resume all.
pub(super) fn split_global_pause(queue: &mut QueueRuntime) {
    if queue.is_paused {
        for item in &mut queue.items {
            if is_active_status(&item.status) {
                idle(item, "Paused");
                item.paused_by_queue = true;
            }
        }
        queue.is_paused = false;
    }
}

pub(super) fn resume_queue(queue: &mut QueueRuntime) {
    for item in &mut queue.items {
        if item.paused_by_queue && item.status == "Paused" {
            idle(item, "Queued");
        }
    }
    queue.is_paused = false;
    queue.is_running = queue.items.iter().any(|it| is_active_status(&it.status));
}

pub(super) fn apply(
    queue: &mut QueueRuntime,
    action: TaskAction,
    id: &str,
    target_id: Option<&str>,
    limit: u32,
) -> Result<(), String> {
    if matches!(action, TaskAction::Limit) {
        queue.max_simultaneous_downloads = limit;
        if limit > 0 {
            for x in queue
                .items
                .iter_mut()
                .filter(|x| x.status == "Downloading")
                .skip(limit as usize)
            {
                idle(x, "Queued");
            }
        }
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
        TaskAction::Start
            if matches!(status, "Queued" | "Paused")
                || (queue.is_paused && status == "Downloading") =>
        {
            split_global_pause(queue);
            let items = &mut queue.items;
            let busy = items.iter().filter(|i| i.status == "Downloading").count();
            let replace = if limit != 0 && busy >= limit as usize {
                Some(
                    target
                        .filter(|&n| items[n].status == "Downloading")
                        .ok_or("Queue changed. Select an active task again.")?,
                )
            } else {
                None
            };
            items[index].paused_by_queue = false;
            items[index].status = "Downloading".into();
            if let Some(other) = replace {
                let mut displaced = items.remove(other);
                idle(&mut displaced, "Queued");
                items.insert(0, displaced);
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
    let snapshot = {
        let mut queue = state.runtime.lock().map_err(|_| "Queue unavailable")?;
        apply(&mut queue, action, &id, target_id.as_deref(), limit)?;
        snapshot_from_runtime(&queue)
    };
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
                ..Default::default()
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
        q.is_running = true;
        worker::schedule(&mut q);
        assert_eq!(q.items[0].progress, 24.);
        assert_eq!(q.items[0].status, "Paused");
        assert_eq!(q.items[1].id, "c");
        assert_eq!(q.items[1].status, "Downloading");
    }
    #[test]
    fn individual_start_after_restart_only_runs_requested_item() {
        let mut q = queue();
        q.is_paused = true;
        idle(&mut q.items[0], "Queued");
        idle(&mut q.items[2], "Paused");
        apply(&mut q, TaskAction::Start, "b", None, 5).unwrap();
        worker::schedule(&mut q);
        assert!(q.is_running && !q.is_paused);
        assert_eq!(q.items[1].status, "Downloading");
        assert_eq!(q.items[0].status, "Paused");
        assert_eq!(q.items[0].progress, 24.);
        resume_queue(&mut q);
        worker::schedule(&mut q);
        assert_eq!(q.items[0].status, "Downloading");
        assert_eq!(q.items[2].status, "Paused");
    }

    #[test]
    fn paused_active_slot_does_not_need_preemption() {
        let mut q = queue();
        q.is_paused = true;
        apply(&mut q, TaskAction::Start, "c", None, 1).unwrap();
        assert_eq!(q.items[0].status, "Paused");
        assert_eq!(q.items[2].status, "Downloading");
        assert!(apply(&mut q, TaskAction::Start, "a", None, 1).is_err());
        assert!(q.items[0].paused_by_queue);
        apply(&mut q, TaskAction::Start, "a", Some("c"), 1).unwrap();
        assert_eq!(q.items[1].status, "Downloading");
        assert!(!q.items[1].paused_by_queue);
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
