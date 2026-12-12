# Builds Muthakir (Rust + Tauri) and its animated installer into .\dist
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# Keep this computer's user name and folders out of the published files
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$root=muthakir$([char]0x1f)--remap-path-prefix=$env:USERPROFILE=home"

if (-not (Test-Path 'app\icons\icon.ico')) { & powershell -NoProfile -ExecutionPolicy Bypass -File tools\make-icon.ps1 }

Write-Host '==> Building app (release)' -ForegroundColor Cyan
cargo build --release -p muthakir
if ($LASTEXITCODE -ne 0) { throw 'app build failed' }

Write-Host '==> Building installer (embeds the app)' -ForegroundColor Cyan
cargo build --release -p muthakir-setup
if ($LASTEXITCODE -ne 0) { throw 'setup build failed' }

New-Item -ItemType Directory -Force dist | Out-Null
Copy-Item target\release\muthakir-setup.exe dist\Muthakir-Setup.exe -Force
Copy-Item target\release\muthakir.exe dist\Muthakir-Portable.exe -Force
Get-ChildItem dist | Select-Object Name, @{n='MB';e={[math]::Round($_.Length / 1MB, 1)}} | Format-Table -AutoSize
