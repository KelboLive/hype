pub mod audio;
mod kokoro;
mod piper;

use audio::AudioSettings;
use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        DefaultBodyLimit, Multipart, Path as AxPath, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderValue, StatusCode, Uri, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use futures_util::{SinkExt, StreamExt};
use piratetok_live_rs::{
    TikTokLive,
    http::api::{FetchParams, fetch_room_info},
    structs::{
        TikTokLiveEvent,
        proto::{
            messages::{
                WebcastChatMessage, WebcastGiftMessage, WebcastLikeMessage, WebcastMemberMessage,
                WebcastRoomUserSeqMessage, WebcastSocialMessage,
            },
            types::CommonMessageData,
            user::UserIdentity,
        },
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::mpsc;

const CONSOLE_LIMIT: usize = 1200;
const CONSOLE_SNAPSHOT: usize = 300;
const HISTORY_GRACE_MS: i64 = 3000;
const HISTORY_LIMIT: usize = 20_000;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureFlags {
    #[serde(default = "default_true")]
    pub alerts: bool,
    #[serde(default = "default_true")]
    pub sounds: bool,
    #[serde(default = "default_true")]
    pub tts: bool,
    #[serde(default = "default_true")]
    pub local_voices: bool,
    #[serde(default = "default_true")]
    pub welcomes: bool,
    #[serde(default = "default_true")]
    pub event_replay: bool,
    #[serde(default = "default_true")]
    pub flow: bool,
    #[serde(default = "default_true")]
    pub moments: bool,
    #[serde(default = "default_true")]
    pub recap: bool,
}

impl Default for FeatureFlags {
    fn default() -> Self {
        Self {
            alerts: true,
            sounds: true,
            tts: true,
            local_voices: true,
            welcomes: true,
            event_replay: true,
            flow: true,
            moments: true,
            recap: true,
        }
    }
}

fn feature_allows(features: &FeatureFlags, kind: &str) -> bool {
    match kind {
        "alert" => features.alerts,
        "sound" => features.sounds,
        "tts" => features.tts,
        _ => true,
    }
}

pub struct Config {
    pub username: String,
    pub ui_root: PathBuf,
    pub history_path: PathBuf,
    pub rules_path: PathBuf,
    pub flows_path: PathBuf,
    pub moments_path: PathBuf,
    pub moments_dir: PathBuf,
    pub layout_path: PathBuf,
    pub sounds_dir: PathBuf,
    pub audio_path: PathBuf,
    pub voices_dir: PathBuf,
    pub piper_dir: PathBuf,
    pub kokoro_dir: PathBuf,
    pub features_path: PathBuf,
    pub recaps_dir: PathBuf,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct RuleSet {
    #[serde(default = "rules_version")]
    pub version: u32,
    #[serde(default)]
    pub rules: Vec<Rule>,
}

impl Default for RuleSet {
    fn default() -> Self {
        Self {
            version: 1,
            rules: default_rules(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub event: String,
    #[serde(default)]
    pub trigger: Value,
    #[serde(default)]
    pub filters: Vec<Value>,
    #[serde(default)]
    pub actions: Vec<RuleAction>,
    #[serde(default)]
    pub playback: Playback,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleAction {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub config: Value,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playback {
    #[serde(default = "default_queue")]
    pub queue: String,
    #[serde(default = "default_priority")]
    pub priority: String,
}

impl Default for Playback {
    fn default() -> Self {
        Self {
            queue: default_queue(),
            priority: default_priority(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowSet {
    #[serde(default = "rules_version")]
    pub version: u32,
    #[serde(default = "default_flow_id")]
    pub active_flow_id: String,
    #[serde(default)]
    pub flows: Vec<Flow>,
}

impl Default for FlowSet {
    fn default() -> Self {
        Self {
            version: 1,
            active_flow_id: "main".into(),
            flows: vec![default_flow()],
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flow {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub cues: Vec<Cue>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cue {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub trigger: CueTrigger,
    #[serde(default)]
    pub conditions: CueConditions,
    #[serde(default)]
    pub actions: Vec<RuleAction>,
    #[serde(default)]
    pub playback: Playback,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueTrigger {
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub minutes: u32,
    #[serde(default)]
    pub every_minutes: u32,
    #[serde(default)]
    pub after_minutes: u32,
    #[serde(default)]
    pub delay_seconds: u32,
    #[serde(default)]
    pub time: String,
}

impl Default for CueTrigger {
    fn default() -> Self {
        Self {
            kind: "manual".into(),
            minutes: 0,
            every_minutes: 20,
            after_minutes: 0,
            delay_seconds: 0,
            time: "21:00".into(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueConditions {
    #[serde(default = "default_true")]
    pub live_only: bool,
    #[serde(default)]
    pub max_runs: u32,
    #[serde(default = "default_grace")]
    pub grace_seconds: u32,
}

impl Default for CueConditions {
    fn default() -> Self {
        Self {
            live_only: true,
            max_runs: 0,
            grace_seconds: 90,
        }
    }
}

fn default_grace() -> u32 {
    90
}

fn default_flow_id() -> String {
    "main".into()
}

fn cue(id: &str, name: &str, trigger: CueTrigger, actions: Vec<RuleAction>, enabled: bool) -> Cue {
    Cue {
        id: id.into(),
        name: name.into(),
        enabled,
        trigger,
        conditions: CueConditions::default(),
        actions,
        playback: Playback::default(),
    }
}

fn default_flow() -> Flow {
    Flow {
        id: "main".into(),
        name: "Main show".into(),
        enabled: true,
        cues: vec![
            cue(
                "follow-reminder",
                "Follow reminder",
                CueTrigger {
                    kind: "interval".into(),
                    every_minutes: 20,
                    after_minutes: 5,
                    ..CueTrigger::default()
                },
                vec![rule_action(
                    "tts",
                    json!({
                        "template": "Quick reminder to follow if you are enjoying the stream!",
                        "voice": "",
                        "fader": "settings"
                    }),
                )],
                false,
            ),
            cue(
                "hype-check",
                "Hype check",
                CueTrigger {
                    kind: "elapsed".into(),
                    minutes: 60,
                    ..CueTrigger::default()
                },
                vec![rule_action(
                    "tts",
                    json!({
                        "template": "We are {minutes} minutes in. How is the stream going?",
                        "voice": "",
                        "fader": "settings"
                    }),
                )],
                false,
            ),
            cue(
                "stream-thanks",
                "Thanks for watching",
                CueTrigger {
                    kind: "end".into(),
                    delay_seconds: 10,
                    ..CueTrigger::default()
                },
                vec![rule_action(
                    "tts",
                    json!({
                        "template": "Thanks for watching everyone. See you next time!",
                        "voice": "",
                        "fader": "settings"
                    }),
                )],
                false,
            ),
        ],
    }
}

#[derive(Default)]
struct FlowRuntime {
    stream_key: i64,
    stream_started_at: i64,
    was_live: bool,
    offline_at: i64,
    cues: HashMap<String, CueRuntime>,
    last_cue: String,
    last_run_at: i64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentSet {
    #[serde(default = "rules_version")]
    pub version: u32,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_moment_volume")]
    pub volume: u8,
    #[serde(default = "default_moment_fit")]
    pub fit: String,
    #[serde(default = "default_moment_queue")]
    pub queue: String,
    #[serde(default = "default_moment_seconds")]
    pub max_seconds: u32,
    #[serde(default)]
    pub packs: Vec<MomentPack>,
}

impl Default for MomentSet {
    fn default() -> Self {
        Self {
            version: 1,
            enabled: true,
            volume: 80,
            fit: "cover".into(),
            queue: "queue".into(),
            max_seconds: 8,
            packs: default_moment_packs(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentPack {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub trigger: MomentTrigger,
    #[serde(default)]
    pub levels: Vec<MomentLevel>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentTrigger {
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub gift_id: i64,
    #[serde(default)]
    pub gift_name: String,
}

impl Default for MomentTrigger {
    fn default() -> Self {
        Self {
            kind: "manual".into(),
            gift_id: 0,
            gift_name: String::new(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentLevel {
    pub id: String,
    #[serde(default)]
    pub threshold: i64,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub clip: MomentClip,
    #[serde(default = "default_level_volume")]
    pub volume: u8,
    #[serde(default)]
    pub queue: String,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MomentClip {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub file: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MomentAsset {
    pub id: String,
    pub file: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
    #[serde(default)]
    pub uploaded_at: i64,
}

#[derive(Default)]
struct MomentRuntime {
    stream_key: i64,
    follows: i64,
    shares: i64,
    likes_baseline: i64,
    likes: i64,
    combos: HashMap<String, ComboState>,
    fired: HashSet<String>,
    last_moment: String,
    last_at: i64,
}

#[derive(Default, Clone)]
struct ComboState {
    repeat: i64,
    last_at: i64,
    fired: HashSet<i64>,
}

#[derive(Clone)]
struct MomentPlayback {
    volume: u8,
    fit: String,
    max_seconds: u32,
    queue: String,
}

impl MomentPlayback {
    fn from_set(set: &MomentSet) -> Self {
        Self {
            volume: set.volume,
            fit: set.fit.clone(),
            max_seconds: set.max_seconds,
            queue: set.queue.clone(),
        }
    }
}

fn default_moment_volume() -> u8 {
    80
}

fn default_level_volume() -> u8 {
    100
}

fn default_moment_fit() -> String {
    "cover".into()
}

fn default_moment_queue() -> String {
    "queue".into()
}

fn default_moment_seconds() -> u32 {
    8
}

fn moment_level(id: &str, threshold: i64, builtin: &str) -> MomentLevel {
    MomentLevel {
        id: id.into(),
        threshold,
        enabled: true,
        clip: MomentClip {
            kind: "builtin".into(),
            id: builtin.into(),
            file: String::new(),
        },
        volume: 100,
        queue: String::new(),
    }
}

fn default_moment_packs() -> Vec<MomentPack> {
    vec![
        MomentPack {
            id: "rose-combo".into(),
            name: "Rose combo".into(),
            enabled: false,
            trigger: MomentTrigger {
                kind: "giftCombo".into(),
                gift_id: 5655,
                gift_name: "Rose".into(),
            },
            levels: vec![
                moment_level("rose-10", 10, "gift-burst"),
                moment_level("rose-50", 50, "gift-burst"),
                moment_level("rose-100", 100, "gift-burst"),
            ],
        },
        MomentPack {
            id: "follows".into(),
            name: "New followers".into(),
            enabled: false,
            trigger: MomentTrigger {
                kind: "follows".into(),
                ..MomentTrigger::default()
            },
            levels: vec![
                moment_level("follows-5", 5, "confetti"),
                moment_level("follows-10", 10, "confetti"),
                moment_level("follows-25", 25, "spotlight"),
            ],
        },
        MomentPack {
            id: "likes".into(),
            name: "Likes".into(),
            enabled: false,
            trigger: MomentTrigger {
                kind: "likes".into(),
                ..MomentTrigger::default()
            },
            levels: vec![
                moment_level("likes-1000", 1000, "like-wave"),
                moment_level("likes-5000", 5000, "like-wave"),
                moment_level("likes-10000", 10000, "like-wave"),
            ],
        },
    ]
}

#[derive(Default, Clone)]
struct CueRuntime {
    runs: u32,
    fired: bool,
    next_at: Option<i64>,
    clock_key: String,
}

fn rules_version() -> u32 {
    1
}

fn default_true() -> bool {
    true
}

fn default_queue() -> String {
    "Wait in line".into()
}

fn default_priority() -> String {
    "Normal".into()
}

fn priority_rank(priority: &str) -> u8 {
    match priority {
        "High" => 2,
        "Low" => 0,
        _ => 1,
    }
}

fn parse_clock(time: &str) -> Option<(u32, u32)> {
    let mut parts = time.split(':');
    let hour = parts.next()?.trim().parse::<u32>().ok()?;
    let minute = parts.next()?.trim().parse::<u32>().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    Some((hour, minute))
}

fn clock_target(time: &str, now: i64, day_offset: i64) -> Option<(i64, String)> {
    use chrono::{Local, TimeZone};
    let (hour, minute) = parse_clock(time)?;
    let base = Local.timestamp_millis_opt(now).single()?;
    let date = base.date_naive() + chrono::Duration::days(day_offset);
    let naive = date.and_hms_opt(hour, minute, 0)?;
    let local = Local.from_local_datetime(&naive).earliest()?;
    Some((
        local.timestamp_millis(),
        date.format("%Y-%m-%d").to_string(),
    ))
}

fn moment_label(pack: &MomentPack, level: &MomentLevel) -> String {
    match pack.trigger.kind.as_str() {
        "giftCombo" => {
            let gift = if pack.trigger.gift_name.is_empty() {
                "Gift"
            } else {
                pack.trigger.gift_name.as_str()
            };
            format!("{gift} x{}", level.threshold)
        }
        "follows" => format!("+{} followers", level.threshold),
        "shares" => format!("+{} shares", level.threshold),
        "likes" => format!("{} likes", level.threshold),
        _ => pack.name.clone(),
    }
}

fn cue_trigger_label(cue: &Cue) -> String {
    match cue.trigger.kind.as_str() {
        "start" => "Stream start".into(),
        "elapsed" => format!(
            "Start +{}:{:02}",
            cue.trigger.minutes / 60,
            cue.trigger.minutes % 60
        ),
        "interval" => format!("Every {} min", cue.trigger.every_minutes.max(1)),
        "clock" => format!("At {}", cue.trigger.time),
        "end" => "Stream end".into(),
        _ => "Manual".into(),
    }
}

fn cue_due(
    cue: &Cue,
    rt: &mut CueRuntime,
    now: i64,
    live: bool,
    anchor: i64,
    offline_at: i64,
) -> bool {
    if cue.conditions.max_runs > 0 && rt.runs >= cue.conditions.max_runs {
        return false;
    }
    let grace = cue.conditions.grace_seconds.max(1) as i64 * 1000;
    match cue.trigger.kind.as_str() {
        "start" | "elapsed" => {
            if rt.fired || !live || anchor <= 0 {
                return false;
            }
            let target = if cue.trigger.kind == "start" {
                anchor + cue.trigger.delay_seconds as i64 * 1000
            } else {
                anchor + cue.trigger.minutes as i64 * 60_000
            };
            if now < target {
                return false;
            }
            rt.fired = true;
            now <= target + grace
        }
        "interval" => {
            if !live || anchor <= 0 {
                return false;
            }
            let every = cue.trigger.every_minutes.max(1) as i64 * 60_000;
            let base = anchor + cue.trigger.after_minutes as i64 * 60_000;
            let next = match rt.next_at {
                Some(next) => next,
                None => {
                    let next = if now <= base + grace {
                        base
                    } else {
                        now + every
                    };
                    rt.next_at = Some(next);
                    next
                }
            };
            if now < next {
                return false;
            }
            rt.next_at = Some(now + every);
            now <= next + grace
        }
        "clock" => {
            if !live {
                return false;
            }
            let (target, key) = match clock_target(&cue.trigger.time, now, 0) {
                Some(value) => value,
                None => return false,
            };
            if rt.clock_key == key || now < target {
                return false;
            }
            rt.clock_key = key;
            now <= target + grace
        }
        "end" => {
            if rt.fired || live || offline_at <= 0 {
                return false;
            }
            let target = offline_at + cue.trigger.delay_seconds as i64 * 1000;
            if now < target {
                return false;
            }
            rt.fired = true;
            now <= target + grace
        }
        _ => false,
    }
}

fn next_cue(
    flow: &Flow,
    rt: &FlowRuntime,
    now: i64,
    live: bool,
    anchor: i64,
    offline_at: i64,
) -> Option<(String, String, i64, String)> {
    let mut best: Option<(String, String, i64, String)> = None;
    for cue in &flow.cues {
        if !cue.enabled || cue.trigger.kind == "manual" {
            continue;
        }
        let status = rt.cues.get(&cue.id).cloned().unwrap_or_default();
        if cue.conditions.max_runs > 0 && status.runs >= cue.conditions.max_runs {
            continue;
        }
        let at = match cue.trigger.kind.as_str() {
            "start" => {
                if status.fired || !live || anchor <= 0 {
                    continue;
                }
                anchor + cue.trigger.delay_seconds as i64 * 1000
            }
            "elapsed" => {
                if status.fired || !live || anchor <= 0 {
                    continue;
                }
                anchor + cue.trigger.minutes as i64 * 60_000
            }
            "interval" => {
                if !live || anchor <= 0 {
                    continue;
                }
                let every = cue.trigger.every_minutes.max(1) as i64 * 60_000;
                let base = anchor + cue.trigger.after_minutes as i64 * 60_000;
                status.next_at.unwrap_or_else(|| {
                    if now <= base + cue.conditions.grace_seconds.max(1) as i64 * 1000 {
                        base
                    } else {
                        now + every
                    }
                })
            }
            "clock" => {
                if !live {
                    continue;
                }
                let (today, key) = match clock_target(&cue.trigger.time, now, 0) {
                    Some(value) => value,
                    None => continue,
                };
                if status.clock_key == key {
                    match clock_target(&cue.trigger.time, now, 1) {
                        Some((at, _)) => at,
                        None => continue,
                    }
                } else if today >= now - 90_000 {
                    today
                } else {
                    match clock_target(&cue.trigger.time, now, 1) {
                        Some((at, _)) => at,
                        None => continue,
                    }
                }
            }
            "end" => {
                if status.fired || live || offline_at <= 0 {
                    continue;
                }
                offline_at + cue.trigger.delay_seconds as i64 * 1000
            }
            _ => continue,
        };
        if best.as_ref().map(|item| at < item.2).unwrap_or(true) {
            best = Some((cue.id.clone(), cue.name.clone(), at, cue_trigger_label(cue)));
        }
    }
    best
}

fn rule_action(kind: &str, config: Value) -> RuleAction {
    RuleAction {
        kind: kind.into(),
        enabled: true,
        config,
    }
}

fn default_rules() -> Vec<Rule> {
    vec![
        Rule {
            id: "gift-alert".into(),
            name: "Gift alert".into(),
            enabled: true,
            event: "gift".into(),
            trigger: json!({ "gift": "Any gift", "value": "Any value" }),
            filters: vec![
                json!({ "type": "from", "value": "Everyone" }),
                json!({ "type": "cooldown", "value": "Once per viewer per minute" }),
            ],
            actions: vec![
                rule_action(
                    "alert",
                    json!({ "layout": "Gift burst", "duration": 4, "useGiftArt": true }),
                ),
                rule_action(
                    "sound",
                    json!({ "name": "Card Fan 1", "trim": 3, "volume": 80 }),
                ),
                rule_action(
                    "tts",
                    json!({ "voice": "Use event default (Ryan)", "template": "{user} sent {gift}!" }),
                ),
                rule_action("wait", json!({ "seconds": 1 })),
            ],
            playback: Playback::default(),
        },
        Rule {
            id: "follow-alert".into(),
            name: "Follow alert".into(),
            enabled: true,
            event: "follow".into(),
            trigger: json!({ "who": "New followers", "cooldown": "No cooldown" }),
            filters: vec![json!({ "type": "from", "value": "Everyone" })],
            actions: vec![
                rule_action(
                    "alert",
                    json!({ "layout": "Gift burst", "duration": 4, "useGiftArt": true }),
                ),
                rule_action(
                    "sound",
                    json!({ "name": "Card Fan 1", "trim": 3, "volume": 80 }),
                ),
                rule_action(
                    "tts",
                    json!({ "voice": "Use event default (Ryan)", "template": "Thanks for the follow, {user}!" }),
                ),
            ],
            playback: Playback::default(),
        },
        Rule {
            id: "like-goal".into(),
            name: "Like goal".into(),
            enabled: true,
            event: "like".into(),
            trigger: json!({ "goal": 50000 }),
            filters: vec![],
            actions: vec![
                rule_action(
                    "alert",
                    json!({ "layout": "Minimal toast", "duration": 4, "useGiftArt": true }),
                ),
                rule_action(
                    "sound",
                    json!({ "name": "Card Fan 1", "trim": 2, "volume": 70 }),
                ),
            ],
            playback: Playback::default(),
        },
        Rule {
            id: "big-gift".into(),
            name: "Big gift".into(),
            enabled: false,
            event: "gift".into(),
            trigger: json!({ "gift": "Any gift", "value": "At least 999 coins" }),
            filters: vec![json!({ "type": "cooldown", "value": "No cooldown" })],
            actions: vec![
                rule_action(
                    "alert",
                    json!({ "layout": "Spotlight", "duration": 5, "useGiftArt": true }),
                ),
                rule_action(
                    "sound",
                    json!({ "name": "Card Fan 1", "trim": 5, "volume": 90 }),
                ),
                rule_action(
                    "tts",
                    json!({ "voice": "Use event default (Ryan)", "template": "Huge gift from {user}!" }),
                ),
            ],
            playback: Playback {
                queue: "Interrupt what is playing".into(),
                priority: "High".into(),
            },
        },
    ]
}

fn load_rule_set(path: &Path) -> RuleSet {
    let loaded = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<RuleSet>(&text).ok());
    match loaded {
        Some(set) if !set.rules.is_empty() => set,
        _ => {
            let set = RuleSet::default();
            let _ = save_rule_set(path, &set);
            set
        }
    }
}

fn save_rule_set(path: &Path, set: &RuleSet) -> std::io::Result<()> {
    let text = serde_json::to_string_pretty(set)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, text)
}

fn load_flow_set(path: &Path) -> FlowSet {
    let loaded = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<FlowSet>(&text).ok());
    match loaded {
        Some(set) if !set.flows.is_empty() => set,
        _ => {
            let set = FlowSet::default();
            let _ = save_flow_set(path, &set);
            set
        }
    }
}

fn save_flow_set(path: &Path, set: &FlowSet) -> std::io::Result<()> {
    let text = serde_json::to_string_pretty(set)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, text)
}

fn load_moment_set(path: &Path) -> MomentSet {
    let loaded = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<MomentSet>(&text).ok());
    match loaded {
        Some(set) => set,
        _ => {
            let set = MomentSet::default();
            let _ = save_moment_set(path, &set);
            set
        }
    }
}

fn save_moment_set(path: &Path, set: &MomentSet) -> std::io::Result<()> {
    let text = serde_json::to_string_pretty(set)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, text)
}

fn load_moment_assets(dir: &Path) -> Vec<MomentAsset> {
    let path = dir.join("assets.json");
    let list = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<MomentAsset>>(&text).ok())
        .unwrap_or_default();
    list.into_iter()
        .filter(|asset| dir.join(&asset.file).exists())
        .collect()
}

fn save_moment_assets(dir: &Path, assets: &[MomentAsset]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let text = serde_json::to_string_pretty(assets)?;
    std::fs::write(dir.join("assets.json"), text)
}

fn parse_coins(value: &str) -> i64 {
    value
        .split_whitespace()
        .find_map(|part| {
            let cleaned: String = part.chars().filter(|c| c.is_ascii_digit()).collect();
            if cleaned.is_empty() {
                None
            } else {
                cleaned.parse::<i64>().ok()
            }
        })
        .unwrap_or(0)
}

fn event_user_id(event: &Value) -> String {
    event
        .get("user")
        .and_then(|user| user.get("uniqueId"))
        .and_then(Value::as_str)
        .unwrap_or("anon")
        .to_string()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    state: String,
    username: String,
    room_id: Option<String>,
    title: String,
    viewers: i64,
    started_at: Option<i64>,
    message: String,
}

#[derive(Clone, Serialize, Default)]
struct Counts {
    total: u64,
    join: u64,
    chat: u64,
    gift: u64,
    like: u64,
    follow: u64,
    share: u64,
    viewers: u64,
}

const SESSION_RECONNECT_GRACE_MS: i64 = 120_000;
const SESSION_MAX_GIFTERS: usize = 800;
const SESSION_KEEP_GIFTERS: usize = 400;
const SESSION_MAX_GIFTS: usize = 300;
const SESSION_KEEP_GIFTS: usize = 150;
const SESSION_MAX_HIGHLIGHTS: usize = 24;
const SESSION_MAX_FILES: usize = 30;

const FOLLOW_MILESTONES: [i64; 8] = [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000];
const LIKE_MILESTONES: [i64; 7] = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000];
const SHARE_MILESTONES: [i64; 5] = [10, 50, 100, 500, 1_000];

#[derive(Clone, Default)]
struct SessionGifter {
    name: String,
    coins: i64,
}

#[derive(Clone, Default)]
struct SessionGift {
    name: String,
    count: i64,
    coins: i64,
}

#[derive(Clone, Default)]
struct SessionHighlight {
    at: i64,
    kind: String,
    title: String,
    sub: String,
    weight: i64,
    key: String,
}

#[derive(Clone, Default)]
struct SessionRecap {
    started_at: Option<i64>,
    ended_at: Option<i64>,
    peak_viewers: i64,
    coins: i64,
    likes: i64,
    likes_baseline: i64,
    followers: i64,
    shares: i64,
    comments: i64,
    joins: i64,
    gifts: i64,
    gifters: HashMap<String, SessionGifter>,
    gifts_by_name: HashMap<String, SessionGift>,
    highlights: Vec<SessionHighlight>,
    fired_milestones: HashSet<String>,
}

impl SessionRecap {
    fn new(now: i64) -> Self {
        Self {
            started_at: Some(now),
            ..Default::default()
        }
    }

    fn is_live(&self) -> bool {
        self.started_at.is_some() && self.ended_at.is_none()
    }

    fn at(&self, now: i64) -> i64 {
        self.started_at
            .map(|start| (now - start).max(0))
            .unwrap_or(0)
    }

    fn push_highlight(&mut self, highlight: SessionHighlight) {
        if highlight.weight <= 0 {
            return;
        }
        if !highlight.key.is_empty() && self.fired_milestones.contains(&highlight.key) {
            return;
        }
        if !highlight.key.is_empty() {
            self.fired_milestones.insert(highlight.key.clone());
        }
        self.highlights.push(highlight);
        while self.highlights.len() > SESSION_MAX_HIGHLIGHTS {
            let lowest = self
                .highlights
                .iter()
                .enumerate()
                .min_by_key(|(_, item)| item.weight)
                .map(|(index, _)| index);
            match lowest {
                Some(index) => {
                    self.highlights.remove(index);
                }
                None => break,
            }
        }
    }

    fn trim_gifters(&mut self) {
        if self.gifters.len() <= SESSION_MAX_GIFTERS {
            return;
        }
        let mut ranked: Vec<(String, i64)> = self
            .gifters
            .iter()
            .map(|(key, value)| (key.clone(), value.coins))
            .collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        ranked.truncate(SESSION_KEEP_GIFTERS);
        let keep: HashSet<String> = ranked.into_iter().map(|(key, _)| key).collect();
        self.gifters.retain(|key, _| keep.contains(key));
    }

    fn trim_gifts(&mut self) {
        if self.gifts_by_name.len() <= SESSION_MAX_GIFTS {
            return;
        }
        let mut ranked: Vec<(String, i64)> = self
            .gifts_by_name
            .iter()
            .map(|(key, value)| (key.clone(), value.coins))
            .collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        ranked.truncate(SESSION_KEEP_GIFTS);
        let keep: HashSet<String> = ranked.into_iter().map(|(key, _)| key).collect();
        self.gifts_by_name.retain(|key, _| keep.contains(key));
    }

    fn record_chat(&mut self) {
        if self.is_live() {
            self.comments += 1;
        }
    }

    fn record_join(&mut self) {
        if self.is_live() {
            self.joins += 1;
        }
    }

    fn record_viewers(&mut self, viewers: i64) {
        if self.is_live() && viewers > self.peak_viewers {
            self.peak_viewers = viewers;
        }
    }

    fn record_gift(
        &mut self,
        now: i64,
        user_id: &str,
        name: &str,
        gift_name: &str,
        repeat: i64,
        coins: i64,
    ) {
        if !self.is_live() {
            return;
        }
        let at = self.at(now);
        let repeat = repeat.max(1);
        self.coins = self.coins.saturating_add(coins);
        self.gifts = self.gifts.saturating_add(repeat);

        if !user_id.is_empty() {
            let gifter = self.gifters.entry(user_id.to_string()).or_default();
            if !name.is_empty() {
                gifter.name = name.to_string();
            }
            gifter.coins = gifter.coins.saturating_add(coins);
        }
        if !gift_name.is_empty() {
            let gift = self.gifts_by_name.entry(gift_name.to_string()).or_default();
            gift.name = gift_name.to_string();
            gift.count = gift.count.saturating_add(repeat);
            gift.coins = gift.coins.saturating_add(coins);
        }

        if coins > 0 {
            let title = if repeat > 1 {
                format!("{gift_name} ×{repeat}")
            } else {
                gift_name.to_string()
            };
            self.push_highlight(SessionHighlight {
                at,
                kind: "gift".into(),
                title,
                sub: format!("from {name}"),
                weight: coins,
                key: String::new(),
            });
        }

        if self.gifters.len() > SESSION_MAX_GIFTERS {
            self.trim_gifters();
        }
        if self.gifts_by_name.len() > SESSION_MAX_GIFTS {
            self.trim_gifts();
        }
    }

    fn record_follow(&mut self, now: i64) {
        if !self.is_live() {
            return;
        }
        self.followers = self.followers.saturating_add(1);
        for threshold in FOLLOW_MILESTONES {
            if self.followers == threshold {
                self.push_highlight(SessionHighlight {
                    at: self.at(now),
                    kind: "follow".into(),
                    title: format!("+{threshold} followers"),
                    sub: "this stream".into(),
                    weight: 500 + threshold,
                    key: format!("follow:{threshold}"),
                });
            }
        }
    }

    fn record_like(&mut self, now: i64, total: i64) {
        if !self.is_live() || total <= 0 {
            return;
        }
        if self.likes_baseline <= 0 {
            self.likes_baseline = (total - 1).max(0);
        }
        let value = (total - self.likes_baseline).max(0);
        if value > self.likes {
            self.likes = value;
        }
        for threshold in LIKE_MILESTONES {
            if self.likes >= threshold {
                self.push_highlight(SessionHighlight {
                    at: self.at(now),
                    kind: "like".into(),
                    title: format!("{} likes", format_thousands(threshold)),
                    sub: "milestone".into(),
                    weight: 300 + threshold / 10,
                    key: format!("like:{threshold}"),
                });
            }
        }
    }

    fn record_share(&mut self, now: i64) {
        if !self.is_live() {
            return;
        }
        self.shares = self.shares.saturating_add(1);
        for threshold in SHARE_MILESTONES {
            if self.shares >= threshold {
                self.push_highlight(SessionHighlight {
                    at: self.at(now),
                    kind: "share".into(),
                    title: format!("{threshold} shares"),
                    sub: "this stream".into(),
                    weight: 200 + threshold * 2,
                    key: format!("share:{threshold}"),
                });
            }
        }
    }

    fn top_gifters(&self) -> Vec<Value> {
        let mut ranked: Vec<&SessionGifter> = self.gifters.values().collect();
        ranked.sort_by(|a, b| b.coins.cmp(&a.coins).then_with(|| a.name.cmp(&b.name)));
        ranked
            .into_iter()
            .take(3)
            .map(|gifter| {
                let name = if gifter.name.trim().is_empty() {
                    "viewer"
                } else {
                    gifter.name.as_str()
                };
                json!({ "name": name, "coins": gifter.coins })
            })
            .collect()
    }

    fn top_gifts(&self) -> Vec<Value> {
        let mut ranked: Vec<&SessionGift> = self.gifts_by_name.values().collect();
        ranked.sort_by(|a, b| {
            b.coins
                .cmp(&a.coins)
                .then_with(|| b.count.cmp(&a.count))
                .then_with(|| a.name.cmp(&b.name))
        });
        ranked
            .into_iter()
            .take(3)
            .map(|gift| {
                json!({
                    "name": gift.name,
                    "count": gift.count,
                    "coins": gift.coins
                })
            })
            .collect()
    }

    fn select_moments(&self) -> Vec<Value> {
        let mut pool = self.highlights.clone();

        if self.followers > 0 && !pool.iter().any(|item| item.kind == "follow") {
            pool.push(SessionHighlight {
                at: 0,
                kind: "follow".into(),
                title: format!("+{} followers", format_thousands(self.followers)),
                sub: "this stream".into(),
                weight: 60,
                key: "fallback:follow".into(),
            });
        }
        if self.likes > 0 && !pool.iter().any(|item| item.kind == "like") {
            pool.push(SessionHighlight {
                at: 0,
                kind: "like".into(),
                title: format!("{} likes", format_thousands(self.likes)),
                sub: "this stream".into(),
                weight: 50,
                key: "fallback:like".into(),
            });
        }
        if self.coins > 0 && !pool.iter().any(|item| item.kind == "gift") {
            pool.push(SessionHighlight {
                at: 0,
                kind: "gift".into(),
                title: format!("{} coins", format_thousands(self.coins)),
                sub: "this stream".into(),
                weight: 40,
                key: "fallback:gift".into(),
            });
        }

        let mut chosen: Vec<SessionHighlight> = Vec::new();
        for kind in ["gift", "follow", "like", "share"] {
            if chosen.len() >= 3 {
                break;
            }
            if let Some(item) = pool
                .iter()
                .filter(|item| item.kind == kind)
                .max_by_key(|item| item.weight)
                .cloned()
            {
                chosen.push(item);
            }
        }
        if chosen.len() < 3 {
            let mut rest = pool;
            rest.sort_by_key(|item| std::cmp::Reverse(item.weight));
            for item in rest {
                if chosen.len() >= 3 {
                    break;
                }
                if chosen
                    .iter()
                    .any(|current| current.title == item.title && current.kind == item.kind)
                {
                    continue;
                }
                chosen.push(item);
            }
        }
        chosen.sort_by_key(|item| item.at);
        chosen
            .into_iter()
            .map(|item| {
                json!({
                    "at": item.at,
                    "kind": item.kind,
                    "title": item.title,
                    "sub": item.sub
                })
            })
            .collect()
    }

    fn to_json(&self, username: &str, live: bool, now: i64) -> Value {
        let started = self.started_at.unwrap_or(now);
        let ended = self.ended_at.unwrap_or(now);
        json!({
            "available": self.started_at.is_some(),
            "live": live && self.ended_at.is_none(),
            "username": username,
            "session": {
                "startedAt": self.started_at,
                "endedAt": self.ended_at,
                "durationMs": (ended - started).max(0),
                "peakViewers": self.peak_viewers,
                "coins": self.coins,
                "likes": self.likes,
                "followers": self.followers,
                "shares": self.shares,
                "comments": self.comments,
                "joins": self.joins,
                "gifts": self.gifts,
                "topGifters": self.top_gifters(),
                "topGifts": self.top_gifts(),
                "moments": self.select_moments()
            }
        })
    }
}

fn format_thousands(value: i64) -> String {
    if value == 0 {
        return "0".into();
    }
    let negative = value < 0;
    let mut number = value.abs();
    let mut digits: Vec<u8> = Vec::new();
    while number > 0 {
        digits.push((number % 10) as u8);
        number /= 10;
    }
    let mut out = String::new();
    let length = digits.len();
    for (index, digit) in digits.iter().rev().enumerate() {
        if index > 0 && (length - index).is_multiple_of(3) {
            out.push(',');
        }
        out.push((b'0' + digit) as char);
    }
    if negative {
        out.insert(0, '-');
    }
    out
}

fn prune_recaps(dir: &Path) {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("recap-"))
                .unwrap_or(false)
        })
        .collect();
    if files.len() <= SESSION_MAX_FILES {
        return;
    }
    files.sort();
    let remove = files.len() - SESSION_MAX_FILES;
    for path in files.into_iter().take(remove) {
        let _ = std::fs::remove_file(path);
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ViewerRecord {
    visits: u64,
    first_seen: i64,
    last_seen: i64,
    nickname: String,
}

#[derive(Default)]
struct SeenMessages {
    set: HashSet<i64>,
    order: VecDeque<i64>,
}

impl SeenMessages {
    fn seen(&mut self, id: i64) -> bool {
        if id == 0 {
            return false;
        }
        if self.set.contains(&id) {
            return true;
        }
        self.set.insert(id);
        self.order.push_back(id);
        while self.order.len() > 5000 {
            if let Some(old) = self.order.pop_front() {
                self.set.remove(&old);
            }
        }
        false
    }
}

struct ClientHandle {
    tx: mpsc::Sender<String>,
    console: bool,
    moment: bool,
}

struct ShareSession {
    token: String,
    handle: tokio::task::AbortHandle,
}

#[derive(Clone)]
struct ShareCtx {
    token: String,
    expires_at: i64,
    png: PathBuf,
    video: Option<PathBuf>,
}

#[derive(Deserialize)]
struct ShareRequest {
    #[serde(default = "default_true")]
    video: bool,
}

struct AppState {
    username: String,
    ui_root: PathBuf,
    history_path: PathBuf,
    rules_path: PathBuf,
    rules: Mutex<Vec<Rule>>,
    flows_path: PathBuf,
    flows: Mutex<FlowSet>,
    flow_runtime: Mutex<FlowRuntime>,
    moments_path: PathBuf,
    moments_dir: PathBuf,
    moments: Mutex<MomentSet>,
    moment_runtime: Mutex<MomentRuntime>,
    moment_assets: Mutex<Vec<MomentAsset>>,
    layout_path: PathBuf,
    layout: Mutex<Value>,
    sounds_dir: PathBuf,
    sounds: Mutex<Vec<Value>>,
    audio_path: PathBuf,
    audio: Mutex<AudioSettings>,
    voices_dir: PathBuf,
    piper_dir: PathBuf,
    kokoro_dir: PathBuf,
    features_path: PathBuf,
    features: Mutex<FeatureFlags>,
    recaps_dir: PathBuf,
    session: Mutex<SessionRecap>,
    last_recap: Mutex<Option<Value>>,
    last_export_png: Mutex<Option<PathBuf>>,
    last_export_video: Mutex<Option<PathBuf>>,
    share: Mutex<Option<ShareSession>>,
    tts_lock: Mutex<()>,
    cooldowns: Mutex<HashMap<String, Instant>>,
    followers: Mutex<HashSet<String>>,
    like_milestones: Mutex<HashMap<String, i64>>,
    next_run: AtomicU64,
    status: Mutex<Status>,
    counts: Mutex<Counts>,
    console: Mutex<VecDeque<Value>>,
    clients: Mutex<HashMap<u64, ClientHandle>>,
    history: Mutex<HashMap<String, ViewerRecord>>,
    history_dirty: AtomicBool,
    seen_joins: Mutex<HashSet<String>>,
    seen_chats: Mutex<HashSet<String>>,
    seen_messages: Mutex<SeenMessages>,
    last_like: Mutex<HashMap<String, Instant>>,
    connected_at: AtomicI64,
    last_status_broadcast: AtomicI64,
    flow_last_broadcast: AtomicI64,
    next_client: AtomicU64,
}

impl AppState {
    fn new(config: &Config) -> Arc<Self> {
        let history: HashMap<String, ViewerRecord> = std::fs::read_to_string(&config.history_path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let rules = load_rule_set(&config.rules_path).rules;
        let flows = load_flow_set(&config.flows_path);
        let moments = load_moment_set(&config.moments_path);
        let _ = std::fs::create_dir_all(&config.moments_dir);
        let moment_assets = load_moment_assets(&config.moments_dir);
        let layout = std::fs::read_to_string(&config.layout_path)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .unwrap_or(Value::Null);
        let _ = std::fs::create_dir_all(&config.sounds_dir);
        let sounds = load_sounds_index(&config.sounds_dir);
        let audio = std::fs::read_to_string(&config.audio_path)
            .ok()
            .and_then(|text| serde_json::from_str::<AudioSettings>(&text).ok())
            .unwrap_or_default();
        let features = std::fs::read_to_string(&config.features_path)
            .ok()
            .and_then(|text| serde_json::from_str::<FeatureFlags>(&text).ok())
            .unwrap_or_default();
        let _ = std::fs::create_dir_all(&config.recaps_dir);
        let last_recap = std::fs::read_to_string(config.recaps_dir.join("last.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok());

        Arc::new(Self {
            username: config.username.clone(),
            ui_root: config.ui_root.clone(),
            history_path: config.history_path.clone(),
            rules_path: config.rules_path.clone(),
            rules: Mutex::new(rules),
            flows_path: config.flows_path.clone(),
            flows: Mutex::new(flows),
            flow_runtime: Mutex::new(FlowRuntime::default()),
            moments_path: config.moments_path.clone(),
            moments_dir: config.moments_dir.clone(),
            moments: Mutex::new(moments),
            moment_runtime: Mutex::new(MomentRuntime::default()),
            moment_assets: Mutex::new(moment_assets),
            layout_path: config.layout_path.clone(),
            layout: Mutex::new(layout),
            sounds_dir: config.sounds_dir.clone(),
            sounds: Mutex::new(sounds),
            audio_path: config.audio_path.clone(),
            audio: Mutex::new(audio),
            voices_dir: config.voices_dir.clone(),
            piper_dir: config.piper_dir.clone(),
            kokoro_dir: config.kokoro_dir.clone(),
            features_path: config.features_path.clone(),
            features: Mutex::new(features),
            recaps_dir: config.recaps_dir.clone(),
            session: Mutex::new(SessionRecap::default()),
            last_recap: Mutex::new(last_recap),
            last_export_png: Mutex::new(None),
            last_export_video: Mutex::new(None),
            share: Mutex::new(None),
            tts_lock: Mutex::new(()),
            cooldowns: Mutex::new(HashMap::new()),
            followers: Mutex::new(HashSet::new()),
            like_milestones: Mutex::new(HashMap::new()),
            next_run: AtomicU64::new(0),
            status: Mutex::new(Status {
                state: "starting".into(),
                username: config.username.clone(),
                room_id: None,
                title: String::new(),
                viewers: 0,
                started_at: None,
                message: "Starting".into(),
            }),
            counts: Mutex::new(Counts::default()),
            console: Mutex::new(VecDeque::with_capacity(CONSOLE_LIMIT)),
            clients: Mutex::new(HashMap::new()),
            history: Mutex::new(history),
            history_dirty: AtomicBool::new(false),
            seen_joins: Mutex::new(HashSet::new()),
            seen_chats: Mutex::new(HashSet::new()),
            seen_messages: Mutex::new(SeenMessages::default()),
            last_like: Mutex::new(HashMap::new()),
            connected_at: AtomicI64::new(0),
            last_status_broadcast: AtomicI64::new(0),
            flow_last_broadcast: AtomicI64::new(0),
            next_client: AtomicU64::new(0),
        })
    }

    fn next_client_id(&self) -> u64 {
        self.next_client.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn status_json(&self) -> Value {
        let status = self.status.lock().unwrap().clone();
        let mut value = serde_json::to_value(status).unwrap_or_else(|_| json!({}));
        value["type"] = json!("status");
        value["clients"] = json!(self.clients.lock().unwrap().len());
        value
    }

    fn stats_json(&self) -> Value {
        let counts = self.counts.lock().unwrap().clone();
        let viewers = self.status.lock().unwrap().viewers;
        json!({ "type": "stats", "counts": counts, "viewers": viewers })
    }

    fn broadcast_all(&self, value: &Value) {
        let text = value.to_string();
        let mut clients = self.clients.lock().unwrap();
        clients.retain(|_, client| {
            !matches!(
                client.tx.try_send(text.clone()),
                Err(mpsc::error::TrySendError::Closed(_))
            )
        });
    }

    fn broadcast_status(&self) {
        self.broadcast_all(&self.status_json());
    }

    fn has_console_clients(&self) -> bool {
        self.clients
            .lock()
            .unwrap()
            .values()
            .any(|client| client.console)
    }

    fn broadcast_console(&self, event: Value) {
        if !self.has_console_clients() {
            return;
        }
        let text = json!({ "type": "event", "event": event }).to_string();
        let mut clients = self.clients.lock().unwrap();
        clients.retain(|_, client| {
            if !client.console {
                return true;
            }
            client.tx.try_send(text.clone()).is_ok()
        });
    }

    fn emit_console(self: &Arc<Self>, event: Value) {
        {
            let mut console = self.console.lock().unwrap();
            console.push_back(event.clone());
            if console.len() > CONSOLE_LIMIT {
                console.pop_front();
            }
        }
        self.run_rules(&event);
        self.broadcast_console(event);
    }

    fn console_snapshot(&self, count: usize) -> Vec<Value> {
        let console = self.console.lock().unwrap();
        let start = console.len().saturating_sub(count);
        console.iter().skip(start).cloned().collect()
    }

    fn message_seen(&self, id: i64) -> bool {
        self.seen_messages.lock().unwrap().seen(id)
    }

    fn update_status(&self, update: impl FnOnce(&mut Status)) {
        let mut status = self.status.lock().unwrap();
        update(&mut status);
    }

    fn update_room_info(&self, title: String, viewers: i64) {
        let mut status = self.status.lock().unwrap();
        if status.state == "live" {
            status.title = title;
            status.viewers = viewers;
            status.message = "Live".into();
        }
    }

    fn clear_recap_outputs(&self) {
        *self.last_export_png.lock().unwrap() = None;
        *self.last_export_video.lock().unwrap() = None;
        if let Some(session) = self.share.lock().unwrap().take() {
            session.handle.abort();
        }
    }

    fn begin_session(&self, now: i64) {
        let mut session = self.session.lock().unwrap();
        if session.started_at.is_none() {
            *session = SessionRecap::new(now);
            self.clear_recap_outputs();
            return;
        }
        if let Some(ended) = session.ended_at {
            if now.saturating_sub(ended) <= SESSION_RECONNECT_GRACE_MS {
                session.ended_at = None;
                return;
            }
            *session = SessionRecap::new(now);
            self.clear_recap_outputs();
        }
    }

    fn finalize_session(&self) {
        let now = now_ms();
        let payload = {
            let mut session = self.session.lock().unwrap();
            if session.started_at.is_none() || session.ended_at.is_some() {
                return;
            }
            session.ended_at = Some(now);
            session.to_json(&self.username, false, now)
        };

        *self.last_recap.lock().unwrap() = Some(payload.clone());
        if !self.features.lock().unwrap().recap {
            return;
        }

        let dir = self.recaps_dir.clone();
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(bytes) = serde_json::to_vec_pretty(&payload) {
            let _ = std::fs::write(dir.join("last.json"), &bytes);
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
            let _ = std::fs::write(dir.join(format!("recap-{stamp}.json")), &bytes);
        }
        prune_recaps(&dir);
    }

    fn recap_chat(&self) {
        self.session.lock().unwrap().record_chat();
    }

    fn recap_join(&self) {
        self.session.lock().unwrap().record_join();
    }

    fn recap_viewers(&self, viewers: i64) {
        self.session.lock().unwrap().record_viewers(viewers);
    }

    fn recap_follow(&self, now: i64) {
        self.session.lock().unwrap().record_follow(now);
    }

    fn recap_share(&self, now: i64) {
        self.session.lock().unwrap().record_share(now);
    }

    fn recap_like(&self, now: i64, total: i64) {
        self.session.lock().unwrap().record_like(now, total);
    }

    fn recap_gift(
        &self,
        now: i64,
        user_id: &str,
        name: &str,
        gift_name: &str,
        repeat: i64,
        coins: i64,
    ) {
        self.session
            .lock()
            .unwrap()
            .record_gift(now, user_id, name, gift_name, repeat, coins);
    }

    fn recap_payload(&self, live: bool, now: i64) -> Value {
        let session = self.session.lock().unwrap();
        if session.started_at.is_some() {
            session.to_json(&self.username, live, now)
        } else {
            json!({ "available": false, "live": live, "username": self.username })
        }
    }

    fn note_history(&self, key: String, nickname: String, first_join: bool) -> (bool, u64) {
        let mut history = self.history.lock().unwrap();
        let previous = history.get(&key).cloned();
        let returning = previous.is_some();
        let mut visits = previous.as_ref().map(|item| item.visits).unwrap_or(0);

        if first_join {
            visits += 1;
            let now = now_ms();
            history.insert(
                key,
                ViewerRecord {
                    visits,
                    first_seen: previous.as_ref().map(|item| item.first_seen).unwrap_or(now),
                    last_seen: now,
                    nickname,
                },
            );
            self.history_dirty.store(true, Ordering::Relaxed);
        }

        (returning, visits)
    }

    fn replace_rules(&self, set: RuleSet) -> std::io::Result<()> {
        save_rule_set(&self.rules_path, &set)?;
        *self.rules.lock().unwrap() = set.rules;
        Ok(())
    }

    fn replace_layout(&self, value: Value) -> std::io::Result<()> {
        if let Some(parent) = self.layout_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(&value)?;
        std::fs::write(&self.layout_path, text)?;
        *self.layout.lock().unwrap() = value;
        Ok(())
    }

    fn replace_audio(&self, settings: AudioSettings) -> std::io::Result<()> {
        if let Some(parent) = self.audio_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(&settings)?;
        std::fs::write(&self.audio_path, text)?;
        *self.audio.lock().unwrap() = settings;
        Ok(())
    }

    fn replace_features(&self, flags: FeatureFlags) -> std::io::Result<()> {
        if let Some(parent) = self.features_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(&flags)?;
        std::fs::write(&self.features_path, text)?;
        let recap_enabled = flags.recap;
        *self.features.lock().unwrap() = flags;
        if !recap_enabled
            && let Some(session) = self.share.lock().unwrap().take()
        {
            session.handle.abort();
        }
        Ok(())
    }

    fn replace_flows(&self, set: FlowSet) -> std::io::Result<()> {
        save_flow_set(&self.flows_path, &set)?;
        *self.flows.lock().unwrap() = set;
        Ok(())
    }

    fn replace_moments(&self, set: MomentSet) -> std::io::Result<()> {
        save_moment_set(&self.moments_path, &set)?;
        *self.moments.lock().unwrap() = set;
        Ok(())
    }

    fn run_rules(self: &Arc<Self>, event: &Value) {
        let event_type = event.get("type").and_then(Value::as_str).unwrap_or("");
        if event_type.is_empty() {
            return;
        }

        if event_type == "follow"
            && let Some(unique_id) = event
                .get("user")
                .and_then(|user| user.get("uniqueId"))
                .and_then(Value::as_str)
            && !unique_id.is_empty()
        {
            let mut followers = self.followers.lock().unwrap();
            if followers.len() > 25_000 {
                followers.clear();
            }
            followers.insert(unique_id.to_string());
        }

        let mut rules: Vec<Rule> = self
            .rules
            .lock()
            .unwrap()
            .iter()
            .filter(|rule| rule.enabled)
            .cloned()
            .collect();
        rules.sort_by_key(|rule| std::cmp::Reverse(priority_rank(&rule.playback.priority)));

        for rule in rules {
            if rule.event != event_type {
                continue;
            }
            if !self.trigger_matches(&rule, event) {
                continue;
            }
            if !self.filters_match(&rule, event) {
                continue;
            }
            self.fire_rule(&rule, event);
        }
    }

    fn trigger_matches(&self, rule: &Rule, event: &Value) -> bool {
        match rule.event.as_str() {
            "gift" => {
                let wanted_gift = rule
                    .trigger
                    .get("gift")
                    .and_then(Value::as_str)
                    .unwrap_or("Any gift");
                let wanted_id = rule
                    .trigger
                    .get("giftId")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                let gift_name = event.get("giftName").and_then(Value::as_str).unwrap_or("");
                let event_id = event.get("giftId").and_then(Value::as_i64).unwrap_or(0);
                if wanted_gift != "Any gift" || wanted_id != 0 {
                    let id_match = wanted_id != 0 && event_id == wanted_id;
                    let name_match =
                        wanted_gift != "Any gift" && wanted_gift.eq_ignore_ascii_case(gift_name);
                    if !id_match && !name_match {
                        return false;
                    }
                }

                let wanted_value = rule
                    .trigger
                    .get("value")
                    .and_then(Value::as_str)
                    .unwrap_or("Any value");
                if wanted_value != "Any value" {
                    let minimum = parse_coins(wanted_value);
                    let total = event
                        .get("totalDiamonds")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    if total < minimum {
                        return false;
                    }
                }
                true
            }
            "follow" => {
                let cooldown = rule
                    .trigger
                    .get("cooldown")
                    .and_then(Value::as_str)
                    .unwrap_or("No cooldown");
                if cooldown.contains("Once per viewer") {
                    let viewer = event_user_id(event);
                    return self.cooldown_allowed(rule, &format!("follow:{viewer}"), 1800);
                }
                true
            }
            "like" => {
                let step = rule
                    .trigger
                    .get("goal")
                    .and_then(Value::as_i64)
                    .unwrap_or(50000)
                    .max(1);
                let total = event
                    .get("totalLikeCount")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                if total <= 0 {
                    return false;
                }
                let milestone = total / step;
                let mut milestones = self.like_milestones.lock().unwrap();
                let last = milestones.entry(rule.id.clone()).or_insert(milestone);
                if milestone > *last {
                    *last = milestone;
                    return true;
                }
                false
            }
            "chat" => {
                let contains = rule
                    .trigger
                    .get("contains")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                if !contains.is_empty() {
                    let comment = event
                        .get("comment")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_lowercase();
                    if !comment.contains(&contains) {
                        return false;
                    }
                }
                let from = rule
                    .trigger
                    .get("from")
                    .and_then(Value::as_str)
                    .unwrap_or("Everyone");
                self.sender_allowed(from, event)
            }
            "share" => true,
            _ => false,
        }
    }

    fn filters_match(&self, rule: &Rule, event: &Value) -> bool {
        for filter in &rule.filters {
            let kind = filter.get("type").and_then(Value::as_str).unwrap_or("");
            match kind {
                "from" => {
                    let value = filter
                        .get("value")
                        .and_then(Value::as_str)
                        .unwrap_or("Everyone");
                    if !self.sender_allowed(value, event) {
                        return false;
                    }
                }
                "coins" => {
                    if event.get("type").and_then(Value::as_str) != Some("gift") {
                        return false;
                    }
                    let op = filter
                        .get("op")
                        .and_then(Value::as_str)
                        .unwrap_or("at least");
                    let wanted = filter.get("value").and_then(Value::as_i64).unwrap_or(0);
                    let total = event
                        .get("totalDiamonds")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    let passed = match op {
                        "exactly" => total == wanted,
                        "less than" => total < wanted,
                        _ => total >= wanted,
                    };
                    if !passed {
                        return false;
                    }
                }
                _ => {}
            }
        }

        for filter in &rule.filters {
            if filter.get("type").and_then(Value::as_str) != Some("cooldown") {
                continue;
            }
            let value = filter
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or("No cooldown");
            let passed = match value {
                "Once per viewer per minute" => {
                    let viewer = event_user_id(event);
                    self.cooldown_allowed(rule, &format!("viewer:{viewer}"), 60)
                }
                "Once per minute for everyone" => self.cooldown_allowed(rule, "global", 60),
                _ => true,
            };
            if !passed {
                return false;
            }
        }

        true
    }

    fn sender_allowed(&self, value: &str, event: &Value) -> bool {
        match value {
            "Followers" => {
                let unique_id = event
                    .get("user")
                    .and_then(|user| user.get("uniqueId"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                !unique_id.is_empty() && self.followers.lock().unwrap().contains(unique_id)
            }
            // Subscriber and VIP status is not exposed by the read-only events yet.
            _ => true,
        }
    }

    fn cooldown_allowed(&self, rule: &Rule, suffix: &str, seconds: u64) -> bool {
        let key = format!("{}:{}", rule.id, suffix);
        let now = Instant::now();
        let mut cooldowns = self.cooldowns.lock().unwrap();
        if let Some(last) = cooldowns.get(&key)
            && now.duration_since(*last) < Duration::from_secs(seconds)
        {
            return false;
        }
        if cooldowns.len() > 5000 {
            cooldowns.clear();
        }
        cooldowns.insert(key, now);
        true
    }

    fn fire_rule(self: &Arc<Self>, rule: &Rule, event: &Value) {
        self.fire_actions(
            &rule.id,
            &rule.name,
            &rule.actions,
            &rule.playback,
            event,
            "rule",
        );
    }

    fn fire_cue(self: &Arc<Self>, cue: &Cue, event: &Value) {
        self.fire_actions(
            &cue.id,
            &cue.name,
            &cue.actions,
            &cue.playback,
            event,
            "flow",
        );
    }

    fn fire_actions(
        self: &Arc<Self>,
        id: &str,
        name: &str,
        source_actions: &[RuleAction],
        playback: &Playback,
        event: &Value,
        source: &str,
    ) {
        let features = self.features.lock().unwrap().clone();
        let actions: Vec<Value> = source_actions
            .iter()
            .filter(|action| action.enabled && feature_allows(&features, &action.kind))
            .map(|action| json!({ "type": action.kind, "config": action.config }))
            .collect();
        if actions.is_empty() {
            return;
        }

        let run_id = self.next_run.fetch_add(1, Ordering::Relaxed) + 1;
        self.broadcast_all(&json!({
            "type": "rule-run",
            "run": {
                "id": run_id,
                "ruleId": id,
                "ruleName": name,
                "source": source,
                "priority": priority_rank(&playback.priority),
                "queue": playback.queue,
                "actions": actions,
                "context": event
            }
        }));

        if features.tts {
            for action in source_actions
                .iter()
                .filter(|action| action.enabled && action.kind == "tts")
            {
                self.spawn_tts(action.config.clone(), event.clone());
            }
        }
    }

    fn broadcast_flow_state(&self, force: bool) {
        let now = now_ms();
        let last = self.flow_last_broadcast.load(Ordering::Relaxed);
        if force || now - last >= 15_000 {
            self.flow_last_broadcast.store(now, Ordering::Relaxed);
            self.broadcast_all(&self.flow_state_json());
        }
    }

    fn tick_flows(self: &Arc<Self>) {
        let (live, started_at, viewers) = {
            let status = self.status.lock().unwrap();
            (
                status.state == "live",
                status.started_at.unwrap_or(0),
                status.viewers,
            )
        };
        if !self.features.lock().unwrap().flow {
            self.broadcast_flow_state(false);
            return;
        }

        let now = now_ms();
        let mut due: Vec<Cue> = Vec::new();
        {
            let set = self.flows.lock().unwrap();
            let active = match set.flows.iter().find(|flow| flow.id == set.active_flow_id) {
                Some(flow) if flow.enabled => flow,
                _ => {
                    drop(set);
                    self.broadcast_flow_state(false);
                    return;
                }
            };

            let mut rt = self.flow_runtime.lock().unwrap();
            if live {
                let anchor = if started_at > 0 {
                    started_at
                } else if rt.stream_key > 0 {
                    rt.stream_key
                } else {
                    now
                };
                if rt.stream_key != anchor {
                    rt.stream_key = anchor;
                    rt.stream_started_at = anchor;
                    rt.cues.clear();
                }
                rt.was_live = true;
                rt.offline_at = 0;
            } else if rt.was_live {
                rt.was_live = false;
                rt.offline_at = now;
            }

            let anchor = if rt.stream_started_at > 0 {
                rt.stream_started_at
            } else {
                started_at
            };
            let offline_at = rt.offline_at;

            for cue in &active.cues {
                if !cue.enabled || cue.trigger.kind == "manual" {
                    continue;
                }
                let entry = rt.cues.entry(cue.id.clone()).or_default();
                if cue_due(cue, entry, now, live, anchor, offline_at) {
                    entry.runs += 1;
                    rt.last_cue = cue.name.clone();
                    rt.last_run_at = now;
                    due.push(cue.clone());
                }
            }
        }

        let fired = !due.is_empty();
        for cue in due {
            let minutes = if started_at > 0 {
                ((now - started_at) / 60_000).max(0)
            } else {
                0
            };
            let event = json!({
                "type": "cue",
                "cue": cue.name,
                "minutes": minutes,
                "viewers": viewers,
                "timestamp": now
            });
            self.fire_cue(&cue, &event);
        }
        self.broadcast_flow_state(fired);
    }

    fn run_cue_manual(self: &Arc<Self>, id: &str, test: bool) -> Result<(), String> {
        let status = self.status.lock().unwrap().clone();
        let set = self.flows.lock().unwrap().clone();
        let flow = set
            .flows
            .iter()
            .find(|flow| flow.id == set.active_flow_id)
            .ok_or_else(|| "No active flow".to_string())?;
        let cue = flow
            .cues
            .iter()
            .find(|cue| cue.id == id)
            .cloned()
            .ok_or_else(|| "Cue not found".to_string())?;

        let live = status.state == "live";
        if !test && cue.conditions.live_only && !live {
            return Err("This cue only runs while live".into());
        }

        let now = now_ms();
        let minutes = status
            .started_at
            .map(|started| ((now - started) / 60_000).max(0))
            .unwrap_or(0);
        let event = json!({
            "type": "cue",
            "cue": cue.name,
            "minutes": minutes,
            "viewers": status.viewers,
            "timestamp": now
        });
        self.fire_cue(&cue, &event);

        if !test {
            {
                let mut rt = self.flow_runtime.lock().unwrap();
                let entry = rt.cues.entry(cue.id.clone()).or_default();
                entry.runs += 1;
                rt.last_cue = cue.name.clone();
                rt.last_run_at = now;
            }
            self.broadcast_all(&self.flow_state_json());
        }
        Ok(())
    }

    fn flow_state_json(&self) -> Value {
        let status = self.status.lock().unwrap().clone();
        let features = self.features.lock().unwrap().clone();
        let set = self.flows.lock().unwrap().clone();
        let rt = self.flow_runtime.lock().unwrap();
        let now = now_ms();
        let live = status.state == "live";
        let anchor = if rt.stream_started_at > 0 {
            rt.stream_started_at
        } else {
            status.started_at.unwrap_or(0)
        };
        let minutes = if anchor > 0 {
            ((now - anchor) / 60_000).max(0)
        } else {
            0
        };
        let active = set.flows.iter().find(|flow| flow.id == set.active_flow_id);
        let next = active
            .filter(|flow| flow.enabled)
            .and_then(|flow| next_cue(flow, &rt, now, live, anchor, rt.offline_at))
            .map(|(id, name, at, label)| {
                json!({
                    "id": id,
                    "name": name,
                    "at": at,
                    "inSeconds": ((at - now) / 1000).max(0),
                    "trigger": label
                })
            })
            .unwrap_or(Value::Null);

        json!({
            "type": "flow-state",
            "activeFlowId": set.active_flow_id,
            "activeFlowName": active.map(|flow| flow.name.clone()).unwrap_or_default(),
            "active": active.map(|flow| flow.enabled).unwrap_or(false) && features.flow,
            "live": live,
            "minutes": minutes,
            "streamStartedAt": anchor,
            "next": next,
            "last": if rt.last_cue.is_empty() {
                Value::Null
            } else {
                json!({ "name": rt.last_cue, "at": rt.last_run_at })
            },
            "now": now
        })
    }

    fn ensure_moment_stream(&self) {
        let started = {
            let status = self.status.lock().unwrap();
            status.started_at.unwrap_or(0)
        };
        if started <= 0 {
            return;
        }
        let mut rt = self.moment_runtime.lock().unwrap();
        if rt.stream_key != started {
            rt.stream_key = started;
            rt.follows = 0;
            rt.shares = 0;
            rt.likes_baseline = 0;
            rt.likes = 0;
            rt.combos.clear();
            rt.fired.clear();
            rt.last_moment.clear();
            rt.last_at = 0;
        }
    }

    fn moment_source_count(&self) -> usize {
        self.clients
            .lock()
            .unwrap()
            .values()
            .filter(|client| client.moment)
            .count()
    }

    fn moment_state_json(&self) -> Value {
        let live = self.status.lock().unwrap().state == "live";
        let moments_enabled = self.features.lock().unwrap().moments;
        let (enabled, volume, fit) = {
            let set = self.moments.lock().unwrap();
            (set.enabled, set.volume, set.fit.clone())
        };
        let (last, last_at, follows, shares, likes, combos) = {
            let rt = self.moment_runtime.lock().unwrap();
            (
                rt.last_moment.clone(),
                rt.last_at,
                rt.follows,
                rt.shares,
                rt.likes,
                rt.combos.len(),
            )
        };
        json!({
            "type": "moment-state",
            "enabled": enabled && moments_enabled,
            "volume": volume,
            "fit": fit,
            "sourceConnected": self.moment_source_count(),
            "live": live,
            "follows": follows,
            "shares": shares,
            "likes": likes,
            "combos": combos,
            "last": if last.is_empty() {
                Value::Null
            } else {
                json!({ "name": last, "at": last_at })
            }
        })
    }

    fn moment_dispatch(
        &self,
        pack: &MomentPack,
        level: &MomentLevel,
        playback: &MomentPlayback,
        context: Value,
        test: bool,
    ) {
        let clip = &level.clip;
        let queue = if level.queue.is_empty() {
            playback.queue.clone()
        } else {
            level.queue.clone()
        };
        let effective_volume =
            ((playback.volume as u32 * level.volume as u32) / 100).min(100) as u8;
        let moment = json!({
            "id": format!("{}:{}", pack.id, level.id),
            "packId": pack.id,
            "packName": pack.name,
            "kind": if clip.kind.is_empty() { "builtin" } else { clip.kind.as_str() },
            "builtin": clip.id,
            "url": if clip.kind == "file" && !clip.file.is_empty() {
                format!("/media/moments/{}", clip.file)
            } else {
                String::new()
            },
            "fit": playback.fit,
            "volume": effective_volume,
            "maxSeconds": playback.max_seconds,
            "queue": queue,
            "context": context,
            "test": test
        });
        self.broadcast_all(&json!({ "type": "moment", "moment": moment }));
        if !test {
            let label = moment_label(pack, level);
            let mut rt = self.moment_runtime.lock().unwrap();
            rt.last_moment = if label == pack.name {
                pack.name.clone()
            } else {
                format!("{} · {}", pack.name, label)
            };
            rt.last_at = now_ms();
        }
        self.broadcast_all(&self.moment_state_json());
    }

    fn check_counter_moment(&self, kind: &str, value: i64) {
        if value <= 0 {
            return;
        }
        if !self.features.lock().unwrap().moments {
            return;
        }
        self.ensure_moment_stream();
        let mut chosen: Option<(MomentPack, MomentLevel, MomentPlayback)> = None;
        {
            let set = self.moments.lock().unwrap();
            if !set.enabled {
                return;
            }
            let mut rt = self.moment_runtime.lock().unwrap();
            for pack in &set.packs {
                if !pack.enabled || pack.trigger.kind != kind {
                    continue;
                }
                let mut best: Option<&MomentLevel> = None;
                for level in &pack.levels {
                    if !level.enabled || level.threshold <= 0 || value < level.threshold {
                        continue;
                    }
                    let key = format!("{}:{}", pack.id, level.id);
                    if rt.fired.contains(&key) {
                        continue;
                    }
                    if best
                        .map(|current| level.threshold > current.threshold)
                        .unwrap_or(true)
                    {
                        best = Some(level);
                    }
                }
                if let Some(level) = best {
                    for candidate in &pack.levels {
                        if candidate.enabled && candidate.threshold <= level.threshold {
                            rt.fired.insert(format!("{}:{}", pack.id, candidate.id));
                        }
                    }
                    chosen = Some((pack.clone(), level.clone(), MomentPlayback::from_set(&set)));
                    break;
                }
            }
        }
        if let Some((pack, level, playback)) = chosen {
            let context = json!({
                "type": "moment",
                "trigger": kind,
                "value": value,
                "threshold": level.threshold,
                "label": moment_label(&pack, &level)
            });
            self.moment_dispatch(&pack, &level, &playback, context, false);
        }
    }

    fn check_follow_moment(&self) {
        if !self.features.lock().unwrap().moments {
            return;
        }
        self.ensure_moment_stream();
        let value = {
            let mut rt = self.moment_runtime.lock().unwrap();
            rt.follows += 1;
            rt.follows
        };
        self.check_counter_moment("follows", value);
    }

    fn check_share_moment(&self) {
        if !self.features.lock().unwrap().moments {
            return;
        }
        self.ensure_moment_stream();
        let value = {
            let mut rt = self.moment_runtime.lock().unwrap();
            rt.shares += 1;
            rt.shares
        };
        self.check_counter_moment("shares", value);
    }

    fn check_like_moment(&self, total: i64) {
        if total <= 0 || !self.features.lock().unwrap().moments {
            return;
        }
        self.ensure_moment_stream();
        let value = {
            let mut rt = self.moment_runtime.lock().unwrap();
            if rt.likes_baseline <= 0 {
                rt.likes_baseline = (total - 1).max(0);
            }
            rt.likes = (total - rt.likes_baseline).max(0);
            rt.likes
        };
        self.check_counter_moment("likes", value);
    }

    fn check_gift_moment(&self, event: &Value) {
        if !self.features.lock().unwrap().moments {
            return;
        }
        let user = event.get("user").cloned().unwrap_or_else(|| json!({}));
        let user_id = user
            .get("uniqueId")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .or_else(|| user.get("nickname").and_then(Value::as_str))
            .unwrap_or("viewer");
        let gift_id = event.get("giftId").and_then(Value::as_i64).unwrap_or(0);
        let gift_name = event
            .get("giftName")
            .and_then(Value::as_str)
            .unwrap_or("Gift");
        let repeat = event
            .get("repeatCount")
            .and_then(Value::as_i64)
            .unwrap_or(1)
            .max(1);
        let streaking = event
            .get("streaking")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let key = format!("{user_id}:{gift_id}");
        let now = now_ms();
        let gift_image = event.get("giftImage").and_then(Value::as_str).unwrap_or("");

        self.ensure_moment_stream();
        let mut chosen: Option<(MomentPack, MomentLevel, MomentPlayback)> = None;
        {
            let set = self.moments.lock().unwrap();
            if !set.enabled {
                return;
            }
            let mut rt = self.moment_runtime.lock().unwrap();
            if rt.combos.len() > 4096 {
                rt.combos.retain(|_, combo| now - combo.last_at < 120_000);
            }
            let entry = rt.combos.entry(key.clone()).or_default();
            if entry.last_at > 0 && now - entry.last_at > 8_000 {
                entry.repeat = 0;
                entry.fired.clear();
            }
            entry.last_at = now;
            entry.repeat = entry.repeat.max(repeat);

            let mut best: Option<(MomentPack, MomentLevel)> = None;
            for pack in &set.packs {
                if !pack.enabled || pack.trigger.kind != "giftCombo" {
                    continue;
                }
                let matches = if pack.trigger.gift_id > 0 {
                    pack.trigger.gift_id == gift_id
                } else {
                    !pack.trigger.gift_name.is_empty()
                        && pack.trigger.gift_name.eq_ignore_ascii_case(gift_name)
                };
                if !matches {
                    continue;
                }
                for level in &pack.levels {
                    if !level.enabled
                        || level.threshold <= 0
                        || entry.repeat < level.threshold
                        || entry.fired.contains(&level.threshold)
                    {
                        continue;
                    }
                    if best
                        .as_ref()
                        .map(|(_, current)| level.threshold > current.threshold)
                        .unwrap_or(true)
                    {
                        best = Some((pack.clone(), level.clone()));
                    }
                }
            }

            if let Some((pack, level)) = best {
                for candidate in &pack.levels {
                    if candidate.enabled && candidate.threshold <= level.threshold {
                        entry.fired.insert(candidate.threshold);
                    }
                }
                chosen = Some((pack, level, MomentPlayback::from_set(&set)));
            }
            if !streaking {
                rt.combos.remove(&key);
            }
        }

        if let Some((pack, level, playback)) = chosen {
            let context = json!({
                "type": "moment",
                "trigger": "giftCombo",
                "value": repeat,
                "threshold": level.threshold,
                "user": user.get("nickname").and_then(Value::as_str).unwrap_or(user_id),
                "giftName": gift_name,
                "giftImage": gift_image,
                "label": moment_label(&pack, &level)
            });
            self.moment_dispatch(&pack, &level, &playback, context, false);
        }
    }

    fn run_moment_manual(
        self: &Arc<Self>,
        pack_id: &str,
        level_id: &str,
        test: bool,
    ) -> Result<(), String> {
        if !self.features.lock().unwrap().moments {
            return Err("Moments are disabled in Features".into());
        }
        let set = self.moments.lock().unwrap();
        if !set.enabled && !test {
            return Err("Moments are paused".into());
        }
        let mut found: Option<(MomentPack, MomentLevel)> = None;
        for pack in &set.packs {
            if !pack_id.is_empty() && pack.id != pack_id {
                continue;
            }
            for level in &pack.levels {
                if level.id == level_id {
                    found = Some((pack.clone(), level.clone()));
                    break;
                }
            }
            if found.is_some() {
                break;
            }
        }
        let (pack, level) = found.ok_or_else(|| "Moment not found".to_string())?;
        if !test && !pack.enabled {
            return Err("This pack is turned off".into());
        }
        if !level.enabled {
            return Err("This level is turned off".into());
        }
        let playback = MomentPlayback::from_set(&set);
        drop(set);
        let context = json!({
            "type": "moment",
            "trigger": pack.trigger.kind,
            "threshold": level.threshold,
            "label": moment_label(&pack, &level),
            "manual": true
        });
        self.moment_dispatch(&pack, &level, &playback, context, test);
        Ok(())
    }

    fn spawn_tts(self: &Arc<Self>, config: Value, event: Value) {
        let state = self.clone();
        let epoch = audio::playback_epoch();
        tokio::task::spawn_blocking(move || {
            let _guard = state.tts_lock.lock().unwrap();
            if audio::playback_epoch() != epoch {
                return;
            }
            match state.run_tts(&config, &event) {
                Ok(()) => {
                    state.broadcast_all(&json!({ "type": "tts-status", "ok": true }));
                }
                Err(error) => {
                    eprintln!("[tts] {error}");
                    state.broadcast_all(&json!({
                        "type": "tts-status",
                        "ok": false,
                        "error": error
                    }));
                }
            }
        });
    }

    fn run_tts(&self, config: &Value, event: &Value) -> Result<(), String> {
        let template = config
            .get("template")
            .or_else(|| config.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let text = render_tts_template(template, event);
        if text.trim().is_empty() {
            return Ok(());
        }

        let settings = self.audio.lock().unwrap().clone();
        let requested_voice = config
            .get("voice")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        let voice = if requested_voice.is_empty()
            || requested_voice
                .to_ascii_lowercase()
                .starts_with("use event default")
            || requested_voice.eq_ignore_ascii_case("your voice")
        {
            settings.tts_voice.clone()
        } else {
            requested_voice.to_string()
        };
        let requested_device = config
            .get("fader")
            .and_then(Value::as_str)
            .unwrap_or("settings");
        let device = if requested_device == "settings" || requested_device.is_empty() {
            audio::resolve_device_name(&settings, &settings.tts_device)
        } else {
            audio::resolve_device_name(&settings, requested_device)
        };
        let path =
            std::env::temp_dir().join(format!("hype-tts-{}.wav", uuid::Uuid::new_v4().simple()));

        let epoch = audio::playback_epoch();
        let result = self
            .synthesize_voice(&text, &voice, settings.tts_rate, &path)
            .and_then(|_| audio::play_wav_on_device(&path, &device, settings.tts_volume, epoch));
        let _ = std::fs::remove_file(&path);
        result
    }

    fn synthesize_voice(
        &self,
        text: &str,
        voice: &str,
        rate: i32,
        path: &Path,
    ) -> Result<(), String> {
        let features = self.features.lock().unwrap().clone();
        if !features.tts {
            return Err("Text to speech is disabled in Features".into());
        }
        if features.local_voices {
            if let Some(id) = voice.trim().strip_prefix("piper:") {
                let requested = format!("piper:{id}");
                match piper::synthesize(
                    text,
                    &requested,
                    rate,
                    &self.piper_dir,
                    &self.voices_dir,
                    path,
                ) {
                    Ok(()) => return Ok(()),
                    Err(error) => {
                        eprintln!("[tts] {error}; falling back to Windows voices");
                    }
                }
            }
            if let Some(id) = voice.trim().strip_prefix("kokoro:") {
                match kokoro::synthesize(text, id, rate, &self.kokoro_dir, path) {
                    Ok(()) => return Ok(()),
                    Err(error) => {
                        eprintln!("[tts] {error}; falling back to Windows voices");
                    }
                }
            }
        }
        let sapi = voice.trim().strip_prefix("sapi:").unwrap_or(voice.trim());
        audio::synthesize_sapi_to_wav(text, sapi, rate, 100, path)
    }

    fn sample_event(&self, kind: &str) -> Value {
        let user =
            json!({ "uniqueId": "hype_test", "nickname": "TestViewer", "profilePictureUrl": "" });
        let timestamp = now_ms();
        match kind {
            "gift" => json!({
                "id": 0,
                "type": "gift",
                "timestamp": timestamp,
                "user": user,
                "giftId": 5655,
                "giftName": "Rose",
                "giftImage": "",
                "repeatCount": 1,
                "totalDiamonds": 99,
                "streaking": false
            }),
            "follow" => json!({
                "id": 0,
                "type": "follow",
                "timestamp": timestamp,
                "user": user,
                "visits": 1
            }),
            "like" => json!({
                "id": 0,
                "type": "like",
                "timestamp": timestamp,
                "user": user,
                "likeCount": 100,
                "totalLikeCount": 1000
            }),
            "chat" => json!({
                "id": 0,
                "type": "chat",
                "timestamp": timestamp,
                "user": user,
                "comment": "!hype test",
                "firstChat": false
            }),
            _ => json!({
                "id": 0,
                "type": "share",
                "timestamp": timestamp,
                "user": user
            }),
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn common_meta(common: Option<&CommonMessageData>) -> (i64, i64) {
    (
        common.map(|data| data.msg_id).unwrap_or(0),
        common.map(|data| data.create_time).unwrap_or(0),
    )
}

fn user_avatar(user: Option<&UserIdentity>) -> String {
    user.and_then(|item| item.avatar_thumb.as_ref())
        .and_then(|image| image.url_list.first())
        .cloned()
        .unwrap_or_default()
}

fn user_json_full(user: Option<&UserIdentity>) -> Value {
    let unique_id = user.map(|item| item.unique_id.clone()).unwrap_or_default();
    let nickname = user.map(|item| item.nickname.clone()).unwrap_or_default();
    json!({
        "uniqueId": unique_id,
        "nickname": nickname,
        "profilePictureUrl": user_avatar(user)
    })
}

fn user_json_min(user: Option<&UserIdentity>) -> Value {
    let unique_id = user.map(|item| item.unique_id.clone()).unwrap_or_default();
    let nickname = user.map(|item| item.nickname.clone()).unwrap_or_default();
    json!({
        "uniqueId": unique_id,
        "nickname": nickname,
        "profilePictureUrl": user_avatar(user)
    })
}

fn render_tts_template(template: &str, event: &Value) -> String {
    let user = event.get("user").cloned().unwrap_or_else(|| json!({}));
    let name = user
        .get("nickname")
        .and_then(Value::as_str)
        .filter(|name| !name.is_empty())
        .or_else(|| user.get("uniqueId").and_then(Value::as_str))
        .unwrap_or("Viewer");
    let gift = event
        .get("giftName")
        .and_then(Value::as_str)
        .unwrap_or("a gift");
    let count = event
        .get("repeatCount")
        .and_then(Value::as_i64)
        .or_else(|| event.get("totalLikeCount").and_then(Value::as_i64))
        .unwrap_or(1);
    let comment = event.get("comment").and_then(Value::as_str).unwrap_or("");
    let cue = event.get("cue").and_then(Value::as_str).unwrap_or("");
    let minutes = event.get("minutes").and_then(Value::as_i64).unwrap_or(0);
    let viewers = event.get("viewers").and_then(Value::as_i64).unwrap_or(0);

    template
        .replace("{user}", name)
        .replace("{name}", name)
        .replace("{gift}", gift)
        .replace("{count}", &count.to_string())
        .replace("{comment}", comment)
        .replace("{cue}", cue)
        .replace("{minutes}", &minutes.to_string())
        .replace("{viewers}", &viewers.to_string())
}

fn handle_chat(state: &Arc<AppState>, message: WebcastChatMessage) -> bool {
    let (msg_id, create_time) = common_meta(message.common.as_ref());
    if state.message_seen(msg_id) {
        return true;
    }

    let connected_at = state.connected_at.load(Ordering::Relaxed);
    if create_time > 0 && connected_at > 0 && create_time < connected_at - HISTORY_GRACE_MS {
        return true;
    }

    let unique_id = message
        .user
        .as_ref()
        .map(|user| user.unique_id.clone())
        .unwrap_or_default();
    if unique_id.is_empty() {
        return true;
    }

    let key = format!("{}:{}", state.username, unique_id);
    let first_chat = {
        let mut seen = state.seen_chats.lock().unwrap();
        if seen.len() > 50_000 {
            seen.clear();
        }
        seen.insert(key.clone())
    };
    let visits = state
        .history
        .lock()
        .unwrap()
        .get(&key)
        .map(|record| record.visits)
        .unwrap_or(1);
    let user_full = user_json_full(message.user.as_ref());
    let user_min = user_json_min(message.user.as_ref());

    let event = json!({
        "id": msg_id,
        "type": "chat",
        "timestamp": now_ms(),
        "user": user_min,
        "comment": message.comment,
        "firstChat": first_chat
    });
    state.emit_console(event);

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.chat += 1;
    }
    state.recap_chat();

    if first_chat {
        state.broadcast_all(&json!({
            "type": "welcome",
            "kind": "chat",
            "user": user_full,
            "visits": visits
        }));
    }

    true
}

fn handle_join(state: &Arc<AppState>, message: WebcastMemberMessage) -> bool {
    let (msg_id, _) = common_meta(message.common.as_ref());
    if state.message_seen(msg_id) {
        return true;
    }

    let unique_id = message
        .user
        .as_ref()
        .map(|user| user.unique_id.clone())
        .unwrap_or_default();
    if unique_id.is_empty() {
        return true;
    }

    let nickname = message
        .user
        .as_ref()
        .map(|user| user.nickname.clone())
        .unwrap_or_default();
    let key = format!("{}:{}", state.username, unique_id);
    let first_join = {
        let mut seen = state.seen_joins.lock().unwrap();
        if seen.len() > 50_000 {
            seen.clear();
        }
        seen.insert(key.clone())
    };
    let (returning, visits) = state.note_history(key, nickname, first_join);

    let user_full = user_json_full(message.user.as_ref());
    let user_min = user_json_min(message.user.as_ref());

    let event = json!({
        "id": msg_id,
        "type": "join",
        "timestamp": now_ms(),
        "user": user_min,
        "returning": returning,
        "visits": visits,
        "duplicate": !first_join
    });
    state.emit_console(event);

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.join += 1;
    }
    if first_join {
        state.recap_join();
    }

    if first_join {
        state.broadcast_all(&json!({
            "type": "welcome",
            "kind": "join",
            "user": user_full,
            "returning": returning,
            "visits": visits
        }));
    }

    true
}

fn handle_follow(state: &Arc<AppState>, message: WebcastSocialMessage) -> bool {
    let (msg_id, _) = common_meta(message.common.as_ref());
    if state.message_seen(msg_id) {
        return true;
    }

    let unique_id = message
        .user
        .as_ref()
        .map(|user| user.unique_id.clone())
        .unwrap_or_default();
    if unique_id.is_empty() {
        return true;
    }

    let key = format!("{}:{}", state.username, unique_id);
    let visits = state
        .history
        .lock()
        .unwrap()
        .get(&key)
        .map(|record| record.visits)
        .unwrap_or(1);
    let user_full = user_json_full(message.user.as_ref());
    let user_min = user_json_min(message.user.as_ref());

    let event = json!({
        "id": msg_id,
        "type": "follow",
        "timestamp": now_ms(),
        "user": user_min,
        "visits": visits
    });
    state.emit_console(event);

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.follow += 1;
    }
    state.recap_follow(now_ms());

    state.broadcast_all(&json!({
        "type": "welcome",
        "kind": "follow",
        "user": user_full,
        "visits": visits
    }));
    state.check_follow_moment();

    true
}

fn handle_share(state: &Arc<AppState>, message: WebcastSocialMessage) -> bool {
    let (msg_id, _) = common_meta(message.common.as_ref());
    if state.message_seen(msg_id) {
        return true;
    }

    let event = json!({
        "id": msg_id,
        "type": "share",
        "timestamp": now_ms(),
        "user": user_json_min(message.user.as_ref())
    });
    state.emit_console(event);

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.share += 1;
    }
    state.recap_share(now_ms());
    state.check_share_moment();

    true
}

fn handle_gift(state: &Arc<AppState>, message: WebcastGiftMessage) -> bool {
    let (msg_id, _) = common_meta(message.common.as_ref());
    if state.message_seen(msg_id) {
        return true;
    }

    let gift_name = message
        .gift_details
        .as_ref()
        .map(|gift| gift.gift_name.clone())
        .unwrap_or_else(|| "gift".to_string());
    let gift_image = message
        .gift_details
        .as_ref()
        .and_then(|gift| {
            gift.gift_image
                .as_ref()
                .or(gift.icon.as_ref())
                .or(gift.preview_image.as_ref())
        })
        .and_then(|image| image.url_list.first().cloned())
        .unwrap_or_default();
    let gift_id = message
        .gift_details
        .as_ref()
        .map(|gift| gift.id)
        .unwrap_or(message.gift_id as i64);
    let diamonds = message.diamond_total();
    let event = json!({
        "id": msg_id,
        "type": "gift",
        "timestamp": now_ms(),
        "user": user_json_min(message.user.as_ref()),
        "giftId": gift_id,
        "giftName": gift_name,
        "giftImage": gift_image,
        "repeatCount": message.repeat_count,
        "totalDiamonds": diamonds,
        "streaking": !message.is_streak_over()
    });
    state.emit_console(event.clone());
    state.check_gift_moment(&event);

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.gift += 1;
    }

    if !message.is_streak_over() {
        let user = message.user.as_ref();
        let user_id = user.map(|item| item.unique_id.clone()).unwrap_or_default();
        let name = user
            .map(|item| item.nickname.clone())
            .filter(|nickname| !nickname.trim().is_empty())
            .unwrap_or_else(|| user_id.clone());
        let repeat = message.repeat_count.max(1) as i64;
        state.recap_gift(now_ms(), &user_id, &name, &gift_name, repeat, diamonds);
    }

    true
}

fn handle_like(state: &Arc<AppState>, message: WebcastLikeMessage) -> bool {
    let (msg_id, _) = common_meta(message.common.as_ref());
    if state.message_seen(msg_id) {
        return true;
    }

    let unique_id = message
        .user
        .as_ref()
        .map(|user| user.unique_id.clone())
        .unwrap_or_else(|| "unknown".to_string());

    let now = Instant::now();
    let emit = {
        let mut last = state.last_like.lock().unwrap();
        let recent = last
            .get(&unique_id)
            .map(|at| now.duration_since(*at) < Duration::from_millis(1500))
            .unwrap_or(false);
        if recent {
            false
        } else {
            if last.len() > 4000 {
                last.clear();
            }
            last.insert(unique_id, now);
            true
        }
    };

    if emit {
        let event = json!({
            "id": msg_id,
            "type": "like",
            "timestamp": now_ms(),
            "user": user_json_min(message.user.as_ref()),
            "likeCount": message.like_count,
            "totalLikeCount": message.total_like_count
        });
        state.emit_console(event);
        state.check_like_moment(message.total_like_count);
    }

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.like += 1;
    }
    state.recap_like(now_ms(), message.total_like_count);

    true
}

fn handle_viewers(state: &Arc<AppState>, message: WebcastRoomUserSeqMessage) -> bool {
    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.viewers += 1;
    }

    let viewers = if message.viewer_count > 0 {
        message.viewer_count
    } else {
        message.total_user
    };
    state.recap_viewers(viewers);
    state.update_status(|status| {
        if status.state == "live" {
            status.viewers = viewers;
        }
    });

    let now = now_ms();
    let last = state.last_status_broadcast.load(Ordering::Relaxed);
    if now - last >= 1000 {
        state.last_status_broadcast.store(now, Ordering::Relaxed);
        state.broadcast_status();
    }

    true
}

fn process_event(state: &Arc<AppState>, event: TikTokLiveEvent) -> bool {
    match event {
        TikTokLiveEvent::Connected { room_id } => {
            let now = now_ms();
            state.connected_at.store(now, Ordering::Relaxed);
            state.begin_session(now);
            let room_id_for_fetch = room_id.clone();
            state.update_status(|status| {
                status.state = "live".into();
                status.room_id = Some(room_id);
                status.started_at = Some(now);
                status.message = "Live".into();
            });
            state.broadcast_status();

            let state = state.clone();
            tokio::spawn(async move {
                let params = FetchParams {
                    timeout: Duration::from_secs(10),
                    ..Default::default()
                };
                match fetch_room_info(&room_id_for_fetch, params).await {
                    Ok(info) => {
                        state.update_room_info(info.title, info.viewers);
                        state.broadcast_status();
                    }
                    Err(error) => eprintln!("[rust] room info: {error}"),
                }
            });
            true
        }
        TikTokLiveEvent::Reconnecting {
            attempt,
            max_retries,
            delay_secs,
        } => {
            state.update_status(|status| {
                status.state = "reconnecting".into();
                status.message = format!("Reconnecting {attempt}/{max_retries} in {delay_secs}s");
            });
            state.broadcast_status();
            true
        }
        TikTokLiveEvent::Disconnected => {
            state.finalize_session();
            state.update_status(|status| {
                status.state = "offline".into();
                status.message = "Disconnected".into();
            });
            state.broadcast_status();
            false
        }
        TikTokLiveEvent::LiveEnded(_) => {
            state.finalize_session();
            state.update_status(|status| {
                status.state = "offline".into();
                status.message = "Live ended".into();
            });
            state.broadcast_status();
            false
        }
        TikTokLiveEvent::Chat(message) => handle_chat(state, message),
        TikTokLiveEvent::Gift(message) => handle_gift(state, message),
        TikTokLiveEvent::Like(message) => handle_like(state, message),
        TikTokLiveEvent::Join(message) => handle_join(state, message),
        TikTokLiveEvent::Follow(message) => handle_follow(state, message),
        TikTokLiveEvent::Share(message) => handle_share(state, message),
        TikTokLiveEvent::RoomUserSeq(message) => handle_viewers(state, message),
        _ => true,
    }
}

async fn run_engine(state: Arc<AppState>) {
    let username = state.username.clone();

    loop {
        state.update_status(|status| {
            status.state = "connecting".into();
            status.message = "Connecting to TikTok LIVE".into();
        });
        state.broadcast_status();
        println!("[rust] connecting @{username}");

        match TikTokLive::builder(&username).connect().await {
            Ok(mut stream) => {
                state.connected_at.store(now_ms(), Ordering::Relaxed);
                loop {
                    match stream.next_event().await {
                        Ok(event) => {
                            if !process_event(&state, event) {
                                break;
                            }
                        }
                        Err(error) => {
                            eprintln!("[rust] stream error: {error}");
                            state.update_status(|status| {
                                status.state = "error".into();
                                status.message = format!("{error}");
                            });
                            state.broadcast_status();
                            break;
                        }
                    }
                }
            }
            Err(error) => {
                eprintln!("[rust] connect error: {error}");
                state.update_status(|status| {
                    status.state = "error".into();
                    status.message = format!("{error}");
                });
                state.broadcast_status();
            }
        }

        state.finalize_session();
        state.update_status(|status| {
            status.state = "offline".into();
            status.message = "Stream ended".into();
        });
        state.broadcast_status();
        tokio::time::sleep(Duration::from_secs(15)).await;
    }
}

async fn history_loop(state: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        if !state.history_dirty.swap(false, Ordering::Relaxed) {
            continue;
        }

        let bytes = {
            let mut history = state.history.lock().unwrap();
            if history.len() > HISTORY_LIMIT {
                let mut entries: Vec<(String, i64)> = history
                    .iter()
                    .map(|(key, record)| (key.clone(), record.last_seen))
                    .collect();
                entries.sort_by_key(|(_, last_seen)| *last_seen);
                let remove_count = history.len() - HISTORY_LIMIT;
                for (key, _) in entries.into_iter().take(remove_count) {
                    history.remove(&key);
                }
            }
            serde_json::to_vec(&*history)
        };

        match bytes {
            Ok(bytes) => {
                if let Err(error) = tokio::fs::write(&state.history_path, bytes).await {
                    eprintln!("[rust] history save: {error}");
                    state.history_dirty.store(true, Ordering::Relaxed);
                }
            }
            Err(error) => eprintln!("[rust] history encode: {error}"),
        }
    }
}

async fn stats_loop(state: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        state.broadcast_all(&state.stats_json());
    }
}

async fn flow_loop(state: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        state.tick_flows();
    }
}

async fn api_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let status = state.status.lock().unwrap().clone();
    let counts = state.counts.lock().unwrap().clone();
    let clients = state.clients.lock().unwrap().len();
    Json(json!({ "status": status, "counts": counts, "clients": clients }))
}

const RECAP_MAX_BYTES: usize = 24 * 1024 * 1024;

async fn api_recap(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let enabled = state.features.lock().unwrap().recap;
    let live = {
        let status = state.status.lock().unwrap();
        matches!(
            status.state.as_str(),
            "live" | "reconnecting" | "connecting"
        )
    };

    if !enabled {
        return Json(json!({
            "available": false,
            "enabled": false,
            "live": false,
            "username": state.username
        }));
    }

    let payload = state.recap_payload(live, now_ms());
    if payload
        .get("available")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        let mut payload = payload;
        payload["enabled"] = json!(true);
        return Json(payload);
    }

    if let Some(mut last) = state.last_recap.lock().unwrap().clone() {
        last["live"] = json!(false);
        last["enabled"] = json!(true);
        return Json(last);
    }

    let mut payload = payload;
    payload["enabled"] = json!(true);
    Json(payload)
}

async fn api_recap_export(State(state): State<Arc<AppState>>, body: Bytes) -> Response {
    if !state.features.lock().unwrap().recap {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Recap is turned off" })),
        )
            .into_response();
    }
    if !body.starts_with(b"\x89PNG\r\n\x1a\n") {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Expected a PNG image" })),
        )
            .into_response();
    }
    if body.len() > RECAP_MAX_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "error": "PNG is too large" })),
        )
            .into_response();
    }

    let dir = state.recaps_dir.clone();
    if let Err(error) = tokio::fs::create_dir_all(&dir).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("{error}") })),
        )
            .into_response();
    }

    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let file = format!("recap-{stamp}.png");
    let path = dir.join(&file);
    if let Err(error) = tokio::fs::write(&path, &body).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("{error}") })),
        )
            .into_response();
    }
    *state.last_export_png.lock().unwrap() = Some(path.clone());

    Json(json!({
        "ok": true,
        "file": file,
        "path": path.display().to_string()
    }))
    .into_response()
}

const RECAP_VIDEO_MAX_BYTES: usize = 48 * 1024 * 1024;
const RECAP_SHARE_TTL_MS: i64 = 10 * 60 * 1000;

fn lan_ip() -> Option<std::net::IpAddr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    Some(socket.local_addr().ok()?.ip())
}

fn stop_share(state: &Arc<AppState>) {
    if let Some(session) = state.share.lock().unwrap().take() {
        session.handle.abort();
    }
}

fn share_expired(expires_at: i64) -> bool {
    now_ms() > expires_at
}

fn video_extension(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "webm" => "webm",
        _ => "mp4",
    }
}

fn qr_svg(code: &qrcodegen::QrCode, border: i32) -> String {
    let size = code.size();
    let total = size + border * 2;
    let mut svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" shape-rendering="crispEdges"><rect width="{total}" height="{total}" fill="#ffffff"/>"##
    );
    for y in 0..size {
        for x in 0..size {
            if code.get_module(x, y) {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="1" height="1" fill="#070714"/>"##,
                    x + border,
                    y + border
                ));
            }
        }
    }
    svg.push_str("</svg>");
    svg
}

fn share_page_html(ctx: &ShareCtx) -> String {
    let base = format!("/r/{}", ctx.token);
    let video = match &ctx.video {
        Some(path) => {
            let ext = video_extension(path);
            format!(
                r#"<section class="video"><video src="{base}/reel.{ext}" poster="{base}/card.png" controls playsinline preload="metadata"></video><a class="btn ghost" href="{base}/reel.{ext}?download=1" download="hype-recap.{ext}">Save video</a><p class="hint">If your phone opens the video, use its share button and choose <b>Save Video</b>.</p></section>"#
            )
        }
        None => String::new(),
    };
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Hype recap</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; padding: 30px 18px 44px; background: #070714; color: #f8f5ff; font-family: "Segoe UI", system-ui, sans-serif; }}
  .wrap {{ max-width: 430px; margin: 0 auto; }}
  .eyebrow {{ font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: #67e8f9; font-weight: 700; }}
  h1 {{ margin: 10px 0 6px; font-size: 30px; line-height: 1.05; letter-spacing: -.03em; }}
  p {{ margin: 0; color: rgba(248,245,255,.56); font-size: 13px; line-height: 1.6; }}
  img {{ display: block; width: 100%; height: auto; margin: 22px 0 14px; border-radius: 20px; border: 1px solid rgba(255,255,255,.1); box-shadow: 0 30px 80px -40px #000; }}
  .btn {{ display: block; text-align: center; text-decoration: none; margin-top: 10px; padding: 14px 16px; border-radius: 12px; background: #5eead4; color: #06121a; font-size: 13px; font-weight: 700; letter-spacing: .04em; }}
  .btn.ghost {{ background: transparent; color: #f8f5ff; border: 1px solid rgba(255,255,255,.2); }}
  .hint {{ margin-top: 12px; font-size: 11.5px; color: rgba(248,245,255,.4); }}
  .video {{ margin-top: 24px; padding-top: 20px; border-top: 1px solid rgba(255,255,255,.1); }}
  video {{ display: block; width: 100%; aspect-ratio: 9 / 16; border-radius: 16px; background: #000; object-fit: cover; }}
  .foot {{ margin-top: 26px; font-size: 10px; letter-spacing: .14em; text-transform: uppercase; color: rgba(248,245,255,.3); }}
</style>
</head>
<body>
<div class="wrap">
  <div class="eyebrow">Hype · Stream recap</div>
  <h1>Your recap is ready.</h1>
  <p>Long-press the card and choose <b>Save to Photos</b>, or use the button below.</p>
  <img src="{base}/card.png" alt="Hype recap card">
  <a class="btn" href="{base}/card.png?download=1" download="hype-recap.png">Save image</a>
  {video}
  <p class="foot">Same Wi-Fi only · link expires in 10 minutes</p>
</div>
</body>
</html>"#
    )
}

async fn share_page(
    State(ctx): State<ShareCtx>,
    AxPath(token): AxPath<String>,
) -> Response {
    if token != ctx.token {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    if share_expired(ctx.expires_at) {
        return (StatusCode::GONE, "This recap link has expired").into_response();
    }
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        share_page_html(&ctx),
    )
        .into_response()
}

async fn share_file(
    State(ctx): State<ShareCtx>,
    AxPath((token, file)): AxPath<(String, String)>,
    uri: Uri,
) -> Response {
    if token != ctx.token {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    if share_expired(ctx.expires_at) {
        return (StatusCode::GONE, "This recap link has expired").into_response();
    }

    let (path, mime, name) = match file.as_str() {
        "card.png" => (ctx.png.clone(), "image/png", "hype-recap.png".to_string()),
        "reel.mp4" => match &ctx.video {
            Some(path) if video_extension(path) == "mp4" => {
                (path.clone(), "video/mp4", "hype-recap.mp4".to_string())
            }
            _ => return (StatusCode::NOT_FOUND, "Not found").into_response(),
        },
        "reel.webm" => match &ctx.video {
            Some(path) if video_extension(path) == "webm" => {
                (path.clone(), "video/webm", "hype-recap.webm".to_string())
            }
            _ => return (StatusCode::NOT_FOUND, "Not found").into_response(),
        },
        _ => return (StatusCode::NOT_FOUND, "Not found").into_response(),
    };

    let bytes = match tokio::fs::read(&path).await {
        Ok(bytes) => bytes,
        Err(_) => return (StatusCode::NOT_FOUND, "Not found").into_response(),
    };
    let download = uri
        .query()
        .map(|query| query.split('&').any(|part| part == "download=1"))
        .unwrap_or(false);
    let disposition = if download {
        format!("attachment; filename=\"{name}\"")
    } else {
        format!("inline; filename=\"{name}\"")
    };
    let disposition = HeaderValue::from_str(&disposition)
        .unwrap_or_else(|_| HeaderValue::from_static("inline"));
    (
        [
            (header::CONTENT_TYPE, HeaderValue::from_static(mime)),
            (header::CONTENT_DISPOSITION, disposition),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        bytes,
    )
        .into_response()
}

async fn api_recap_export_reel(State(state): State<Arc<AppState>>, body: Bytes) -> Response {
    if !state.features.lock().unwrap().recap {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Recap is turned off" })),
        )
            .into_response();
    }
    let is_mp4 = body.len() >= 8 && &body[4..8] == b"ftyp";
    let is_webm = body.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]);
    if !is_mp4 && !is_webm {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Expected an MP4 or WebM video" })),
        )
            .into_response();
    }
    if body.len() > RECAP_VIDEO_MAX_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "error": "Video is too large" })),
        )
            .into_response();
    }

    let dir = state.recaps_dir.clone();
    if let Err(error) = tokio::fs::create_dir_all(&dir).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("{error}") })),
        )
            .into_response();
    }
    let ext = if is_mp4 { "mp4" } else { "webm" };
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let file = format!("recap-{stamp}.{ext}");
    let path = dir.join(&file);
    if let Err(error) = tokio::fs::write(&path, &body).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("{error}") })),
        )
            .into_response();
    }
    *state.last_export_video.lock().unwrap() = Some(path.clone());

    Json(json!({
        "ok": true,
        "file": file,
        "path": path.display().to_string(),
        "mime": if is_mp4 { "video/mp4" } else { "video/webm" }
    }))
    .into_response()
}

async fn api_recap_share(
    State(state): State<Arc<AppState>>,
    Json(request): Json<ShareRequest>,
) -> Response {
    if !state.features.lock().unwrap().recap {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Recap is turned off" })),
        )
            .into_response();
    }

    let png = match state.last_export_png.lock().unwrap().clone() {
        Some(path) if path.exists() => path,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Export the PNG card first" })),
            )
                .into_response();
        }
    };
    let video = if request.video {
        state
            .last_export_video
            .lock()
            .unwrap()
            .clone()
            .filter(|path| path.exists())
    } else {
        None
    };
    let has_video = video.is_some();

    stop_share(&state);

    let listener = match std::net::TcpListener::bind(("0.0.0.0", 0)) {
        Ok(listener) => listener,
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Could not open the share port: {error}") })),
            )
                .into_response();
        }
    };
    if let Err(error) = listener.set_nonblocking(true) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("{error}") })),
        )
            .into_response();
    }
    let port = match listener.local_addr() {
        Ok(address) => address.port(),
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("{error}") })),
            )
                .into_response();
        }
    };

    let ip = lan_ip()
        .filter(|ip| ip.is_ipv4())
        .unwrap_or(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    let token = uuid::Uuid::new_v4().simple().to_string();
    let url = format!("http://{ip}:{port}/r/{token}");
    let qr_svg = match qrcodegen::QrCode::encode_text(&url, qrcodegen::QrCodeEcc::Medium) {
        Ok(code) => qr_svg(&code, 4),
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Could not build the QR code: {error}") })),
            )
                .into_response();
        }
    };

    let expires_at = now_ms() + RECAP_SHARE_TTL_MS;
    let ctx = ShareCtx {
        token: token.clone(),
        expires_at,
        png,
        video,
    };
    let app = Router::new()
        .route("/r/{token}", get(share_page))
        .route("/r/{token}/{file}", get(share_file))
        .with_state(ctx);
    let listener = match tokio::net::TcpListener::from_std(listener) {
        Ok(listener) => listener,
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("{error}") })),
            )
                .into_response();
        }
    };
    let handle = tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, app).await {
            eprintln!("[share] {error}");
        }
    });
    let abort = handle.abort_handle();
    *state.share.lock().unwrap() = Some(ShareSession {
        token: token.clone(),
        handle: abort,
    });

    let state_for_expiry = state.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(RECAP_SHARE_TTL_MS as u64)).await;
        let mut share = state_for_expiry.share.lock().unwrap();
        if share
            .as_ref()
            .map(|session| session.token == token)
            .unwrap_or(false)
            && let Some(session) = share.take()
        {
            session.handle.abort();
        }
    });

    Json(json!({
        "ok": true,
        "url": url,
        "qrSvg": qr_svg,
        "expiresAt": expires_at,
        "hasVideo": has_video
    }))
    .into_response()
}

async fn api_recap_share_stop(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    stop_share(&state);
    Json(json!({ "ok": true }))
}

const SOUND_MAX_BYTES: usize = 32 * 1024 * 1024;
const MOMENT_MAX_BYTES: usize = 50 * 1024 * 1024;

fn moment_extension(filename: &str, content_type: &str) -> Option<(&'static str, &'static str)> {
    let ext = Path::new(filename)
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => Some(("mp4", "video")),
        "webm" => Some(("webm", "video")),
        "gif" => Some(("gif", "image")),
        "png" => Some(("png", "image")),
        "webp" => Some(("webp", "image")),
        _ => match content_type.to_ascii_lowercase().as_str() {
            "video/mp4" => Some(("mp4", "video")),
            "video/webm" => Some(("webm", "video")),
            "image/gif" => Some(("gif", "image")),
            "image/png" => Some(("png", "image")),
            "image/webp" => Some(("webp", "image")),
            _ => None,
        },
    }
}

fn load_sounds_index(sounds_dir: &Path) -> Vec<Value> {
    let text = match std::fs::read_to_string(sounds_dir.join("index.json")) {
        Ok(text) => text,
        Err(_) => return Vec::new(),
    };
    let list: Vec<Value> = serde_json::from_str(&text).unwrap_or_default();
    list.into_iter()
        .filter_map(|mut record| {
            let file = record.get("file").and_then(Value::as_str)?.to_string();
            if file.contains('/') || file.contains('\\') {
                return None;
            }
            if !sounds_dir.join(&file).exists() {
                return None;
            }
            record["url"] = json!(format!("/media/sounds/{file}"));
            Some(record)
        })
        .collect()
}

fn save_sounds_index(sounds_dir: &Path, sounds: &[Value]) -> std::io::Result<()> {
    let text = serde_json::to_string_pretty(sounds).unwrap_or_else(|_| "[]".into());
    std::fs::write(sounds_dir.join("index.json"), text)
}

fn audio_extension(filename: &str, content_type: &str) -> Option<&'static str> {
    let ext = Path::new(filename)
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp3" => Some("mp3"),
        "wav" => Some("wav"),
        "ogg" | "oga" => Some("ogg"),
        "m4a" => Some("m4a"),
        "aac" => Some("aac"),
        "flac" => Some("flac"),
        "webm" => Some("webm"),
        "opus" => Some("opus"),
        _ => match content_type
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "audio/mpeg" | "audio/mp3" => Some("mp3"),
            "audio/wav" | "audio/x-wav" | "audio/wave" => Some("wav"),
            "audio/ogg" => Some("ogg"),
            "audio/mp4" | "audio/x-m4a" | "audio/m4a" => Some("m4a"),
            "audio/aac" => Some("aac"),
            "audio/flac" | "audio/x-flac" => Some("flac"),
            "audio/webm" => Some("webm"),
            "audio/opus" => Some("opus"),
            _ => None,
        },
    }
}

async fn api_sounds(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let sounds = state.sounds.lock().unwrap().clone();
    Json(json!({ "ok": true, "sounds": sounds }))
}

async fn api_sounds_upload(
    State(state): State<Arc<AppState>>,
    mut multipart: Multipart,
) -> Response {
    let mut name = String::new();
    let mut filename = String::new();
    let mut content_type = String::new();
    let mut data: Option<Vec<u8>> = None;

    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or("").to_string();
                if field_name == "name" {
                    name = field.text().await.unwrap_or_default();
                } else if field_name == "file" {
                    filename = field.file_name().unwrap_or("").to_string();
                    content_type = field.content_type().unwrap_or("").to_string();
                    match field.bytes().await {
                        Ok(bytes) => data = Some(bytes.to_vec()),
                        Err(error) => {
                            return (
                                StatusCode::BAD_REQUEST,
                                Json(json!({ "ok": false, "error": error.to_string() })),
                            )
                                .into_response();
                        }
                    }
                }
            }
            Ok(None) => break,
            Err(error) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": error.to_string() })),
                )
                    .into_response();
            }
        }
    }

    let Some(bytes) = data else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "missing file field" })),
        )
            .into_response();
    };
    if bytes.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "the file is empty" })),
        )
            .into_response();
    }
    if bytes.len() > SOUND_MAX_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "ok": false, "error": "audio files must be 32 MB or smaller" })),
        )
            .into_response();
    }
    let Some(ext) = audio_extension(&filename, &content_type) else {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Json(json!({
                "ok": false,
                "error": "use an MP3, WAV, OGG, M4A, AAC, FLAC, WebM or OPUS file"
            })),
        )
            .into_response();
    };

    if name.trim().is_empty() {
        name = Path::new(&filename)
            .file_stem()
            .map(|stem| stem.to_string_lossy().to_string())
            .unwrap_or_else(|| "Uploaded sound".into());
    }
    let name = name.trim().to_string();
    let id = uuid::Uuid::new_v4().simple().to_string();
    let stored = format!("{id}.{ext}");
    if let Err(error) = tokio::fs::write(state.sounds_dir.join(&stored), &bytes).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response();
    }

    let record = json!({
        "id": id,
        "name": name,
        "file": stored,
        "url": format!("/media/sounds/{stored}"),
        "size": bytes.len(),
        "uploadedAt": now_ms()
    });
    let list = {
        let mut sounds = state.sounds.lock().unwrap();
        sounds.push(record.clone());
        sounds.clone()
    };
    if let Err(error) = save_sounds_index(&state.sounds_dir, &list) {
        eprintln!("[rust] could not save sounds index: {error}");
    }

    (
        StatusCode::CREATED,
        Json(json!({ "ok": true, "sound": record })),
    )
        .into_response()
}

async fn api_sounds_delete(
    State(state): State<Arc<AppState>>,
    AxPath(id): AxPath<String>,
) -> Response {
    let removed = {
        let mut sounds = state.sounds.lock().unwrap();
        sounds
            .iter()
            .position(|record| record.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .map(|index| sounds.remove(index))
    };
    let Some(record) = removed else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "sound not found" })),
        )
            .into_response();
    };

    if let Some(file) = record.get("file").and_then(Value::as_str)
        && !file.contains('/')
        && !file.contains('\\')
    {
        let _ = tokio::fs::remove_file(state.sounds_dir.join(file)).await;
    }
    let list = state.sounds.lock().unwrap().clone();
    if let Err(error) = save_sounds_index(&state.sounds_dir, &list) {
        eprintln!("[rust] could not save sounds index: {error}");
    }
    Json(json!({ "ok": true, "removed": record })).into_response()
}

async fn api_sound_file(
    State(state): State<Arc<AppState>>,
    AxPath(file): AxPath<String>,
) -> Response {
    let safe = Path::new(&file)
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name == file)
        .unwrap_or(false);
    if !safe || file.is_empty() {
        return (StatusCode::BAD_REQUEST, "Bad sound path").into_response();
    }

    match tokio::fs::read(state.sounds_dir.join(&file)).await {
        Ok(bytes) => {
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static(mime_for(Path::new(&file))),
            );
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
            (headers, bytes).into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}

async fn api_voices(State(state): State<Arc<AppState>>) -> Response {
    let sapi = tokio::task::spawn_blocking(audio::installed_voice_names)
        .await
        .unwrap_or_else(|error| Err(error.to_string()));
    let mut voices = Vec::new();
    if let Ok(names) = &sapi {
        for name in names {
            voices.push(json!({
                "id": format!("sapi:{name}"),
                "name": name,
                "engine": "sapi",
                "language": "Windows",
                "gender": "",
                "quality": "System",
                "sizeMb": 0,
                "license": "Windows",
                "installed": true
            }));
        }
    }
    for voice in piper::catalog(&state.voices_dir) {
        if let Ok(value) = serde_json::to_value(voice) {
            voices.push(value);
        }
    }
    for voice in kokoro::catalog(&state.kokoro_dir) {
        if let Ok(value) = serde_json::to_value(voice) {
            voices.push(value);
        }
    }

    Json(json!({
        "ok": true,
        "piperRuntime": piper::runtime_ready(&state.piper_dir),
        "kokoroRuntime": kokoro::ready(&state.kokoro_dir),
        "voices": voices,
        "sapiError": sapi.err()
    }))
    .into_response()
}

async fn api_voices_install(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    let id = body
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let is_piper = id.starts_with("piper:");
    let is_kokoro = id.starts_with("kokoro:");
    if !is_piper && !is_kokoro {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "Unknown voice engine" })),
        )
            .into_response();
    }
    if is_piper
        && !piper::catalog(&state.voices_dir)
            .iter()
            .any(|voice| voice.id == id)
    {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "Unknown voice" })),
        )
            .into_response();
    }
    if is_kokoro
        && !kokoro::catalog(&state.kokoro_dir)
            .iter()
            .any(|voice| voice.id == id)
    {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "Unknown voice" })),
        )
            .into_response();
    }

    let state_for_task = state.clone();
    let task_id = id.clone();
    tokio::task::spawn_blocking(move || {
        if is_piper {
            state_for_task.broadcast_all(&json!({
                "type": "voice-status",
                "id": task_id,
                "phase": "runtime",
                "message": "Preparing the Piper runtime"
            }));
            if let Err(error) = piper::install_runtime(&state_for_task.piper_dir) {
                state_for_task.broadcast_all(&json!({
                    "type": "voice-status",
                    "id": task_id,
                    "phase": "error",
                    "error": error
                }));
                return;
            }
            state_for_task.broadcast_all(&json!({
                "type": "voice-status",
                "id": task_id,
                "phase": "downloading",
                "message": "Downloading the voice"
            }));
            if let Err(error) = piper::install_voice(&task_id, &state_for_task.voices_dir) {
                state_for_task.broadcast_all(&json!({
                    "type": "voice-status",
                    "id": task_id,
                    "phase": "error",
                    "error": error
                }));
                return;
            }
        } else {
            state_for_task.broadcast_all(&json!({
                "type": "voice-status",
                "id": task_id,
                "phase": "runtime",
                "message": "Preparing the Kokoro runtime"
            }));
            if let Err(error) = kokoro::install(&state_for_task.kokoro_dir) {
                state_for_task.broadcast_all(&json!({
                    "type": "voice-status",
                    "id": task_id,
                    "phase": "error",
                    "error": error
                }));
                return;
            }
        }
        state_for_task.broadcast_all(&json!({
            "type": "voice-status",
            "id": task_id,
            "phase": "installed",
            "message": "Voice installed"
        }));
    });

    Json(json!({ "ok": true, "queued": true })).into_response()
}

async fn api_voices_remove(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    let id = body
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if id.starts_with("kokoro:") {
        return match kokoro::remove(&state.kokoro_dir) {
            Ok(()) => Json(json!({ "ok": true, "removed": id })).into_response(),
            Err(error) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": error })),
            )
                .into_response(),
        };
    }
    match piper::remove_voice(&id, &state.voices_dir) {
        Ok(()) => Json(json!({ "ok": true, "removed": id })).into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error })),
        )
            .into_response(),
    }
}

async fn api_features(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let features = state.features.lock().unwrap().clone();
    Json(json!({ "ok": true, "features": features }))
}

async fn api_features_put(
    State(state): State<Arc<AppState>>,
    Json(flags): Json<FeatureFlags>,
) -> Response {
    match state.replace_features(flags.clone()) {
        Ok(()) => {
            state.broadcast_all(&state.moment_state_json());
            state.broadcast_all(&state.flow_state_json());
            Json(json!({ "ok": true, "features": flags })).into_response()
        }
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

async fn api_flow(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let flow = state.flows.lock().unwrap().clone();
    Json(json!({ "ok": true, "flow": flow, "state": state.flow_state_json() }))
}

async fn api_flow_put(State(state): State<Arc<AppState>>, Json(set): Json<FlowSet>) -> Response {
    match state.replace_flows(set.clone()) {
        Ok(()) => {
            state.broadcast_all(&json!({ "type": "flow", "flow": set }));
            state.broadcast_all(&state.flow_state_json());
            Json(json!({ "ok": true, "flow": set })).into_response()
        }
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

async fn api_flow_state(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    Json(state.flow_state_json())
}

async fn api_flow_reset(State(state): State<Arc<AppState>>) -> Response {
    {
        let mut rt = state.flow_runtime.lock().unwrap();
        rt.cues.clear();
        rt.last_cue.clear();
        rt.last_run_at = 0;
    }
    state.broadcast_all(&state.flow_state_json());
    Json(json!({ "ok": true })).into_response()
}

async fn api_flow_run(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let id = body.get("id").and_then(Value::as_str).unwrap_or("");
    let test = body.get("test").and_then(Value::as_bool).unwrap_or(false);
    match state.run_cue_manual(id, test) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(error) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": error })),
        )
            .into_response(),
    }
}

async fn api_moments(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let moments = state.moments.lock().unwrap().clone();
    let assets = state.moment_assets.lock().unwrap().clone();
    Json(json!({
        "ok": true,
        "moments": moments,
        "assets": assets,
        "state": state.moment_state_json()
    }))
}

async fn api_moments_put(
    State(state): State<Arc<AppState>>,
    Json(set): Json<MomentSet>,
) -> Response {
    match state.replace_moments(set.clone()) {
        Ok(()) => {
            state.broadcast_all(&state.moment_state_json());
            Json(json!({ "ok": true, "moments": set })).into_response()
        }
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

async fn api_moments_state(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    Json(state.moment_state_json())
}

async fn api_moments_test(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let pack_id = body.get("packId").and_then(Value::as_str).unwrap_or("");
    let level_id = body.get("levelId").and_then(Value::as_str).unwrap_or("");
    match state.run_moment_manual(pack_id, level_id, true) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(error) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": error })),
        )
            .into_response(),
    }
}

async fn api_moments_trigger(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    let pack_id = body.get("packId").and_then(Value::as_str).unwrap_or("");
    let level_id = body.get("levelId").and_then(Value::as_str).unwrap_or("");
    match state.run_moment_manual(pack_id, level_id, false) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(error) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": error })),
        )
            .into_response(),
    }
}

async fn api_moments_reset(State(state): State<Arc<AppState>>) -> Response {
    {
        let mut rt = state.moment_runtime.lock().unwrap();
        rt.follows = 0;
        rt.shares = 0;
        rt.likes_baseline = 0;
        rt.likes = 0;
        rt.combos.clear();
        rt.fired.clear();
        rt.last_moment.clear();
        rt.last_at = 0;
    }
    state.broadcast_all(&state.moment_state_json());
    Json(json!({ "ok": true })).into_response()
}

async fn api_moments_upload(
    State(state): State<Arc<AppState>>,
    mut multipart: Multipart,
) -> Response {
    let mut name = String::new();
    let mut filename = String::new();
    let mut content_type = String::new();
    let mut duration = 0.0f64;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut data: Option<Vec<u8>> = None;

    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or("").to_string();
                match field_name.as_str() {
                    "file" => {
                        filename = field.file_name().unwrap_or("").to_string();
                        content_type = field.content_type().unwrap_or("").to_string();
                        match field.bytes().await {
                            Ok(bytes) => data = Some(bytes.to_vec()),
                            Err(error) => {
                                return (
                                    StatusCode::BAD_REQUEST,
                                    Json(json!({ "ok": false, "error": error.to_string() })),
                                )
                                    .into_response();
                            }
                        }
                    }
                    "name" => name = field.text().await.unwrap_or_default(),
                    "duration" => {
                        duration = field
                            .text()
                            .await
                            .ok()
                            .and_then(|value| value.parse::<f64>().ok())
                            .unwrap_or(0.0);
                    }
                    "width" => {
                        width = field
                            .text()
                            .await
                            .ok()
                            .and_then(|value| value.parse::<u32>().ok())
                            .unwrap_or(0);
                    }
                    "height" => {
                        height = field
                            .text()
                            .await
                            .ok()
                            .and_then(|value| value.parse::<u32>().ok())
                            .unwrap_or(0);
                    }
                    _ => {
                        let _ = field.bytes().await;
                    }
                }
            }
            Ok(None) => break,
            Err(error) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": error.to_string() })),
                )
                    .into_response();
            }
        }
    }

    let Some(bytes) = data else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "missing file field" })),
        )
            .into_response();
    };
    if bytes.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "the file is empty" })),
        )
            .into_response();
    }
    if bytes.len() > MOMENT_MAX_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "ok": false, "error": "moment clips must be 50 MB or smaller" })),
        )
            .into_response();
    }
    let Some((ext, kind)) = moment_extension(&filename, &content_type) else {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Json(json!({
                "ok": false,
                "error": "use an MP4, WebM, GIF, PNG or WebP file"
            })),
        )
            .into_response();
    };

    let id = uuid::Uuid::new_v4().simple().to_string();
    let file = format!("{id}.{ext}");
    if let Err(error) = tokio::fs::write(state.moments_dir.join(&file), &bytes).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response();
    }

    if name.trim().is_empty() {
        name = Path::new(&filename)
            .file_stem()
            .map(|stem| stem.to_string_lossy().to_string())
            .unwrap_or_else(|| "Moment clip".into());
    }
    let asset = MomentAsset {
        id: id.clone(),
        file,
        name: name.trim().to_string(),
        kind: kind.into(),
        size: bytes.len() as u64,
        duration: if duration.is_finite() {
            duration.max(0.0)
        } else {
            0.0
        },
        width,
        height,
        uploaded_at: now_ms(),
    };

    let assets = {
        let mut list = state.moment_assets.lock().unwrap();
        list.push(asset.clone());
        let saved = save_moment_assets(&state.moments_dir, &list);
        if saved.is_err() {
            list.pop();
        }
        (saved, list.clone())
    };
    if let Err(error) = assets.0 {
        let _ = tokio::fs::remove_file(state.moments_dir.join(&asset.file)).await;
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response();
    }
    let assets = assets.1;
    state.broadcast_all(&json!({ "type": "moment-assets", "assets": assets }));
    Json(json!({ "ok": true, "asset": asset })).into_response()
}

async fn api_moments_asset_delete(
    State(state): State<Arc<AppState>>,
    AxPath(id): AxPath<String>,
) -> Response {
    let set = state.moments.lock().unwrap().clone();
    let assets = state.moment_assets.lock().unwrap().clone();
    let Some(asset) = assets.iter().find(|asset| asset.id == id).cloned() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "clip not found" })),
        )
            .into_response();
    };
    let used = set.packs.iter().any(|pack| {
        pack.levels
            .iter()
            .any(|level| level.clip.kind == "file" && level.clip.file == asset.file)
    });
    if used {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "error": "this clip is used by a moment level" })),
        )
            .into_response();
    }
    let _ = tokio::fs::remove_file(state.moments_dir.join(&asset.file)).await;
    let remaining = {
        let mut list = state.moment_assets.lock().unwrap();
        list.retain(|item| item.id != id);
        let _ = save_moment_assets(&state.moments_dir, &list);
        list.clone()
    };
    state.broadcast_all(&json!({ "type": "moment-assets", "assets": remaining }));
    Json(json!({ "ok": true })).into_response()
}

async fn api_moment_file(
    State(state): State<Arc<AppState>>,
    AxPath(file): AxPath<String>,
) -> Response {
    let safe = Path::new(&file)
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name == file)
        .unwrap_or(false);
    if !safe || file.is_empty() || moment_extension(&file, "").is_none() {
        return (StatusCode::BAD_REQUEST, "Bad moment path").into_response();
    }
    match tokio::fs::read(state.moments_dir.join(&file)).await {
        Ok(bytes) => {
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static(mime_for(Path::new(&file))),
            );
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
            (headers, bytes).into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}

async fn api_audio(State(state): State<Arc<AppState>>) -> Response {
    let settings = state.audio.lock().unwrap().clone();
    let devices = tokio::task::spawn_blocking(audio::output_devices)
        .await
        .unwrap_or_else(|error| Err(error.to_string()));
    let voices = tokio::task::spawn_blocking(audio::installed_voice_names)
        .await
        .unwrap_or_else(|error| Err(error.to_string()));
    let goxlr_detected = devices
        .as_ref()
        .map(|devices| devices.iter().any(|device| device.is_goxlr))
        .unwrap_or(false);

    Json(json!({
        "ok": true,
        "settings": settings,
        "devices": devices.as_ref().cloned().unwrap_or_default(),
        "devicesError": devices.err(),
        "voices": voices.as_ref().cloned().unwrap_or_default(),
        "voicesError": voices.err(),
        "goxlrDetected": goxlr_detected
    }))
    .into_response()
}

async fn api_audio_put(
    State(state): State<Arc<AppState>>,
    Json(settings): Json<AudioSettings>,
) -> Response {
    match state.replace_audio(settings.clone()) {
        Ok(()) => Json(json!({ "ok": true, "settings": settings })).into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

async fn api_tts_stop(State(state): State<Arc<AppState>>) -> Response {
    stop_tts();
    state.broadcast_all(&json!({ "type": "tts-status", "ok": true, "stopped": true }));
    Json(json!({ "ok": true })).into_response()
}

async fn api_tts_test(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    if !state.features.lock().unwrap().tts {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "error": "Text to speech is disabled in Features" })),
        )
            .into_response();
    }
    let settings = state.audio.lock().unwrap().clone();
    let text = body
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or("Hype text to speech test")
        .trim()
        .to_string();
    if text.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "text is empty" })),
        )
            .into_response();
    }

    let voice = body
        .get("voice")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| settings.tts_voice.clone());
    let fader = body
        .get("fader")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| settings.tts_device.clone());
    let rate = body
        .get("rate")
        .and_then(Value::as_i64)
        .map(|value| value.clamp(-10, 10) as i32)
        .unwrap_or(settings.tts_rate);
    let volume = body
        .get("volume")
        .and_then(Value::as_u64)
        .map(|value| value.min(100) as u32)
        .unwrap_or(settings.tts_volume);
    let device = audio::resolve_device_name(&settings, &fader);

    let state_for_task = state.clone();
    let device_for_task = device.clone();
    let epoch = audio::playback_epoch();
    tokio::task::spawn_blocking(move || {
        let _guard = state_for_task.tts_lock.lock().unwrap();
        if audio::playback_epoch() != epoch {
            return;
        }
        let path = std::env::temp_dir().join(format!(
            "hype-tts-test-{}.wav",
            uuid::Uuid::new_v4().simple()
        ));
        let result = state_for_task
            .synthesize_voice(&text, &voice, rate, &path)
            .and_then(|_| audio::play_wav_on_device(&path, &device_for_task, volume, epoch));
        let _ = std::fs::remove_file(&path);
        if let Err(error) = &result {
            eprintln!("[tts] {error}");
        }
        state_for_task.broadcast_all(&json!({
            "type": "tts-status",
            "ok": result.is_ok(),
            "error": result.err(),
            "device": device_for_task
        }));
    });

    Json(json!({
        "ok": true,
        "queued": true,
        "device": device
    }))
    .into_response()
}

async fn api_rules(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let rules = state.rules.lock().unwrap().clone();
    Json(json!({ "version": 1, "rules": rules }))
}
async fn api_rules_put(State(state): State<Arc<AppState>>, Json(set): Json<RuleSet>) -> Response {
    match state.replace_rules(set) {
        Ok(()) => {
            let rules = state.rules.lock().unwrap().clone();
            Json(json!({ "ok": true, "version": 1, "rules": rules })).into_response()
        }
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

async fn api_rules_test(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let id = body.get("id").and_then(Value::as_str).unwrap_or("");
    let rule = state
        .rules
        .lock()
        .unwrap()
        .iter()
        .find(|rule| rule.id == id)
        .cloned();

    match rule {
        Some(rule) => {
            let event = state.sample_event(&rule.event);
            state.fire_rule(&rule, &event);
            (
                StatusCode::OK,
                Json(json!({ "ok": true, "ruleId": rule.id, "event": rule.event })),
            )
                .into_response()
        }
        None => (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "rule not found" })),
        )
            .into_response(),
    }
}

async fn api_rules_simulate(
    State(state): State<Arc<AppState>>,
    Json(event): Json<Value>,
) -> Response {
    state.emit_console(event.clone());
    match event.get("type").and_then(Value::as_str).unwrap_or("") {
        "gift" => state.check_gift_moment(&event),
        "follow" => state.check_follow_moment(),
        "share" => state.check_share_moment(),
        "like" => state.check_like_moment(
            event
                .get("totalLikeCount")
                .and_then(Value::as_i64)
                .unwrap_or(0),
        ),
        _ => {}
    }
    Json(json!({ "ok": true })).into_response()
}

async fn api_layout(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let layout = state.layout.lock().unwrap().clone();
    Json(layout)
}

async fn api_layout_put(State(state): State<Arc<AppState>>, Json(value): Json<Value>) -> Response {
    match state.replace_layout(value.clone()) {
        Ok(()) => {
            state.broadcast_all(&json!({ "type": "layout", "layout": value }));
            Json(value).into_response()
        }
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<Arc<AppState>>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: Arc<AppState>) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::channel::<String>(256);
    let id = state.next_client_id();

    {
        let mut clients = state.clients.lock().unwrap();
        clients.insert(
            id,
            ClientHandle {
                tx: tx.clone(),
                console: false,
                moment: false,
            },
        );
    }

    let _ = tx.try_send(state.status_json().to_string());
    let _ = tx.try_send(state.stats_json().to_string());

    let writer = tokio::spawn(async move {
        while let Some(text) = rx.recv().await {
            if sink.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(message)) = stream.next().await {
        let Message::Text(text) = message else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(text.as_str()) else {
            continue;
        };
        let kind = value
            .get("type")
            .and_then(|kind| kind.as_str())
            .unwrap_or("");
        if kind == "client" {
            let role = value
                .get("role")
                .and_then(|role| role.as_str())
                .unwrap_or("");
            if role == "moments" {
                if let Some(client) = state.clients.lock().unwrap().get_mut(&id) {
                    client.moment = true;
                }
                state.broadcast_all(&state.moment_state_json());
            }
            continue;
        }
        if kind != "console" {
            continue;
        }

        let enabled = value
            .get("enabled")
            .and_then(|enabled| enabled.as_bool())
            .unwrap_or(false);
        let snapshot = if enabled {
            Some(state.console_snapshot(CONSOLE_SNAPSHOT))
        } else {
            None
        };

        let mut clients = state.clients.lock().unwrap();
        if let Some(client) = clients.get_mut(&id) {
            client.console = enabled;
            if let Some(events) = snapshot {
                let _ = client
                    .tx
                    .try_send(json!({ "type": "snapshot", "events": events }).to_string());
            }
        }
    }

    state.clients.lock().unwrap().remove(&id);
    writer.abort();
    let moment_state = state.moment_state_json();
    state.broadcast_all(&moment_state);
}

async fn static_handler(State(state): State<Arc<AppState>>, uri: Uri) -> Response {
    let relative = {
        let path = uri.path().trim_start_matches('/');
        if path.is_empty() { "index.html" } else { path }
    };

    let root = match state.ui_root.canonicalize() {
        Ok(root) => root,
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "UI root missing").into_response(),
    };
    let full = match root.join(relative).canonicalize() {
        Ok(full) => full,
        Err(_) => return (StatusCode::NOT_FOUND, "Not found").into_response(),
    };
    if !full.starts_with(&root) {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }

    match tokio::fs::read(&full).await {
        Ok(bytes) => {
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static(mime_for(&full)),
            );
            headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            (headers, bytes).into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "webm" => "video/webm",
        "mp4" | "m4v" => "video/mp4",
        "opus" => "audio/ogg",
        _ => "application/octet-stream",
    }
}

/// Stops the current spoken line and any queued lines that have not started yet.
pub fn stop_tts() {
    audio::stop_playback();
}

static FLOW_TRIGGER: OnceLock<mpsc::UnboundedSender<String>> = OnceLock::new();
static MOMENT_TRIGGER: OnceLock<mpsc::UnboundedSender<(String, String)>> = OnceLock::new();

/// Runs a manual cue by id. Used by the tray menu.
pub fn trigger_flow_cue(id: &str) -> bool {
    FLOW_TRIGGER
        .get()
        .map(|sender| sender.send(id.to_string()).is_ok())
        .unwrap_or(false)
}

/// Runs a manual moment by pack and level id. Used by the tray menu.
pub fn trigger_moment(pack_id: &str, level_id: &str) -> bool {
    MOMENT_TRIGGER
        .get()
        .map(|sender| {
            sender
                .send((pack_id.to_string(), level_id.to_string()))
                .is_ok()
        })
        .unwrap_or(false)
}

pub fn bind(port: u16) -> std::io::Result<std::net::TcpListener> {
    std::net::TcpListener::bind(("127.0.0.1", port))
}

pub async fn run(config: Config, listener: std::net::TcpListener) -> anyhow::Result<()> {
    listener.set_nonblocking(true)?;
    let listener = tokio::net::TcpListener::from_std(listener)?;
    let address = listener.local_addr()?;
    let state = AppState::new(&config);

    let (flow_tx, mut flow_rx) = mpsc::unbounded_channel::<String>();
    let _ = FLOW_TRIGGER.set(flow_tx);
    {
        let state = state.clone();
        tokio::spawn(async move {
            while let Some(id) = flow_rx.recv().await {
                if let Err(error) = state.run_cue_manual(&id, false) {
                    eprintln!("[flow] {error}");
                }
            }
        });
    }

    let (moment_tx, mut moment_rx) = mpsc::unbounded_channel::<(String, String)>();
    let _ = MOMENT_TRIGGER.set(moment_tx);
    {
        let state = state.clone();
        tokio::spawn(async move {
            while let Some((pack_id, level_id)) = moment_rx.recv().await {
                if let Err(error) = state.run_moment_manual(&pack_id, &level_id, false) {
                    eprintln!("[moment] {error}");
                }
            }
        });
    }

    {
        let state = state.clone();
        tokio::spawn(async move { history_loop(state).await });
    }
    {
        let state = state.clone();
        tokio::spawn(async move { stats_loop(state).await });
    }
    {
        let state = state.clone();
        tokio::spawn(async move { flow_loop(state).await });
    }
    {
        let state = state.clone();
        tokio::spawn(async move { run_engine(state).await });
    }

    let app = Router::new()
        .route("/ws", get(ws_handler))
        .route("/api/status", get(api_status))
        .route("/api/recap", get(api_recap))
        .route("/api/recap/export", post(api_recap_export))
        .route("/api/recap/export/reel", post(api_recap_export_reel))
        .route("/api/recap/share", post(api_recap_share))
        .route("/api/recap/share/stop", post(api_recap_share_stop))
        .route("/api/rules", get(api_rules).put(api_rules_put))
        .route("/api/rules/test", post(api_rules_test))
        .route("/api/rules/simulate", post(api_rules_simulate))
        .route("/api/flow", get(api_flow).put(api_flow_put))
        .route("/api/flow/state", get(api_flow_state))
        .route("/api/flow/run", post(api_flow_run))
        .route("/api/flow/reset", post(api_flow_reset))
        .route("/api/moments", get(api_moments).put(api_moments_put))
        .route("/api/moments/state", get(api_moments_state))
        .route("/api/moments/test", post(api_moments_test))
        .route("/api/moments/trigger", post(api_moments_trigger))
        .route("/api/moments/reset", post(api_moments_reset))
        .route("/api/moments/assets", post(api_moments_upload))
        .route("/api/moments/assets/{id}", delete(api_moments_asset_delete))
        .route("/media/moments/{file}", get(api_moment_file))
        .route("/api/layout", get(api_layout).put(api_layout_put))
        .route("/api/sounds", get(api_sounds).post(api_sounds_upload))
        .route("/api/sounds/{id}", delete(api_sounds_delete))
        .route("/media/sounds/{file}", get(api_sound_file))
        .route("/api/audio", get(api_audio).put(api_audio_put))
        .route("/api/features", get(api_features).put(api_features_put))
        .route("/api/tts/test", post(api_tts_test))
        .route("/api/tts/stop", post(api_tts_stop))
        .route("/api/voices", get(api_voices))
        .route("/api/voices/install", post(api_voices_install))
        .route("/api/voices/remove", post(api_voices_remove))
        .layer(DefaultBodyLimit::max(
            SOUND_MAX_BYTES.max(MOMENT_MAX_BYTES) + 1024 * 1024,
        ))
        .fallback(static_handler)
        .with_state(state);

    println!("[rust] UI at http://{address}/");
    println!("[rust] watching @{}", config.username);
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod recap_tests {
    use super::*;

    #[test]
    fn formats_thousands() {
        assert_eq!(format_thousands(0), "0");
        assert_eq!(format_thousands(999), "999");
        assert_eq!(format_thousands(1_000), "1,000");
        assert_eq!(format_thousands(12_480), "12,480");
        assert_eq!(format_thousands(1_234_567), "1,234,567");
    }

    #[test]
    fn gift_session_ranks_gifters_and_gifts() {
        let mut session = SessionRecap::new(1_000);
        session.record_gift(11_000, "u1", "Kofi", "Rose", 100, 1_000);
        session.record_gift(12_000, "u2", "milo", "Galaxy", 1, 5_000);

        assert_eq!(session.coins, 6_000);
        assert_eq!(session.gifts, 101);

        let payload = session.to_json("kelbo", true, 21_000);
        let gifters = payload["session"]["topGifters"].as_array().unwrap();
        assert_eq!(gifters[0]["name"], "milo");
        assert_eq!(gifters[0]["coins"], 5_000);
        assert_eq!(gifters[1]["name"], "Kofi");

        let gifts = payload["session"]["topGifts"].as_array().unwrap();
        assert_eq!(gifts[0]["name"], "Galaxy");
        assert_eq!(gifts[1]["name"], "Rose");

        let moments = payload["session"]["moments"].as_array().unwrap();
        assert_eq!(moments.len(), 2);
        assert!(moments.iter().all(|moment| moment["kind"] == "gift"));
    }

    #[test]
    fn follow_and_like_milestones_are_captured_once() {
        let mut session = SessionRecap::new(0);
        for index in 0..50 {
            session.record_follow(index);
        }
        assert_eq!(session.followers, 50);

        session.record_like(60, 1_000);
        assert_eq!(session.likes, 1);
        session.record_like(61, 5_000);
        assert_eq!(session.likes, 4_001);
        session.record_like(62, 20_000);
        assert_eq!(session.likes, 19_001);

        let payload = session.to_json("kelbo", true, 70);
        let moments = payload["session"]["moments"].as_array().unwrap();
        assert!(
            moments
                .iter()
                .any(|moment| moment["title"] == "+50 followers")
        );
        assert!(
            moments
                .iter()
                .any(|moment| moment["title"] == "10,000 likes")
        );

        let follow_count = moments
            .iter()
            .filter(|moment| moment["title"] == "+50 followers")
            .count();
        assert_eq!(follow_count, 1);
    }

    #[test]
    fn ended_sessions_stop_recording() {
        let mut session = SessionRecap::new(0);
        session.ended_at = Some(10);
        session.record_gift(20, "u1", "Kofi", "Rose", 1, 100);
        session.record_follow(20);
        session.record_like(20, 1_000);
        assert_eq!(session.coins, 0);
        assert_eq!(session.followers, 0);
        assert_eq!(session.likes, 0);
    }
}

#[cfg(test)]
mod recap_state_tests {
    use super::*;

    fn test_config(dir: &Path) -> Config {
        Config {
            username: "kelbo.test".into(),
            ui_root: dir.join("ui"),
            history_path: dir.join("viewers.json"),
            rules_path: dir.join("rules.json"),
            flows_path: dir.join("flows.json"),
            moments_path: dir.join("moments.json"),
            moments_dir: dir.join("moments"),
            layout_path: dir.join("layout.json"),
            sounds_dir: dir.join("sounds"),
            audio_path: dir.join("audio.json"),
            voices_dir: dir.join("voices"),
            piper_dir: dir.join("piper"),
            kokoro_dir: dir.join("kokoro"),
            features_path: dir.join("features.json"),
            recaps_dir: dir.join("recaps"),
        }
    }

    #[test]
    fn app_state_persists_last_recap() {
        let dir = std::env::temp_dir().join(format!("hype-recap-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let config = test_config(&dir);
        let state = AppState::new(&config);

        state.begin_session(now_ms() - 60_000);
        state.recap_gift(now_ms(), "u1", "Kofi", "Rose", 2, 100);
        state.finalize_session();

        let text = std::fs::read_to_string(dir.join("recaps").join("last.json")).unwrap();
        let payload: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(payload["username"], "kelbo.test");
        assert_eq!(payload["session"]["coins"], 100);
        assert_eq!(payload["session"]["topGifters"][0]["name"], "Kofi");

        let files = std::fs::read_dir(dir.join("recaps"))
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| {
                entry
                    .file_name()
                    .to_str()
                    .map(|name| name.starts_with("recap-"))
                    .unwrap_or(false)
            })
            .count();
        assert_eq!(files, 1);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
