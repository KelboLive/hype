# Rust engine spike

A drop-in replacement for the Node bridge. Same UI and WebSocket protocol, much lower footprint.

It is also embedded directly in the Tauri shell at `../src-tauri`; there is no Node sidecar in the desktop app.

## Stack

- `piratetok-live-rs` 0.5.0 — **0BSD**, zero signing, no authentication, auto-reconnect, typed events.
- `tokio` + `axum` — local HTTP/WebSocket server.
- No database, no disk event log, bounded buffers only.

## Run

```powershell
cd spike-rust
cargo run --release -- tv_asahi_news
```

Open **http://127.0.0.1:7788/**. The default test room is `@tv_asahi_news`.

Use your own handle:

```powershell
cargo run --release -- your_handle
```

Optional port:

```powershell
$env:PORT="7789"; cargo run --release -- tv_asahi_news
```

Raw event probe:

```powershell
cargo run --release --bin probe -- tv_asahi_news
# RUN_SECS=10 for a short run
```

## Measured footprint

On this machine, live room, engine running:

- **Working set:** ~22.9 MB
- **Private memory:** ~11.5 MB
- **Binary:** 4.5 MB
- **CPU:** ~0.16 s after startup
- Node bridge, same room: ~92 MB working set

The console buffer is capped at 1,200 events in the engine and 600 in the UI. The UI renders at most 120 rows only while the Events screen is open.

## UI protocol

Identical to the Node bridge, plus rule runs:

- `status` — state, username, roomId, title, viewers, startedAt, message
- `stats` — counts and current viewers
- `welcome` — join/chat/follow with user, returning, visits
- `event` — one console event
- `snapshot` — last 300 console events, sent only when a client enables the console
- `rule-run` — ordered actions for a matched rule: rule id/name, priority, queue mode, actions and the triggering event

The UI sends `{ "type": "console", "enabled": true | false }`. The engine stops sending console events while the screen is closed and sends a fresh snapshot when it reopens. Overlays enable the console subscription so they receive the same live events.

## Rules

Rules are stored in `rules.json` next to the engine (`%APPDATA%\com.livetoolkit.app\rules.json` in the Tauri app). The dashboard reads and writes them through:

- `GET /api/rules` — current rule set
- `PUT /api/rules` — validate-free local save; replaces the set atomically
- `POST /api/rules/test` — emits the selected rule once with sample data, bypassing filters
- `POST /api/rules/simulate` — runs a synthetic event through the real matcher (debug/testing)

Overlay layout is stored separately and shared with every browser source:

- `GET /api/layout` — current `{ version, widgets: [{ type, left, top, width }] }`
- `PUT /api/layout` — save the editor layout; `null` resets to the built-in default. Connected overlays receive a `layout` message and re-apply it live.

The runner evaluates each enabled rule against every incoming event:

- **Triggers:** gift (name + coin threshold), follow, like milestone, chat (contains + sender), share.
- **Filters:** sender group, coins per gift, per-viewer or global cooldown.
- **Playback:** rules are sorted High → Normal → Low; the overlay applies `Wait in line`, `Interrupt what is playing` or `Skip if another alert is playing`.
- **Actions:** show alert, play sound, text to speech, wait. The overlay executes them in order.

Cooldowns are in memory and reset when the engine restarts. Like rules use the goal step as their milestone: the overlay bar advances by that step forever (for example 50,000 → 100,000 → 150,000) and the rule fires when each absolute multiple is crossed. The first observed like total seeds the milestone without firing, so starting mid-stream does not trigger an immediate alert.

## Event mapping

TikTok event enum → normalized UI event:

- `Join` → welcome; `Member` is ignored to avoid duplicate events.
- `Chat` → first chat welcome; history comments are skipped by `create_time`.
- `Follow` / `Share` → welcome/activity; `Social` is ignored to avoid duplicates.
- `Gift` → console gift event with diamonds and streak state.
- `Like` → counts, sampled one console row per viewer per 1.5 s.
- `RoomUserSeq` → current viewer count, throttled status updates.
- `LiveEnded` / `Disconnected` → offline + reconnect loop.

Deduplication uses `common.msg_id` with a 5,000-entry ring. Returning history is keyed by `streamer:viewer`, copied from `../spike/viewers.json` on first run, then saved compactly here.

## Known limitations

- **Read-only.** Chat sending still needs an authenticated sender; no session cookies are handled here.
- The 6 history comments requested by `piratetok-live-rs` are skipped with a 3-second `create_time` grace. A very delayed live chat could be skipped; this is a heuristic.
- `piratetok-live-rs` is new. Pin 0.5.0 and watch its releases; TikTok protocol changes can break any reverse-engineered client.
- The test room is a public news stream, not your account. Gifts/follows were not observed there yet.
- Subscriber and VIP sender filters currently pass everyone because those statuses are not exposed by the read-only event stream.
- Uploaded images and uploaded sounds are not persisted inside `rules.json`; bundled sound names are persisted. Custom media should be re-selected after a restart.
- TTS uses the browser/system speech engines available to the overlay, so voice availability differs between the dashboard, OBS and the Rust+Qt app.

## Files

- `src/main.rs` — bridge, engine, event mapping, rule runner, local server.
- `src/bin/probe.rs` — raw connection probe.
- `target/release/live-toolkit-engine.exe` — built binary.
- `viewers.json` — local returning history (gitignored).
- `rules.json` — persisted alert rules (gitignored in the Tauri app data directory).
- `layout.json` — persisted combined-overlay widget layout (gitignored in the Tauri app data directory).
