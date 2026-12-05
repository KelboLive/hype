# Hype Tauri shell

The desktop app is split into a headless engine/tray process and a separate dashboard process. There is no Node sidecar.

## Architecture

```text
hype.exe (headless, ~48 MB)
  -> live-toolkit-engine (path: ../spike-rust)
       - connects to TikTok via piratetok-live-rs
       - serves the dashboard + overlays on http://127.0.0.1:7788/
       - exposes WebSocket /ws, /api/status, /api/rules and /api/layout
       - runs persisted alert rules and broadcasts rule-run packets
  -> tray icon: Open Hype / Quit
  -> launches hype-dashboard.exe on demand

hype-dashboard.exe (WebView2, launched on demand)
  -> window loads http://127.0.0.1:7788/
  -> exits when closed, releasing WebView2
```

OBS browser sources and the Rust+Qt app use the local server directly and are unaffected when the dashboard closes.

## Run

```powershell
cd src-tauri
cargo build --bins
$env:LIVE_TOOLKIT_USERNAME="your_handle"   # optional; defaults to tv_asahi_news
.\target\debug\hype.exe
```

`cargo build --bins` builds both `hype.exe` and `hype-dashboard.exe`; the dashboard binary must sit next to the engine binary. The app starts headless with a tray icon. Open the dashboard from the tray, or launch `hype.exe` again; a second launch opens the dashboard instead of starting a second engine. Set `HYPE_OPEN_DASHBOARD=1` to open it on start.

Build both binaries for release:

```powershell
cargo build --release --bins
```

`hype-dashboard.exe` must be shipped next to `hype.exe`.

## Installer

```powershell
.\package.ps1          # release installer
.\package.ps1 -Debug   # debug installer
```

The script copies `../ui-preview` into `src-tauri/ui-preview`, builds the dashboard sidecar into `binaries/hype-dashboard-x86_64-pc-windows-msvc.exe`, then runs the Tauri NSIS bundler.

Output:

```text
target/release/bundle/nsis/Hype_0.1.14_x64-setup.exe
```

The installer is per-user (`%LOCALAPPDATA%\Hype`), creates Start Menu and Desktop shortcuts, bundles both executables and the full UI, and embeds the WebView2 bootstrapper. It is unsigned, so SmartScreen may warn.

## Updater

The updater runs in the headless `hype.exe` process, because Windows must replace the executable while the dashboard is closed.

- Automatic check 15 seconds after launch, then every 6 hours.
- Tray menu becomes **Install Hype vX** when a release is ready.
- Settings → Updates shows version, notes, download progress, and check/install controls.
- Downloads are signature-verified, installed passively, and Hype relaunches.

Production manifest:

```text
https://raw.githubusercontent.com/KelboLive/hype/main/latest.json
```

It points at the installer attached to the matching GitHub Release. The local control server on `127.0.0.1:7790` still serves `/status`, `/check`, `/install`, and (for local testing) `/latest.json` and `/files/<name>` from `%APPDATA%\com.livetoolkit.app\updates`.

Release workflow:

```powershell
# bump Cargo.toml and tauri.conf.json first
.\package.ps1
gh release create v0.1.14 `
  target/release/bundle/nsis/Hype_0.1.14_x64-setup.exe `
  target/release/bundle/nsis/Hype_0.1.14_x64-setup.exe.sig `
  --title "Hype 0.1.14" --notes "What changed"
.\publish-update.ps1 -Notes "What changed" `
  -RemoteBaseUrl https://github.com/KelboLive/hype/releases/download/v0.1.14
# commit latest.json
```

Signing key: `%APPDATA%\com.livetoolkit.app\updater-private.key` (public key in `tauri.conf.json`). It is not in the repository. Back it up and keep it secret; losing it prevents updates for existing installs. `package.ps1` signs automatically. Set `HYPE_UPDATER_KEY_PASSWORD` if the key is password-protected.

## Memory

Measured with the live test room:

| State | Working set | Private |
|---|---:|---:|
| Headless engine + tray | ~36–48 MB | ~15–22 MB |
| Dashboard open (dashboard + WebView2) | ~491 MB | ~163 MB |

Closing the dashboard releases WebView2 completely, leaving the engine at roughly 36–48 MB. The dashboard opens at 1500 × 950 and uses software rendering (`--disable-gpu`) to reduce private memory.

## Dev notes

- The debug console is hidden for both binaries. Redirected logs still go to `app.log` / `app.err` when launched from PowerShell.
- The dashboard uses an isolated WebView2 profile at `%LOCALAPPDATA%\com.livetoolkit.app\dashboard-webview`. Quit closes it gracefully before forcing anything, so the profile stays healthy across open/close cycles.
- Debug dashboard builds enable WebView2 remote debugging on `127.0.0.1:9222` for inspection.
- History is stored in the app data directory: `%APPDATA%\com.livetoolkit.app\viewers.json` (copied from `../spike-rust/viewers.json` on first run).
- Alert rules are stored beside it as `rules.json`; the engine seeds defaults on first run and saves edits immediately.
- Combined-overlay widget positions are stored as `layout.json` and served to every browser source, so OBS sees the same arrangement as the editor.
- Widgets scale from any corner. The stored width drives the content size (text, padding, avatars) and the height follows the scaled content, so the OBS overlay matches the editor preview.
- The dashboard and overlays are served from `../ui-preview` in development and from the bundled `ui-preview` resources in the installed app.
- The combined overlay link points at `/overlay.html?token=...`; per-widget sources use `/widget.html?type=...`. `overlay-gallery.html` remains a visual reference page.
