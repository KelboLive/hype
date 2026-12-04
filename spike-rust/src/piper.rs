use serde::Serialize;
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const RUNTIME_URL: &str =
    "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip";
const VOICE_BASE: &str = "https://huggingface.co/rhasspy/piper-voices/resolve/main";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceInfo {
    pub id: String,
    pub name: String,
    pub engine: String,
    pub language: String,
    pub gender: String,
    pub quality: String,
    pub size_mb: u32,
    pub license: String,
    pub installed: bool,
}

struct VoiceDef {
    stem: &'static str,
    name: &'static str,
    folder: &'static str,
    language: &'static str,
    gender: &'static str,
    quality: &'static str,
    size_mb: u32,
}

const VOICES: &[VoiceDef] = &[
    VoiceDef {
        stem: "en_US-ryan-high",
        name: "Ryan",
        folder: "en/en_US/ryan/high",
        language: "English (US)",
        gender: "Male",
        quality: "High",
        size_mb: 115,
    },
    VoiceDef {
        stem: "en_US-lessac-medium",
        name: "Lessac",
        folder: "en/en_US/lessac/medium",
        language: "English (US)",
        gender: "Female",
        quality: "Medium",
        size_mb: 60,
    },
    VoiceDef {
        stem: "en_US-amy-medium",
        name: "Amy",
        folder: "en/en_US/amy/medium",
        language: "English (US)",
        gender: "Female",
        quality: "Medium",
        size_mb: 60,
    },
    VoiceDef {
        stem: "en_GB-alan-medium",
        name: "Alan",
        folder: "en/en_GB/alan/medium",
        language: "English (UK)",
        gender: "Male",
        quality: "Medium",
        size_mb: 60,
    },
    VoiceDef {
        stem: "en_GB-alba-medium",
        name: "Alba",
        folder: "en/en_GB/alba/medium",
        language: "English (UK)",
        gender: "Female",
        quality: "Medium",
        size_mb: 60,
    },
];

pub fn catalog(voices_dir: &Path) -> Vec<VoiceInfo> {
    VOICES
        .iter()
        .map(|voice| VoiceInfo {
            id: format!("piper:{}", voice.stem),
            name: voice.name.to_string(),
            engine: "piper".into(),
            language: voice.language.into(),
            gender: voice.gender.into(),
            quality: voice.quality.into(),
            size_mb: voice.size_mb,
            license: "Piper voice · see upstream model card".into(),
            installed: voice_files(voices_dir, voice).iter().all(|path| path.exists()),
        })
        .collect()
}

fn find(stem: &str) -> Option<&'static VoiceDef> {
    VOICES.iter().find(|voice| voice.stem == stem)
}

fn voice_files(voices_dir: &Path, voice: &VoiceDef) -> [PathBuf; 2] {
    let dir = voices_dir.join("piper").join(voice.stem);
    [
        dir.join(format!("{}.onnx", voice.stem)),
        dir.join(format!("{}.onnx.json", voice.stem)),
    ]
}

pub fn runtime_ready(piper_dir: &Path) -> bool {
    piper_dir.join("piper.exe").exists()
        && piper_dir.join("onnxruntime.dll").exists()
        && piper_dir.join("espeak-ng-data").is_dir()
}

pub fn install_runtime(piper_dir: &Path) -> Result<(), String> {
    if runtime_ready(piper_dir) {
        return Ok(());
    }

    let parent = piper_dir
        .parent()
        .ok_or_else(|| "Invalid Piper runtime path".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let zip = parent.join("piper-runtime.zip");
    let extract = parent.join("piper-runtime-extract");
    if extract.exists() {
        let _ = std::fs::remove_dir_all(&extract);
    }

    download(RUNTIME_URL, &zip)?;
    std::fs::create_dir_all(&extract).map_err(|error| error.to_string())?;
    extract_zip(&zip, &extract)?;

    let source = if extract.join("piper").is_dir() {
        extract.join("piper")
    } else {
        extract.clone()
    };
    copy_dir(&source, piper_dir)?;

    let _ = std::fs::remove_file(&zip);
    let _ = std::fs::remove_dir_all(&extract);
    if runtime_ready(piper_dir) {
        Ok(())
    } else {
        Err("Piper runtime did not unpack correctly".into())
    }
}

pub fn install_voice(id: &str, voices_dir: &Path) -> Result<(), String> {
    let stem = id
        .strip_prefix("piper:")
        .ok_or_else(|| "Unknown Piper voice".to_string())?;
    let voice = find(stem).ok_or_else(|| "Unknown Piper voice".to_string())?;
    let dir = voices_dir.join("piper").join(voice.stem);
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;

    for extension in ["onnx", "onnx.json"] {
        let path = dir.join(format!("{}.{}", voice.stem, extension));
        if path.exists() {
            continue;
        }
        let url = format!(
            "{VOICE_BASE}/{}/{}.{}",
            voice.folder, voice.stem, extension
        );
        download(&url, &path)?;
    }
    Ok(())
}

pub fn remove_voice(id: &str, voices_dir: &Path) -> Result<(), String> {
    let stem = id
        .strip_prefix("piper:")
        .ok_or_else(|| "Unknown Piper voice".to_string())?;
    let dir = voices_dir.join("piper").join(stem);
    if dir.exists() {
        std::fs::remove_dir_all(dir).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn synthesize(
    text: &str,
    id: &str,
    rate: i32,
    piper_dir: &Path,
    voices_dir: &Path,
    output: &Path,
) -> Result<(), String> {
    let stem = id
        .strip_prefix("piper:")
        .ok_or_else(|| "Unknown Piper voice".to_string())?;
    let voice = find(stem).ok_or_else(|| "Unknown Piper voice".to_string())?;
    let [model, config] = voice_files(voices_dir, voice);
    let executable = piper_dir.join("piper.exe");
    if !executable.exists() {
        return Err("Piper runtime is not installed".into());
    }
    if !model.exists() || !config.exists() {
        return Err("Piper voice is not installed".into());
    }

    let length_scale = (1.0 / (1.0 + rate as f32 * 0.06)).clamp(0.6, 1.8);
    let mut command = Command::new(&executable);
    command
        .current_dir(piper_dir)
        .args([
            "-m",
            &model.to_string_lossy(),
            "-c",
            &config.to_string_lossy(),
            "-f",
            &output.to_string_lossy(),
            "-q",
            "--length_scale",
            &format!("{length_scale:.3}"),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    let mut child = command.spawn().map_err(|error| error.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|error| error.to_string())?;
    }
    let result = child.wait_with_output().map_err(|error| error.to_string())?;
    if !result.status.success() {
        let stderr = String::from_utf8_lossy(&result.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Piper synthesis failed".into()
        } else {
            stderr
        });
    }
    if output.exists() {
        Ok(())
    } else {
        Err("Piper did not create the speech file".into())
    }
}

fn extract_zip(path: &Path, destination: &Path) -> Result<(), String> {
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|error| error.to_string())?;
    archive
        .extract(destination)
        .map_err(|error| error.to_string())
}

fn copy_dir(source: &Path, destination: &Path) -> Result<(), String> {
    std::fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    for entry in std::fs::read_dir(source).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let target = destination.join(entry.file_name());
        if entry.file_type().map_err(|error| error.to_string())?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn download(url: &str, output: &Path) -> Result<(), String> {
    let part = output.with_file_name(format!(
        "{}.part",
        output
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("voice")
    ));
    let _ = std::fs::remove_file(&part);
    let result = Command::new("curl.exe")
        .args([
            "-L",
            "--fail",
            "--silent",
            "--show-error",
            "--output",
            &part.to_string_lossy(),
            url,
        ])
        .output()
        .map_err(|error| error.to_string())?;
    if !result.status.success() {
        let stderr = String::from_utf8_lossy(&result.stderr).trim().to_string();
        let _ = std::fs::remove_file(&part);
        return Err(if stderr.is_empty() {
            format!("Could not download {url}")
        } else {
            stderr
        });
    }
    std::fs::rename(&part, output).map_err(|error| error.to_string())
}

