param(
    [string]$Notes = "Hype update",
    [string]$RemoteBaseUrl = "http://127.0.0.1:7790/files"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$config = Get-Content (Join-Path $root "tauri.conf.json") -Raw | ConvertFrom-Json
$version = $config.version
$bundleDir = Join-Path $root "target\release\bundle\nsis"
$installerName = "Hype_${version}_x64-setup.exe"
$installer = Join-Path $bundleDir $installerName
$signature = "$installer.sig"

if (-not (Test-Path $installer)) {
    throw "Installer not found: $installer. Run package.ps1 first."
}
if (-not (Test-Path $signature)) {
    throw "Signature not found: $signature. The build did not create updater artifacts."
}

$dataUpdates = Join-Path $env:APPDATA "com.livetoolkit.app\updates"
$dataFiles = Join-Path $dataUpdates "files"
New-Item -ItemType Directory -Force $dataFiles | Out-Null
Copy-Item $installer (Join-Path $dataFiles $installerName) -Force

$sigText = (Get-Content $signature -Raw).Trim()
$manifest = [ordered]@{
    version = $version
    notes = $Notes
    pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    platforms = [ordered]@{
        "windows-x86_64" = [ordered]@{
            signature = $sigText
            url = "$RemoteBaseUrl/$installerName"
        }
    }
}

$manifestJson = $manifest | ConvertTo-Json -Depth 8
$localManifest = Join-Path $dataUpdates "latest.json"
[IO.File]::WriteAllText($localManifest, $manifestJson)

$archive = Join-Path $root "target\release\updates"
New-Item -ItemType Directory -Force $archive | Out-Null
Copy-Item $installer (Join-Path $archive $installerName) -Force
Copy-Item $signature (Join-Path $archive "$installerName.sig") -Force
[IO.File]::WriteAllText((Join-Path $archive "latest.json"), $manifestJson)

Write-Host "Published Hype $version"
Write-Host "  local manifest: $localManifest"
Write-Host "  installer:      $installer"
Write-Host "  archive:        $archive"
