use live_toolkit_engine::{bind, run, Config};
use std::path::PathBuf;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let username = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "tv_asahi_news".to_string())
        .trim_start_matches('@')
        .to_string();
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .unwrap_or(7788);

    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let history_path = manifest.join("viewers.json");
    if !history_path.exists() {
        let legacy = manifest.join("../spike/viewers.json");
        if let Ok(data) = std::fs::read(&legacy) {
            let _ = std::fs::write(&history_path, data);
        }
    }

    let config = Config {
        username,
        ui_root: manifest.join("../ui-preview"),
        history_path,
        rules_path: manifest.join("rules.json"),
        flows_path: manifest.join("flows.json"),
        moments_path: manifest.join("moments.json"),
        moments_dir: manifest.join("moments"),
        layout_path: manifest.join("layout.json"),
        sounds_dir: manifest.join("sounds"),
        audio_path: manifest.join("audio.json"),
        voices_dir: manifest.join("voices"),
        piper_dir: manifest.join("piper"),
        kokoro_dir: manifest.join("kokoro"),
        features_path: manifest.join("features.json"),
        recaps_dir: manifest.join("recaps"),
    };
    let listener = bind(port)?;
    run(config, listener).await
}
