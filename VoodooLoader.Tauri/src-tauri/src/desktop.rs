use super::*;
use std::path::PathBuf;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_autostart::ManagerExt;

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn tray(app: &AppHandle) -> bool {
    #[cfg(target_os = "linux")]
    {
        app.tray_by_id("voodoo").is_some() && has_tray_watcher()
    }
    #[cfg(not(target_os = "linux"))]
    {
        app.tray_by_id("voodoo").is_some()
    }
}

#[cfg(target_os = "linux")]
fn has_tray_watcher() -> bool {
    std::process::Command::new("/usr/bin/gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.DBus",
            "--object-path",
            "/org/freedesktop/DBus",
            "--method",
            "org.freedesktop.DBus.NameHasOwner",
            "org.kde.StatusNotifierWatcher",
        ])
        .output()
        .is_ok_and(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).contains("true"))
}

pub fn window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        let app = window.app_handle();
        let store = app.state::<Arc<QueueStore>>();
        let hide = store.runtime.lock().unwrap().close_to_tray.unwrap_or(true);
        if hide && tray(app) && window.hide().is_ok() {
            api.prevent_close();
        }
    }
}

struct TrayState {
    auto: CheckMenuItem<tauri::Wry>,
    settings: MenuItem<tauri::Wry>,
}
#[derive(Clone, Serialize)]
pub struct Prefs {
    auto: bool,
    hide: bool,
    tray: bool,
}
#[tauri::command]
pub fn preferences(
    app: AppHandle,
    auto: Option<bool>,
    hide: Option<bool>,
    settings: Option<bool>,
) -> Result<Prefs, String> {
    let manager = app.autolaunch();
    let result = match auto {
        Some(true) => manager.enable(),
        Some(false) => manager.disable(),
        None => Ok(()),
    };
    let actual = manager.is_enabled().map_err(|e| e.to_string())?;
    if let Some(state) = app.try_state::<TrayState>() {
        if state.auto.is_checked().ok() != Some(actual) {
            let _ = state.auto.set_checked(actual);
        }
        if let Some(open) = settings {
            let _ = state.settings.set_text(if open {
                "Закрыть настройки"
            } else {
                "Настройки"
            });
        }
    }
    let store = app.state::<Arc<QueueStore>>();
    let hide = {
        let mut q = store.runtime.lock().unwrap();
        if hide.is_some() {
            q.close_to_tray = hide;
        }
        q.close_to_tray.unwrap_or(true)
    };
    let p = Prefs {
        auto: actual,
        hide,
        tray: tray(&app),
    };
    let _ = app.emit("desktop-prefs", &p);
    result.map_err(|e| e.to_string())?;
    Ok(p)
}

pub fn init(app: &AppHandle) {
    if let Err(e) = build(app) {
        eprintln!("Tray: {e}");
    }
}
fn build(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, title: &str| MenuItem::with_id(app, id, title, true, None::<&str>);
    let open = item("open", "Открыть Voodoo Loader")?;
    let add = item("add", "Добавить загрузку…")?;
    let pause = item("pause", "Приостановить все загрузки")?;
    let resume = item("resume", "Возобновить загрузки")?;
    let settings = item("settings", "Настройки")?;
    let auto = CheckMenuItem::with_id(
        app,
        "auto",
        "Запускать при входе в систему",
        true,
        app.autolaunch().is_enabled().unwrap_or(false),
        None::<&str>,
    )?;
    let quit = item("quit", "Выйти")?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &add,
            &PredefinedMenuItem::separator(app)?,
            &pause,
            &resume,
            &PredefinedMenuItem::separator(app)?,
            &settings,
            &auto,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let Some(icon) = app.default_window_icon() else {
        return Ok(());
    };
    TrayIconBuilder::with_id("voodoo")
        .icon(icon.clone())
        .tooltip(app.package_info().name.clone())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(tray.app_handle())
            }
        })
        .on_menu_event(|app, event| {
            let state = app.state::<Arc<QueueStore>>();
            match event.id().as_ref() {
                "quit" => app.exit(0),
                "pause" => {
                    let _ = pause_queue(app.clone(), state);
                }
                "resume" => {
                    let _ = start_queue(app.clone(), state, None);
                }
                "auto" => {
                    let value = app.state::<TrayState>().auto.is_checked().ok();
                    if let Err(e) = preferences(app.clone(), value, None, None) {
                        let _ = app.emit("desktop-error", e);
                    }
                }
                id => {
                    show(app);
                    let _ = app.emit("desktop-action", id);
                }
            }
        })
        .build(app)?;
    app.manage(TrayState { auto, settings });
    Ok(())
}

#[tauri::command]
pub async fn disks(paths: Vec<PathBuf>) -> Result<Vec<(String, u64, u64)>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut volumes = std::collections::BTreeMap::new();
        for mut p in paths {
            if !p.is_absolute() {
                continue;
            }
            while !p.exists() && p.pop() {}
            let Ok(stats) = fs2::statvfs(&p) else {
                continue;
            };
            #[cfg(windows)]
            let label = p
                .components()
                .next()
                .unwrap()
                .as_os_str()
                .to_string_lossy()
                .to_string();
            #[cfg(unix)]
            let label = {
                use std::os::unix::fs::MetadataExt;
                let Ok(m) = p.metadata() else { continue };
                while p
                    .parent()
                    .is_some_and(|parent| parent.metadata().is_ok_and(|a| a.dev() == m.dev()))
                {
                    p.pop();
                }
                p.display().to_string()
            };
            volumes.insert(label, (stats.available_space(), stats.total_space()));
        }
        volumes.into_iter().map(|(k, (a, b))| (k, a, b)).collect()
    })
    .await
    .map_err(|e| e.to_string())
}
