#![windows_subsystem = "windows"]

use live_toolkit_engine::{bind, run, stop_tts, Config};
use std::{
    net::TcpListener,
    path::PathBuf,
    process::{Child, Command},
    sync::{Arc, Mutex},
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, RunEvent,
};

mod updater;

const DASHBOARD_URL: &str = "http://127.0.0.1:7788/";

struct DashboardProcess(Mutex<Option<Child>>);

fn dashboard_exe() -> PathBuf {
    let current = std::env::current_exe().unwrap_or_default();
    let directory = current.parent().map(PathBuf::from).unwrap_or_default();
    directory.join(format!("hype-dashboard{}", std::env::consts::EXE_SUFFIX))
}

fn open_dashboard(app: &tauri::AppHandle) {
    let state = app.state::<DashboardProcess>();
    let mut slot = state.0.lock().unwrap();

    let running = slot
        .as_mut()
        .map(|child| matches!(child.try_wait(), Ok(None)))
        .unwrap_or(false);

    match Command::new(dashboard_exe()).arg(DASHBOARD_URL).spawn() {
        Ok(child) => {
            if running {
                // A dashboard is already open. The new process signals it to
                // focus through the dashboard's single-instance plugin, then exits.
            } else {
                *slot = Some(child);
            }
        }
        Err(error) => eprintln!("[tauri] dashboard launch: {error}"),
    }
}

fn stop_dashboard(app: &tauri::AppHandle) {
    #[cfg(windows)]
    let _ = app;

    #[cfg(not(windows))]
    if let Some(state) = app.try_state::<DashboardProcess>() {
        if let Some(mut child) = state.0.lock().unwrap().take() {
            let _ = child.kill();
        }
    }

    #[cfg(windows)]
    {
        use std::{process::Stdio, thread::sleep, time::Duration};
        let _ = Command::new("taskkill")
            .args(["/IM", "hype-dashboard.exe"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        sleep(Duration::from_millis(1200));
        if let Ok(output) = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq hype-dashboard.exe", "/NH"])
            .output()
        {
            if String::from_utf8_lossy(&output.stdout).contains("hype-dashboard.exe") {
                let _ = Command::new("taskkill")
                    .args(["/IM", "hype-dashboard.exe", "/F"])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let update = MenuItem::with_id(app, "update", "Check for updates", true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open Hype", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "Stop speaking", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&update, &separator, &open, &stop, &quit])?;

    let mut builder = TrayIconBuilder::with_id("hype")
        .tooltip("Hype — LIVE toolkit")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "update" => updater::handle_menu(app),
            "open" => open_dashboard(app),
            "stop" => stop_tts(),
            "quit" => {
                stop_tts();
                stop_dashboard(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                open_dashboard(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;

    let state = app.state::<Arc<updater::UpdaterState>>();
    state.set_menu_item(update);
    Ok(())
}

fn main() {
    let port = 7788;
    let listener: TcpListener = match bind(port) {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
            let _ = Command::new(dashboard_exe()).arg(DASHBOARD_URL).spawn();
            return;
        }
        Err(error) => {
            eprintln!("[tauri] could not bind 127.0.0.1:{port}: {error}");
            return;
        }
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let dev_ui = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ui-preview");
            let packaged_ui = app
                .path()
                .resource_dir()
                .ok()
                .map(|directory| directory.join("ui-preview"))
                .filter(|path| path.exists());
            let ui_root = packaged_ui.unwrap_or(dev_ui);

            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let history_path = data_dir.join("viewers.json");
            if !history_path.exists() {
                let legacy =
                    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../spike-rust/viewers.json");
                if let Ok(data) = std::fs::read(&legacy) {
                    let _ = std::fs::write(&history_path, data);
                }
            }

            let rules_path = data_dir.join("rules.json");
            let first_run = !rules_path.exists();

            let username = std::env::var("LIVE_TOOLKIT_USERNAME")
                .unwrap_or_else(|_| "tv_asahi_news".to_string());
            let config = Config {
                username,
                ui_root,
                history_path,
                rules_path,
                layout_path: data_dir.join("layout.json"),
                sounds_dir: data_dir.join("sounds"),
                audio_path: data_dir.join("audio.json"),
                voices_dir: data_dir.join("voices"),
                piper_dir: data_dir.join("piper"),
                kokoro_dir: data_dir.join("kokoro"),
                features_path: data_dir.join("features.json"),
            };

            tauri::async_runtime::spawn(async move {
                if let Err(error) = run(config, listener).await {
                    eprintln!("[tauri] engine failed: {error}");
                }
            });

            app.manage(DashboardProcess(Mutex::new(None)));

            let updater_state = updater::UpdaterState::new(
                app.handle().clone(),
                data_dir.clone(),
                Arc::new({
                    let handle = app.handle().clone();
                    move || stop_dashboard(&handle)
                }),
            );
            app.manage(updater_state.clone());

            build_tray(app)?;
            tauri::async_runtime::spawn(updater::serve(updater_state.clone()));
            updater::spawn_auto_check(updater_state.clone());

            let open_on_launch = first_run
                || std::env::var("HYPE_OPEN_DASHBOARD")
                    .map(|value| value == "1")
                    .unwrap_or(false);
            if open_on_launch {
                open_dashboard(app.handle());
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Hype");

    app.run(|_app_handle, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            if code.is_none() {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => stop_tts(),
        _ => {}
    });
}
