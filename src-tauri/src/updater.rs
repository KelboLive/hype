use axum::{
    extract::{Path, State},
    http::{header, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Serialize;
use serde_json::json;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tower_http::cors::CorsLayer;

pub const UPDATE_ENDPOINT: &str = "http://127.0.0.1:7790/latest.json";
const CONTROL_PORT: u16 = 7790;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    current_version: String,
    phase: String,
    version: Option<String>,
    notes: Option<String>,
    progress: u64,
    total: Option<u64>,
    error: Option<String>,
    endpoint: String,
}

struct Inner {
    phase: String,
    version: Option<String>,
    notes: Option<String>,
    progress: u64,
    total: Option<u64>,
    error: Option<String>,
    update: Option<Update>,
    menu_item: Option<tauri::menu::MenuItem<tauri::Wry>>,
}

pub struct UpdaterState {
    app: AppHandle,
    data_dir: PathBuf,
    endpoint: String,
    before_install: Arc<dyn Fn() + Send + Sync>,
    inner: Arc<Mutex<Inner>>,
}

impl UpdaterState {
    pub fn new(
        app: AppHandle,
        data_dir: PathBuf,
        before_install: Arc<dyn Fn() + Send + Sync>,
    ) -> Arc<Self> {
        let endpoint = app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|value| value.get("endpoints"))
            .and_then(|value| value.as_array())
            .and_then(|endpoints| endpoints.first())
            .and_then(|endpoint| endpoint.as_str())
            .unwrap_or(UPDATE_ENDPOINT)
            .to_string();

        Arc::new(Self {
            app,
            data_dir,
            endpoint,
            before_install,
            inner: Arc::new(Mutex::new(Inner {
                phase: "idle".into(),
                version: None,
                notes: None,
                progress: 0,
                total: None,
                error: None,
                update: None,
                menu_item: None,
            })),
        })
    }

    pub fn set_menu_item(&self, item: tauri::menu::MenuItem<tauri::Wry>) {
        self.inner.lock().unwrap().menu_item = Some(item);
    }

    pub fn snapshot(&self) -> Snapshot {
        let inner = self.inner.lock().unwrap();
        Snapshot {
            current_version: env!("CARGO_PKG_VERSION").into(),
            phase: inner.phase.clone(),
            version: inner.version.clone(),
            notes: inner.notes.clone(),
            progress: inner.progress,
            total: inner.total,
            error: inner.error.clone(),
            endpoint: self.endpoint.clone(),
        }
    }

    fn has_update(&self) -> bool {
        self.inner.lock().unwrap().update.is_some()
    }

    fn refresh_menu(&self) {
        let (phase, version, item) = {
            let inner = self.inner.lock().unwrap();
            (
                inner.phase.clone(),
                inner.version.clone(),
                inner.menu_item.clone(),
            )
        };
        if let Some(item) = item {
            let (text, enabled) = match phase.as_str() {
                "checking" => ("Checking for updates…".to_string(), false),
                "available" => (
                    format!("Install Hype {}", version.unwrap_or_default()),
                    true,
                ),
                "downloading" => ("Downloading update…".to_string(), false),
                "installing" => ("Installing update…".to_string(), false),
                _ => ("Check for updates".to_string(), true),
            };
            let _ = item.set_text(text);
            let _ = item.set_enabled(enabled);
        }
    }
}

pub fn handle_menu(app: &AppHandle) {
    let state = app.state::<Arc<UpdaterState>>();
    let shared = (*state).clone();
    if shared.has_update() {
        spawn_install(shared);
    } else {
        spawn_check(shared);
    }
}

pub fn spawn_auto_check(state: Arc<UpdaterState>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(15)).await;
        loop {
            spawn_check(state.clone());
            tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
        }
    });
}

pub fn spawn_check(state: Arc<UpdaterState>) {
    {
        let mut inner = state.inner.lock().unwrap();
        if matches!(
            inner.phase.as_str(),
            "checking" | "downloading" | "installing"
        ) {
            return;
        }
        inner.phase = "checking".into();
        inner.version = None;
        inner.notes = None;
        inner.progress = 0;
        inner.total = None;
        inner.error = None;
        inner.update = None;
    }
    state.refresh_menu();

    tauri::async_runtime::spawn(async move {
        let result = match state.app.updater() {
            Ok(updater) => updater.check().await,
            Err(error) => Err(error),
        };

        let mut inner = state.inner.lock().unwrap();
        match result {
            Ok(Some(update)) => {
                inner.phase = "available".into();
                inner.version = Some(update.version.clone());
                inner.notes = update.body.clone();
                inner.update = Some(update);
            }
            Ok(None) => {
                inner.phase = "uptodate".into();
                inner.update = None;
            }
            Err(error) => {
                let message = error.to_string();
                if message.contains("404")
                    || message.to_lowercase().contains("not found")
                    || message.contains("Could not fetch a valid release JSON")
                {
                    inner.phase = "uptodate".into();
                    inner.notes = Some("No update published yet.".into());
                } else {
                    inner.phase = "error".into();
                    inner.error = Some(message);
                }
                inner.update = None;
            }
        }
        drop(inner);
        state.refresh_menu();
    });
}

pub fn spawn_install(state: Arc<UpdaterState>) {
    let update = {
        let inner = state.inner.lock().unwrap();
        inner.update.clone()
    };
    let Some(update) = update else {
        spawn_check(state);
        return;
    };

    {
        let mut inner = state.inner.lock().unwrap();
        if matches!(inner.phase.as_str(), "downloading" | "installing") {
            return;
        }
        inner.phase = "downloading".into();
        inner.progress = 0;
        inner.total = None;
        inner.error = None;
    }
    state.refresh_menu();

    tauri::async_runtime::spawn(async move {
        let inner_callback = state.inner.clone();
        let on_chunk = move |chunk_length: usize, content_length: Option<u64>| {
            let mut inner = inner_callback.lock().unwrap();
            inner.progress += chunk_length as u64;
            inner.total = content_length;
        };

        let before = state.before_install.clone();
        let on_finish = move || before();

        let result = update.download_and_install(on_chunk, on_finish).await;
        let mut inner = state.inner.lock().unwrap();
        match result {
            Ok(()) => {
                inner.phase = "installed".into();
            }
            Err(error) => {
                inner.phase = "error".into();
                inner.error = Some(error.to_string());
            }
        }
        drop(inner);
        state.refresh_menu();
    });
}

pub async fn serve(state: Arc<UpdaterState>) {
    let cors = CorsLayer::new()
        .allow_origin([
            HeaderValue::from_static("http://127.0.0.1:7788"),
            HeaderValue::from_static("http://localhost:7788"),
        ])
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE]);

    let app = Router::new()
        .route("/status", get(status))
        .route("/check", post(check))
        .route("/install", post(install))
        .route("/latest.json", get(manifest))
        .route("/files/{name}", get(file))
        .layer(cors)
        .with_state(state);

    match tokio::net::TcpListener::bind(("127.0.0.1", CONTROL_PORT)).await {
        Ok(listener) => {
            if let Err(error) = axum::serve(listener, app).await {
                eprintln!("[updater] control server: {error}");
            }
        }
        Err(error) => eprintln!("[updater] could not bind {CONTROL_PORT}: {error}"),
    }
}

async fn status(State(state): State<Arc<UpdaterState>>) -> Json<Snapshot> {
    Json(state.snapshot())
}

async fn check(State(state): State<Arc<UpdaterState>>) -> Response {
    spawn_check(state);
    StatusCode::ACCEPTED.into_response()
}

async fn install(State(state): State<Arc<UpdaterState>>) -> Response {
    spawn_install(state);
    StatusCode::ACCEPTED.into_response()
}

async fn manifest(State(state): State<Arc<UpdaterState>>) -> Response {
    let path = state.data_dir.join("updates").join("latest.json");
    match tokio::fs::read(path).await {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, "application/json"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "No update published" })),
        )
            .into_response(),
    }
}

async fn file(
    State(state): State<Arc<UpdaterState>>,
    Path(name): Path<String>,
) -> Response {
    if name.contains("..") || name.contains('/') || name.contains('\\') {
        return (StatusCode::BAD_REQUEST, "Invalid file name").into_response();
    }
    let path = state.data_dir.join("updates").join("files").join(&name);
    match tokio::fs::read(path).await {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, "application/octet-stream"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}
