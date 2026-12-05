pub mod audio;
mod kokoro;
mod piper;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Multipart, Path as AxPath, State,
    },
    http::{header, HeaderMap, HeaderValue, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use piratetok_live_rs::{
    http::api::{fetch_room_info, FetchParams},
    structs::{
        proto::{
            messages::{
                WebcastChatMessage, WebcastGiftMessage, WebcastLikeMessage, WebcastMemberMessage,
                WebcastRoomUserSeqMessage, WebcastSocialMessage,
            },
            types::CommonMessageData,
            user::UserIdentity,
        },
        TikTokLiveEvent,
    },
    TikTokLive,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use audio::AudioSettings;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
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
    pub layout_path: PathBuf,
    pub sounds_dir: PathBuf,
    pub audio_path: PathBuf,
    pub voices_dir: PathBuf,
    pub piper_dir: PathBuf,
    pub kokoro_dir: PathBuf,
    pub features_path: PathBuf,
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
                    let next = if now < base {
                        base
                    } else if now <= base + grace {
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
                    if now < base {
                        base
                    } else if now <= base + cue.conditions.grace_seconds.max(1) as i64 * 1000 {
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
                let at = if status.clock_key == key {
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
                };
                at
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
            best = Some((
                cue.id.clone(),
                cue.name.clone(),
                at,
                cue_trigger_label(cue),
            ));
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
    vec![        Rule {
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
                rule_action("alert", json!({ "layout": "Gift burst", "duration": 4, "useGiftArt": true })),
                rule_action("sound", json!({ "name": "Card Fan 1", "trim": 3, "volume": 80 })),
                rule_action("tts", json!({ "voice": "Use event default (Ryan)", "template": "{user} sent {gift}!" })),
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
                rule_action("alert", json!({ "layout": "Gift burst", "duration": 4, "useGiftArt": true })),
                rule_action("sound", json!({ "name": "Card Fan 1", "trim": 3, "volume": 80 })),
                rule_action("tts", json!({ "voice": "Use event default (Ryan)", "template": "Thanks for the follow, {user}!" })),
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
                rule_action("alert", json!({ "layout": "Minimal toast", "duration": 4, "useGiftArt": true })),
                rule_action("sound", json!({ "name": "Card Fan 1", "trim": 2, "volume": 70 })),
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
                rule_action("alert", json!({ "layout": "Spotlight", "duration": 5, "useGiftArt": true })),
                rule_action("sound", json!({ "name": "Card Fan 1", "trim": 5, "volume": 90 })),
                rule_action("tts", json!({ "voice": "Use event default (Ryan)", "template": "Huge gift from {user}!" })),
            ],
            playback: Playback { queue: "Interrupt what is playing".into(), priority: "High".into() },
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
    tx: mpsc::UnboundedSender<String>,
    console: bool,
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

        Arc::new(Self {
            username: config.username.clone(),
            ui_root: config.ui_root.clone(),
            history_path: config.history_path.clone(),
            rules_path: config.rules_path.clone(),
            rules: Mutex::new(rules),
            flows_path: config.flows_path.clone(),
            flows: Mutex::new(flows),
            flow_runtime: Mutex::new(FlowRuntime::default()),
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
        clients.retain(|_, client| client.tx.send(text.clone()).is_ok());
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
            if client.console {
                client.tx.send(text.clone()).is_ok()
            } else {
                true
            }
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
        *self.features.lock().unwrap() = flags;
        Ok(())
    }

    fn replace_flows(&self, set: FlowSet) -> std::io::Result<()> {
        save_flow_set(&self.flows_path, &set)?;
        *self.flows.lock().unwrap() = set;
        Ok(())
    }

    fn run_rules(self: &Arc<Self>, event: &Value) {
        let event_type = event.get("type").and_then(Value::as_str).unwrap_or("");
        if event_type.is_empty() {
            return;
        }

        if event_type == "follow" {
            if let Some(unique_id) = event
                .get("user")
                .and_then(|user| user.get("uniqueId"))
                .and_then(Value::as_str)
            {
                if !unique_id.is_empty() {
                    self.followers
                        .lock()
                        .unwrap()
                        .insert(unique_id.to_string());
                }
            }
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
                let gift_name = event
                    .get("giftName")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let event_id = event
                    .get("giftId")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                if wanted_gift != "Any gift" || wanted_id != 0 {
                    let id_match = wanted_id != 0 && event_id == wanted_id;
                    let name_match = wanted_gift != "Any gift"
                        && wanted_gift.eq_ignore_ascii_case(gift_name);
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
                    let wanted = filter
                        .get("value")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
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
                !unique_id.is_empty()
                    && self.followers.lock().unwrap().contains(unique_id)
            }
            // Subscriber and VIP status is not exposed by the read-only events yet.
            _ => true,
        }
    }

    fn cooldown_allowed(&self, rule: &Rule, suffix: &str, seconds: u64) -> bool {
        let key = format!("{}:{}", rule.id, suffix);
        let now = Instant::now();
        let mut cooldowns = self.cooldowns.lock().unwrap();
        if let Some(last) = cooldowns.get(&key) {
            if now.duration_since(*last) < Duration::from_secs(seconds) {
                return false;
            }
        }
        if cooldowns.len() > 5000 {
            cooldowns.clear();
        }
        cooldowns.insert(key, now);
        true
    }

    fn fire_rule(self: &Arc<Self>, rule: &Rule, event: &Value) {
        self.fire_actions(&rule.id, &rule.name, &rule.actions, &rule.playback, event, "rule");
    }

    fn fire_cue(self: &Arc<Self>, cue: &Cue, event: &Value) {
        self.fire_actions(&cue.id, &cue.name, &cue.actions, &cue.playback, event, "flow");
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

    fn tick_flows(self: &Arc<Self>) {
        let (live, started_at, viewers) = {
            let status = self.status.lock().unwrap();
            (
                status.state == "live",
                status.started_at.unwrap_or(0),
                status.viewers,
            )
        };
        let features = self.features.lock().unwrap().clone();
        if !features.flow {
            self.broadcast_all(&self.flow_state_json());
            return;
        }
        let set = self.flows.lock().unwrap().clone();
        let active = match set
            .flows
            .iter()
            .find(|flow| flow.id == set.active_flow_id)
        {
            Some(flow) => flow.clone(),
            None => return,
        };
        if !active.enabled {
            self.broadcast_all(&self.flow_state_json());
            return;
        }
        let now = now_ms();
        let mut due: Vec<Cue> = Vec::new();
        {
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
                let key = cue.id.clone();
                let entry = rt.cues.entry(key).or_default();
                if cue_due(cue, entry, now, live, anchor, offline_at) {
                    entry.runs += 1;
                    rt.last_cue = cue.name.clone();
                    rt.last_run_at = now;
                    due.push(cue.clone());
                }
            }
        }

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

        self.broadcast_all(&self.flow_state_json());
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
        let active = set
            .flows
            .iter()
            .find(|flow| flow.id == set.active_flow_id);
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
        let path = std::env::temp_dir().join(format!(
            "hype-tts-{}.wav",
            uuid::Uuid::new_v4().simple()
        ));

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
        let user = json!({ "uniqueId": "hype_test", "nickname": "TestViewer", "profilePictureUrl": "" });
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
    let comment = event
        .get("comment")
        .and_then(Value::as_str)
        .unwrap_or("");
    let cue = event
        .get("cue")
        .and_then(Value::as_str)
        .unwrap_or("");
    let minutes = event
        .get("minutes")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let viewers = event
        .get("viewers")
        .and_then(Value::as_i64)
        .unwrap_or(0);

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
    let first_chat = state.seen_chats.lock().unwrap().insert(key.clone());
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
    let first_join = state.seen_joins.lock().unwrap().insert(key.clone());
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

    state.broadcast_all(&json!({
        "type": "welcome",
        "kind": "follow",
        "user": user_full,
        "visits": visits
    }));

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
    state.emit_console(event);

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.gift += 1;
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
    }

    {
        let mut counts = state.counts.lock().unwrap();
        counts.total += 1;
        counts.like += 1;
    }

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
            state.update_status(|status| {
                status.state = "offline".into();
                status.message = "Disconnected".into();
            });
            state.broadcast_status();
            false
        }
        TikTokLiveEvent::LiveEnded(_) => {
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

const SOUND_MAX_BYTES: usize = 32 * 1024 * 1024;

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

    (StatusCode::CREATED, Json(json!({ "ok": true, "sound": record }))).into_response()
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

    if let Some(file) = record.get("file").and_then(Value::as_str) {
        if !file.contains('/') && !file.contains('\\') {
            let _ = tokio::fs::remove_file(state.sounds_dir.join(file)).await;
        }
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
        Ok(()) => Json(json!({ "ok": true, "features": flags })).into_response(),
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

async fn api_flow_put(
    State(state): State<Arc<AppState>>,
    Json(set): Json<FlowSet>,
) -> Response {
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

async fn api_flow_run(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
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

async fn api_tts_test(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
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
}async fn api_rules_put(
    State(state): State<Arc<AppState>>,
    Json(set): Json<RuleSet>,
) -> Response {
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

async fn api_rules_test(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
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
    state.emit_console(event);
    Json(json!({ "ok": true })).into_response()
}

async fn api_layout(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let layout = state.layout.lock().unwrap().clone();
    Json(layout)
}

async fn api_layout_put(
    State(state): State<Arc<AppState>>,
    Json(value): Json<Value>,
) -> Response {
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

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: Arc<AppState>) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let id = state.next_client_id();

    {
        let mut clients = state.clients.lock().unwrap();
        clients.insert(
            id,
            ClientHandle {
                tx: tx.clone(),
                console: false,
            },
        );
    }

    let _ = tx.send(state.status_json().to_string());
    let _ = tx.send(state.stats_json().to_string());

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
        if value.get("type").and_then(|kind| kind.as_str()) != Some("console") {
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
                    .send(json!({ "type": "snapshot", "events": events }).to_string());
            }
        }
    }

    state.clients.lock().unwrap().remove(&id);
    writer.abort();
}

async fn static_handler(State(state): State<Arc<AppState>>, uri: Uri) -> Response {
    let relative = {
        let path = uri.path().trim_start_matches('/');
        if path.is_empty() {
            "index.html"
        } else {
            path
        }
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
        "webm" => "audio/webm",
        "opus" => "audio/ogg",
        _ => "application/octet-stream",
    }
}

/// Stops the current spoken line and any queued lines that have not started yet.
pub fn stop_tts() {
    audio::stop_playback();
}

static FLOW_TRIGGER: OnceLock<mpsc::UnboundedSender<String>> = OnceLock::new();

/// Runs a manual cue by id. Used by the tray menu.
pub fn trigger_flow_cue(id: &str) -> bool {
    FLOW_TRIGGER
        .get()
        .map(|sender| sender.send(id.to_string()).is_ok())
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
        .route("/api/rules", get(api_rules).put(api_rules_put))
        .route("/api/rules/test", post(api_rules_test))
        .route("/api/rules/simulate", post(api_rules_simulate))
        .route("/api/flow", get(api_flow).put(api_flow_put))
        .route("/api/flow/state", get(api_flow_state))
        .route("/api/flow/run", post(api_flow_run))
        .route("/api/flow/reset", post(api_flow_reset))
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
        .layer(DefaultBodyLimit::max(SOUND_MAX_BYTES + 1024 * 1024))
        .fallback(static_handler)
        .with_state(state);

    println!("[rust] UI at http://{address}/");
    println!("[rust] watching @{}", config.username);
    axum::serve(listener, app).await?;
    Ok(())
}
