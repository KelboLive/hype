param(
    [switch]$Debug
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Copying ui-preview resources..."
$uiSource = Join-Path $root "..\ui-preview"
$uiTarget = Join-Path $root "ui-preview"
Remove-Item (Join-Path $uiSource "build.log") -ErrorAction SilentlyContinue
if (Test-Path $uiTarget) {
    Remove-Item $uiTarget -Recurse -Force
}
Copy-Item $uiSource $uiTarget -Recurse

$profile = if ($Debug) { "debug" } else { "release" }
$triple = "x86_64-pc-windows-msvc"
$binDir = Join-Path $root "binaries"
New-Item -ItemType Directory -Force $binDir | Out-Null
$dashboardTarget = Join-Path $binDir "hype-dashboard-$triple.exe"
if (-not (Test-Path $dashboardTarget)) {
    New-Item -ItemType File $dashboardTarget | Out-Null
}

Write-Host "Building hype-dashboard ($profile)..."
$cargoArgs = @("build", "--bin", "hype-dashboard")
if (-not $Debug) {
    $cargoArgs += "--release"
}
& cargo @cargoArgs
if ($LASTEXITCODE -ne 0) {
    throw "hype-dashboard build failed"
}

$dashboardSource = Join-Path $root "target\$profile\hype-dashboard.exe"
Copy-Item $dashboardSource $dashboardTarget -Force
Write-Host "Sidecar ready: $dashboardTarget"

Write-Host "Building installer..."
$staging = Join-Path $root "target\$profile\ui-preview"
if (Test-Path $staging) {
    Remove-Item $staging -Recurse -Force
}
$keyPath = $env:HYPE_UPDATER_KEY
if (-not $keyPath) {
    $keyPath = Join-Path $env:APPDATA "com.livetoolkit.app\updater-private.key"
}
if (-not (Test-Path $keyPath)) {
    throw "Updater signing key not found at $keyPath. Run: npx @tauri-apps/cli@2 signer generate -w `"$keyPath`""
}
$env:TAURI_SIGNING_PRIVATE_KEY = $keyPath
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $env:HYPE_UPDATER_KEY_PASSWORD
if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
}

$tauriArgs = @("--yes", "@tauri-apps/cli@2", "build", "--bundles", "nsis")
if ($Debug) {
    $tauriArgs += "--debug"
}
& npx @tauriArgs
if ($LASTEXITCODE -ne 0) {
    throw "Tauri build failed"
}

$stagedUi = Join-Path $root "target\$profile\ui-preview"
$required = @(
    "fonts\inter-latin.woff2",
    "fonts\space-grotesk-latin.woff2",
    "fonts\bricolage-latin.woff2",
    "gifts\lion.png",
    "sounds\casino_cardFan1.ogg",
    "index.html",
    "overlay.html",
    "widget.html"
)
foreach ($relative in $required) {
    if (-not (Test-Path (Join-Path $stagedUi $relative))) {
        throw "Bundled UI is missing $relative. Resource folders were flattened."
    }
}
$flatSounds = Get-ChildItem $stagedUi -File -Filter "*.ogg" -ErrorAction SilentlyContinue
if ($flatSounds) {
    throw "Bundled UI contains flattened sound files. Clean the staging directory and rebuild."
}

Write-Host "Done. Look in src-tauri/target/$profile/bundle/nsis/"
