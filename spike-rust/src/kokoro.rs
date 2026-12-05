use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const RUNTIME_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.5/sherpa-onnx-v1.13.5-win-x64-shared-MT-Release.tar.bz2";
const MODEL_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2";
const MODEL_MARKER: &str = ".hype-kokoro-v1_0";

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
    id: &'static str,
    name: &'static str,
    sid: i32,
    language: &'static str,
    gender: &'static str,
}

const VOICES: &[VoiceDef] = &[
    VoiceDef {
        id: "af_heart",
        name: "Heart",
        sid: 3,
        language: "English (US)",
        gender: "Female",
    },
    VoiceDef {
        id: "af_bella",
        name: "Bella",
        sid: 2,
        language: "English (US)",
        gender: "Female",
    },
    VoiceDef {
        id: "am_michael",
        name: "Michael",
        sid: 16,
        language: "English (US)",
        gender: "Male",
    },
    VoiceDef {
        id: "bf_emma",
        name: "Emma",
        sid: 21,
        language: "English (UK)",
        gender: "Female",
    },
    VoiceDef {
        id: "bm_george",
        name: "George",
        sid: 26,
        language: "English (UK)",
        gender: "Male",
    },
];

pub fn catalog(kokoro_dir: &Path) -> Vec<VoiceInfo> {
    let installed = ready(kokoro_dir);
    VOICES
        .iter()
        .map(|voice| VoiceInfo {
            id: format!("kokoro:{}", voice.id),
            name: voice.name.to_string(),
            engine: "kokoro".into(),
            language: voice.language.into(),
            gender: voice.gender.into(),
            quality: "HQ".into(),
            size_mb: 345,
            license: "Kokoro-82M · Apache-2.0".into(),
            installed,
        })
        .collect()
}

fn find(id: &str) -> Option<&'static VoiceDef> {
    let id = if id == "af" { "af_heart" } else { id };
    VOICES.iter().find(|voice| voice.id == id)
}

pub fn ready(kokoro_dir: &Path) -> bool {
    let runtime = kokoro_dir.join("runtime");
    let model = kokoro_dir.join("model");
    runtime
        .join("bin")
        .join("sherpa-onnx-offline-tts.exe")
        .exists()
        && runtime.join("bin").join("onnxruntime.dll").exists()
        && model.join("model.onnx").exists()
        && model.join("voices.bin").exists()
        && model.join("tokens.txt").exists()
        && model.join("lexicon-us-en.txt").exists()
        && model.join("espeak-ng-data").is_dir()
        && model.join(MODEL_MARKER).exists()
}

pub fn install(kokoro_dir: &Path) -> Result<(), String> {
    let runtime = kokoro_dir.join("runtime");
    let model = kokoro_dir.join("model");
    std::fs::create_dir_all(kokoro_dir).map_err(|error| error.to_string())?;

    if !runtime
        .join("bin")
        .join("sherpa-onnx-offline-tts.exe")
        .exists()
    {
        let archive = kokoro_dir.join("sherpa-runtime.tar.bz2");
        download(RUNTIME_URL, &archive)?;
        let temp = kokoro_dir.join("runtime-extract");
        if temp.exists() {
            let _ = std::fs::remove_dir_all(&temp);
        }
        extract_tar_bz2(&archive, &temp)?;
        let _ = std::fs::remove_file(&archive);
        let source = first_directory(&temp)?;
        if runtime.exists() {
            let _ = std::fs::remove_dir_all(&runtime);
        }
        move_dir(&source, &runtime)?;
        let _ = std::fs::remove_dir_all(&temp);
    }

    if !model.join("model.onnx").exists() || !model.join(MODEL_MARKER).exists() {
        let archive = kokoro_dir.join("kokoro-model.tar.bz2");
        download(MODEL_URL, &archive)?;
        let temp = kokoro_dir.join("model-extract");
        if temp.exists() {
            let _ = std::fs::remove_dir_all(&temp);
        }
        extract_tar_bz2(&archive, &temp)?;
        let _ = std::fs::remove_file(&archive);
        let source = first_directory(&temp)?;
        if model.exists() {
            let _ = std::fs::remove_dir_all(&model);
        }
        move_dir(&source, &model)?;
        let _ = std::fs::write(model.join(MODEL_MARKER), "kokoro-multi-lang-v1_0");
        let _ = std::fs::remove_dir_all(&temp);
    }

    if ready(kokoro_dir) {
        Ok(())
    } else {
        Err("Kokoro did not unpack correctly".into())
    }
}

pub fn remove(kokoro_dir: &Path) -> Result<(), String> {
    if kokoro_dir.exists() {
        std::fs::remove_dir_all(kokoro_dir).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn synthesize(
    text: &str,
    id: &str,
    rate: i32,
    kokoro_dir: &Path,
    output: &Path,
) -> Result<(), String> {
    let voice = find(id).ok_or_else(|| "Unknown Kokoro voice".to_string())?;
    let runtime = kokoro_dir.join("runtime");
    let model = kokoro_dir.join("model");
    let executable = runtime.join("bin").join("sherpa-onnx-offline-tts.exe");
    if !executable.exists() {
        return Err("Kokoro runtime is not installed".into());
    }
    if !model.join("model.onnx").exists() {
        return Err("Kokoro model is not installed".into());
    }

    let length_scale = (1.0 / (1.0 + rate as f32 * 0.06)).clamp(0.6, 1.8);
    let mut command = Command::new(&executable);
    command
        .current_dir(runtime.join("bin"))
        .args([
            format!("--kokoro-model={}", model.join("model.onnx").display()),
            format!("--kokoro-voices={}", model.join("voices.bin").display()),
            format!("--kokoro-tokens={}", model.join("tokens.txt").display()),
            format!(
                "--kokoro-data-dir={}",
                model.join("espeak-ng-data").display()
            ),
            format!(
                "--kokoro-lexicon={},{}",
                model.join("lexicon-us-en.txt").display(),
                model.join("lexicon-zh.txt").display()
            ),
            format!("--sid={}", voice.sid),
            "--num-threads=2".into(),
            format!("--kokoro-length-scale={length_scale:.3}"),
            format!("--output-filename={}", output.display()),
            text.to_string(),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    let result = command.output().map_err(|error| error.to_string())?;
    if !result.status.success() {
        let stderr = String::from_utf8_lossy(&result.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Kokoro synthesis failed".into()
        } else {
            stderr
        });
    }
    if output.exists() {
        Ok(())
    } else {
        Err("Kokoro did not create the speech file".into())
    }
}

fn download(url: &str, output: &Path) -> Result<(), String> {
    let part = output.with_file_name(format!(
        "{}.part",
        output
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("download")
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

fn extract_tar_bz2(archive: &Path, destination: &Path) -> Result<(), String> {
    std::fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    let result = Command::new("tar")
        .args([
            "-xjf",
            &archive.to_string_lossy(),
            "-C",
            &destination.to_string_lossy(),
        ])
        .output()
        .map_err(|error| error.to_string())?;
    if result.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&result.stderr).trim().to_string())
    }
}

fn first_directory(path: &Path) -> Result<PathBuf, String> {
    let entries = std::fs::read_dir(path).map_err(|error| error.to_string())?;
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        if entry.file_type().map_err(|error| error.to_string())?.is_dir() {
            return Ok(entry.path());
        }
    }
    Ok(path.to_path_buf())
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

fn move_dir(source: &Path, destination: &Path) -> Result<(), String> {
    if std::fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    copy_dir(source, destination)
}
