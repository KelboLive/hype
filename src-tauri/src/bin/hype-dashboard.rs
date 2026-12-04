#![windows_subsystem = "windows"]

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn main() {
    let url = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "http://127.0.0.1:7788/".to_string());
    let browser_args = if cfg!(debug_assertions) {
        "--remote-debugging-port=9222 --remote-allow-origins=* --disable-gpu --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"
    } else {
        "--disable-gpu --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_local_data_dir()?
                .join("dashboard-webview");
            std::fs::create_dir_all(&data_dir)?;

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("Hype")
                .inner_size(1500.0, 950.0)
                .min_inner_size(1100.0, 700.0)
                .data_directory(data_dir)
                .additional_browser_args(browser_args)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Hype dashboard");
}
