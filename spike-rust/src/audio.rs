use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rodio::DeviceTrait;

static PLAYBACK_EPOCH: AtomicU64 = AtomicU64::new(0);
static ACTIVE_PLAYER: Mutex<Option<Arc<rodio::Player>>> = Mutex::new(None);

pub fn playback_epoch() -> u64 {
    PLAYBACK_EPOCH.load(Ordering::SeqCst)
}

/// Stops whatever is currently speaking and prevents queued TTS from starting.
pub fn stop_playback() {
    PLAYBACK_EPOCH.fetch_add(1, Ordering::SeqCst);
    if let Some(player) = ACTIVE_PLAYER.lock().unwrap().take() {
        player.stop();
    }
}

pub const DEVICE_DEFAULT: &str = "default";
pub const DEVICE_SAME_AS_ALERTS: &str = "same-as-alerts";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSettings {
    #[serde(default = "default_alerts_device")]
    pub alerts_device: String,
    #[serde(default = "default_tts_device")]
    pub tts_device: String,
    #[serde(default)]
    pub tts_voice: String,
    #[serde(default)]
    pub tts_rate: i32,
    #[serde(default = "default_tts_volume")]
    pub tts_volume: u32,
}

fn default_alerts_device() -> String {
    DEVICE_DEFAULT.into()
}

fn default_tts_device() -> String {
    DEVICE_SAME_AS_ALERTS.into()
}

fn default_tts_volume() -> u32 {
    100
}

impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            alerts_device: default_alerts_device(),
            tts_device: default_tts_device(),
            tts_voice: String::new(),
            tts_rate: 0,
            tts_volume: default_tts_volume(),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputDevice {
    pub name: String,
    pub is_default: bool,
    pub is_goxlr: bool,
}

fn device_name(device: &rodio::Device) -> String {
    device
        .description()
        .map(|description| description.name().to_string())
        .unwrap_or_else(|_| device.to_string())
}

pub fn output_devices() -> Result<Vec<OutputDevice>, String> {
    use rodio::cpal::traits::HostTrait;

    let host = rodio::cpal::default_host();
    let default_name = host
        .default_output_device()
        .map(|device| device_name(&device));
    let mut devices = Vec::new();

    for device in host.output_devices().map_err(|error| error.to_string())? {
        let name = device_name(&device);
        let lowered = name.to_ascii_lowercase();
        devices.push(OutputDevice {
            is_default: default_name.as_deref() == Some(name.as_str()),
            is_goxlr: lowered.contains("goxlr"),
            name,
        });
    }

    devices.sort_by(|left, right| {
        right
            .is_default
            .cmp(&left.is_default)
            .then(left.name.to_ascii_lowercase().cmp(&right.name.to_ascii_lowercase()))
    });
    Ok(devices)
}

pub fn installed_voice_names() -> Result<Vec<String>, String> {
    let script = r#"
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.GetInstalledVoices() | ForEach-Object {
    if ($_.Enabled) { $_.VoiceInfo.Name }
}
$synth.Dispose()
"#;
    let output = run_powershell(script, &[])?;
    let mut names: Vec<String> = output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect();
    names.sort();
    names.dedup();
    Ok(names)
}

pub fn synthesize_sapi_to_wav(
    text: &str,
    requested_voice: &str,
    rate: i32,
    volume: u32,
    path: &Path,
) -> Result<(), String> {
    let script = r#"
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$wanted = $env:HYPE_TTS_VOICE
if ($wanted -and $wanted.Trim().Length -gt 0) {
    $match = $synth.GetInstalledVoices() | Where-Object {
        $_.Enabled -and $_.VoiceInfo.Name -like "*$wanted*"
    } | Select-Object -First 1
    if ($match) { $synth.SelectVoice($match.VoiceInfo.Name) }
}
$rate = 0
[void][int]::TryParse($env:HYPE_TTS_RATE, [ref]$rate)
$synth.Rate = [Math]::Max(-10, [Math]::Min(10, $rate))
$volume = 100
[void][int]::TryParse($env:HYPE_TTS_VOLUME, [ref]$volume)
$synth.Volume = [Math]::Max(0, [Math]::Min(100, $volume))
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(
    48000,
    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
    [System.Speech.AudioFormat.AudioChannel]::Mono
)
$synth.SetOutputToWaveFile($env:HYPE_TTS_WAV, $format)
$synth.Speak($env:HYPE_TTS_TEXT)
$synth.Dispose()
"#;
    run_powershell(
        script,
        &[
            ("HYPE_TTS_TEXT", text),
            ("HYPE_TTS_VOICE", requested_voice),
            ("HYPE_TTS_RATE", &rate.to_string()),
            ("HYPE_TTS_VOLUME", &volume.to_string()),
            ("HYPE_TTS_WAV", &path.to_string_lossy()),
        ],
    )?;
    if path.exists() {
        Ok(())
    } else {
        Err("PowerShell did not create the speech file".into())
    }
}

fn run_powershell(script: &str, envs: &[(&str, &str)]) -> Result<String, String> {
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;

    let mut command = std::process::Command::new("powershell.exe");
    command.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
    ]);
    for (key, value) in envs {
        command.env(key, value);
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000);

    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(if stderr.is_empty() { stdout } else { stderr });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

pub fn resolve_device_name(settings: &AudioSettings, requested: &str) -> String {
    let requested = requested.trim();
    let mut wanted = if requested.is_empty() || requested == DEVICE_DEFAULT {
        DEVICE_DEFAULT.to_string()
    } else if requested == DEVICE_SAME_AS_ALERTS {
        settings.alerts_device.clone()
    } else {
        requested.to_string()
    };
    if wanted == DEVICE_SAME_AS_ALERTS {
        wanted = settings.alerts_device.clone();
    }
    if wanted == DEVICE_DEFAULT {
        return wanted;
    }

    let devices = match output_devices() {
        Ok(devices) => devices,
        Err(_) => return DEVICE_DEFAULT.into(),
    };
    if devices.iter().any(|device| device.name.eq_ignore_ascii_case(&wanted)) {
        return wanted;
    }

    let fader = wanted.to_ascii_lowercase();
    if let Some(device) = devices.iter().find(|device| {
        device.is_goxlr
            && device
                .name
                .to_ascii_lowercase()
                .contains(fader.as_str())
    }) {
        return device.name.clone();
    }

    let fallback = if settings.tts_device == DEVICE_SAME_AS_ALERTS {
        settings.alerts_device.clone()
    } else {
        settings.tts_device.clone()
    };
    if fallback != DEVICE_DEFAULT
        && devices
            .iter()
            .any(|device| device.name.eq_ignore_ascii_case(&fallback))
    {
        fallback
    } else {
        DEVICE_DEFAULT.into()
    }
}

pub fn play_wav_on_device(
    path: &Path,
    requested_device: &str,
    volume: u32,
    epoch: u64,
) -> Result<(), String> {
    use rodio::cpal::traits::HostTrait;

    if playback_epoch() != epoch {
        return Ok(());
    }

    let host = rodio::cpal::default_host();
    let mut selected = None;
    if requested_device != DEVICE_DEFAULT && !requested_device.trim().is_empty() {
        if let Ok(devices) = host.output_devices() {
            for device in devices {
                let matches = device_name(&device).eq_ignore_ascii_case(requested_device);
                if matches {
                    selected = Some(device);
                    break;
                }
            }
        }
    }
    if selected.is_none() {
        selected = host.default_output_device();
    }
    let device = selected.ok_or_else(|| "No audio output device found".to_string())?;
    let mut sink = rodio::DeviceSinkBuilder::from_device(rodio::Device::from(device))
        .map_err(|error| error.to_string())?
        .open_sink_or_fallback()
        .map_err(|error| error.to_string())?;
    sink.log_on_drop(false);
    let player = Arc::new(rodio::Player::connect_new(sink.mixer()));
    player.set_volume((volume.min(100) as f32 / 100.0).clamp(0.0, 1.0));
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let source = rodio::Decoder::try_from(file).map_err(|error| error.to_string())?;
    player.append(source);
    *ACTIVE_PLAYER.lock().unwrap() = Some(player.clone());

    while !player.empty() {
        if playback_epoch() != epoch {
            player.stop();
            break;
        }
        std::thread::sleep(Duration::from_millis(40));
    }

    let mut active = ACTIVE_PLAYER.lock().unwrap();
    if active
        .as_ref()
        .map(|current| Arc::ptr_eq(current, &player))
        .unwrap_or(false)
    {
        *active = None;
    }
    Ok(())
}
