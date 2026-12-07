# Hype

**Local-first TikTok LIVE alerts, overlays and TTS for OBS.**

Hype is a Windows desktop app that listens to a TikTok LIVE room, runs alert rules, and drives transparent overlays in OBS or the Rust+Qt broadcasting app. It connects read-only, keeps all data on your PC, and runs as a lightweight headless engine with a dashboard on demand.

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="Hype dashboard" width="900">
</p>

## Download

Grab the latest Windows installer from [GitHub Releases](https://github.com/KelboLive/hype/releases/latest).

- Windows 10/11
- WebView2 is installed automatically if missing
- The installer is per-user and does not require admin rights

The installer is currently unsigned, so Windows SmartScreen may show a warning on first launch.

## Features

- **Read-only TikTok LIVE connection** — joins, chats, gifts, follows, shares, likes and viewer counts. No login, no chat sending.
- **Alert rules** — pick an event, add filters, then stack actions: show alert, play sound, speak text, wait. The gift trigger has a searchable catalog of 960+ gifts by name, ID and coin value, with runtime TikTok CDN thumbnails. Rules are persisted and run in the Rust engine.
- **Flow** — a local run of show. Cues fire at stream start, after N minutes, every N minutes, at a clock time, at stream end, or manually. Each cue reuses the same alert, sound, TTS and wait actions. The next cue and countdown can be shown in the overlay.
- **Moments** — full-screen clips for gift combos, follows, shares and likes. Use your own MP4/WebM/GIF/PNG/WebP clips or the five free built-in animations. One `moments.html` source handles every pack, with per-pack and per-level switches.
- **Recap** — a designed 1080 × 1920 end-of-stream card. Session coins, live time, peak viewers, new followers, three moments and the top three gifters, saved locally as a PNG. A 9-second H.264 reel adds the count-up and reveals, and a one-time QR link sends both to your phone over the local network.
- **Per-gift popups** — choose a specific gift, then give that rule its own sound and custom popup image. Custom images persist with the rule.
- **Live gift art** — the overlay uses the gift image URL from the live event at runtime; no TikTok artwork is bundled or redistributed.
- **Live overlays** — combined overlay plus per-widget browser sources for chat, gifts, goals, top gifter, top liker and viewer count. Viewer profile pictures are loaded from the live event payload, with an initial-based fallback.
- **Engine-side text to speech** — Windows voices are synthesized in the Rust engine, not the overlay. Each TTS action can play on the default output, a specific Windows device, or a GoXLR fader. Downloadable Piper voices and the optional Kokoro HQ pack add offline neural voices; the physical GoXLR fader controls the level with the official GoXLR app.
- **Feature switches** — a dedicated Features page turns off alerts, sounds, TTS, local voices, Flow, Moments, Recap, welcomes or event replay. Disabled features stop running and disappear from the rule editor.
- **Overlay editor** — add, remove, move and scale widgets from any corner. The layout is shared with OBS live.
- **Sounds** — bundled CC0 library plus uploads and sound packs saved to app data, so they survive restarts and updates.
- **Event console** — filters, search, pause and replay the last 60 seconds for testing.
- **Welcome engine** — spoken greetings for new viewers, returning viewers, new followers and first chat, through the same engine voice and GoXLR routing as rules.
- **Headless + tray** — closing the dashboard releases WebView2 while the engine and overlays keep running. The tray has **Stop speaking** and **Quit**; Quit stops audio before exit.
- **Signed auto-updates** — checks GitHub Releases, verifies the update signature, installs and relaunches.

<p align="center">
  <img src="docs/screenshots/overlay-editor.png" alt="Overlay editor" width="900">
</p>

## Install from source

You need Rust 1.94+ and the WebView2 runtime.

```powershell
git clone https://github.com/KelboLive/hype.git
cd hype/src-tauri
cargo build --bins
$env:LIVE_TOOLKIT_USERNAME="your_handle"   # optional; defaults to the public test room
.\target\debug\hype.exe
```

`cargo build --bins` builds both `hype.exe` (engine + tray) and `hype-dashboard.exe` (WebView2 dashboard). Keep them together.

Hype starts headless with a tray icon. Open the dashboard from the tray, or launch `hype.exe` again. Closing the dashboard frees WebView2 while overlays continue.

The dashboard and overlays are served on `http://127.0.0.1:7788/`.

## OBS setup

1. Open Hype → **Overlays** and copy the overlay link.
2. Add a **Browser** source in OBS.
3. Set it to **1080 × 1920**, enable a transparent background, and paste the link.
4. Keep the Hype engine running while you stream.

For separate placement, use each widget's standalone source:

```text
http://127.0.0.1:7788/widget.html?type=chat-box
```

The editor's widget size is the recommended browser-source size. Standalone widgets scale with their OBS source dimensions.

<p align="center">
  <img src="docs/screenshots/overlay.png" alt="Live overlay" width="420">
</p>

## Alert rules

Each rule is structured as:

```text
When  →  Only if  →  Then
```

- **When:** gift, follow, like milestone, chat message or share.
- **Only if:** sender group, coin value, cooldown.
- **Then:** alert, sound, text to speech, wait.

Rules are stored in `%APPDATA%\com.livetoolkit.app\rules.json` and run in the engine, so they keep working with the dashboard closed. Test a rule from the editor or from the event console replay.

Like goals roll forward automatically: a 50,000 step shows `50,000 → 100,000 → 150,000` and so on.

<p align="center">
  <img src="docs/screenshots/overlay-alert.png" alt="Alert in the overlay" width="420">
</p>

## Updates

Hype checks for updates 15 seconds after launch and every 6 hours.

- The tray menu becomes **Install Hype vX** when a release is ready.
- **Settings → Updates** shows the current version, notes, download progress and install button.
- The dashboard is closed before installation so Windows can replace both executables.
- Updates are downloaded from GitHub Releases and verified with the bundled public key.

<p align="center">
  <img src="docs/screenshots/updates.png" alt="Settings and updates" width="900">
</p>

## Architecture

```text
hype.exe  (headless engine + tray)
  ├── TikTok LIVE WebSocket (read-only)
  ├── axum server on 127.0.0.1:7788
  │   ├── dashboard UI
  │   ├── overlay.html
  │   ├── moments.html
  │   ├── widget.html
  │   └── /api/status, /api/rules, /api/layout, /api/recap, /ws
  ├── rule runner + persisted rules
  ├── Flow scheduler + persisted cues
  ├── Moments combo/milestone tracker + local clip assets
  ├── overlay layout service
  └── updater control server on 127.0.0.1:7790

hype-dashboard.exe  (launched on demand)
  └── WebView2 → http://127.0.0.1:7788/
```

The dashboard is a separate process so closing it actually releases WebView2 memory. The engine stays around ~35–48 MB.

## Project layout

```text
ui-preview/         Dashboard, combined overlay, per-widget overlay, sounds and art
spike-rust/         Rust engine, TikTok connection, rule runner, local server
src-tauri/          Headless tray shell, dashboard process, updater, installer
docs/screenshots/   README images
```

## Local data

Everything is local:

```text
%APPDATA%\com.livetoolkit.app\viewers.json   Returning-viewer history
%APPDATA%\com.livetoolkit.app\rules.json     Alert rules
%APPDATA%\com.livetoolkit.app\flows.json     Flow run-of-show cues
%APPDATA%\com.livetoolkit.app\moments.json   Moment packs and levels
%APPDATA%\com.livetoolkit.app\moments\       Uploaded moment clips
%APPDATA%\com.livetoolkit.app\recaps\        Last recap JSON and exported PNG cards
%APPDATA%\com.livetoolkit.app\layout.json    Overlay widget layout
%LOCALAPPDATA%\com.livetoolkit.app\dashboard-webview   Dashboard WebView2 profile
```

There is no telemetry, no cloud account and no chat posting. The engine only reads public live events.

## Building releases

Maintainer workflow:

```powershell
cd src-tauri
# bump version in Cargo.toml and tauri.conf.json
.\package.ps1
```

This builds both binaries, copies the UI into the resource bundle, signs the updater artifacts and produces:

```text
target/release/bundle/nsis/Hype_<version>_x64-setup.exe
target/release/bundle/nsis/Hype_<version>_x64-setup.exe.sig
```

The updater signing key is **not in this repository**. Builders must provide their own key at:

```text
%APPDATA%\com.livetoolkit.app\updater-private.key
```

Keep that key secret and back it up. If it is lost, already-installed copies cannot accept new signed updates.

Publish a release:

```powershell
gh release create v1.3.0 `
  target/release/bundle/nsis/Hype_1.3.0_x64-setup.exe `
  target/release/bundle/nsis/Hype_1.3.0_x64-setup.exe.sig `
  --title "Hype 1.3.0" --notes "What changed"

.\publish-update.ps1 -Notes "What changed" `
  -RemoteBaseUrl https://github.com/KelboLive/hype/releases/download/v1.3.0
```

Commit `latest.json`. The app reads:

```text
https://raw.githubusercontent.com/KelboLive/hype/main/latest.json
```

## Known limits

- **No chat sending.** The connection is read-only; posting needs an authenticated sender. Welcome chat is not part of V1; welcomes are voice-only.
- **TTS uses the Rust engine.** Windows SAPI is always available; Piper and Kokoro voices download into app data on demand.
- **Subscriber and VIP sender filters currently pass everyone** because those statuses are not exposed by the read-only event stream.
- **Windows only** for now.
- Gift images in `ui-preview/gifts/` are original placeholders.
- **GoXLR ducking and fader automation** need GoXLR Utility and are not part of V1.
- **Moments use local clips.** Fan Club / Super Fan triggers are not exposed by the read-only stream yet, and remote clip URLs are intentionally not supported.
- **Recap exports the PNG card and a 9-second MP4 reel.** The phone handoff is a temporary LAN link with a one-time token and a 10-minute expiry; both devices must be on the same Wi-Fi.
- `piratetok-live-rs` is pinned to 0.5.0; TikTok protocol changes can break any reverse-engineered client.

## Third-party

Engine, framework, fonts and sound licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The sound library is CC0 from Kenney; fonts are under the SIL Open Font License.

## License

Source code is MIT licensed. See [LICENSE](LICENSE).

The Hype name and logo are © 2026 KelboLive. The MIT license covers the code; it does not grant rights to present a fork as the official Hype app.
