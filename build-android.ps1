# Builds the Android app into dist\Muthakir.apk
#   -Fast   only for the emulator (x86_64, unoptimised)
# Needs: Android SDK + NDK (ANDROID_HOME), a JDK 17 (JAVA_HOME), cargo-tauri, and the signing
# key in %USERPROFILE%\Android\muthakir-key (made on the first run: KEEP A COPY, without the same
# key phones refuse to install an update over the old version).
param([switch]$Fast, [switch]$Init)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$home2 = "$env:USERPROFILE\Android"
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$home2\sdk" }
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = (Get-ChildItem "$home2\tools\jdk" -Directory | Select-Object -First 1).FullName }
$env:NDK_HOME = (Get-ChildItem "$env:ANDROID_HOME\ndk" -Directory | Sort-Object Name | Select-Object -Last 1).FullName
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"

# Gradle and the NDK cannot work inside a folder with Arabic letters: build in a plain copy
$work = "$home2\muthakir-build"
foreach ($d in 'app', 'ui', 'setup') { robocopy "$root\$d" "$work\$d" /MIR /XD target build .gradle jniLibs /XF local.properties keystore.properties tauri.settings.gradle tauri.build.gradle.kts tauri.properties /NFL /NDL /NJH /NJS /NP | Out-Null }
Copy-Item "$root\Cargo.toml", "$root\Cargo.lock" $work -Force
Set-Location "$work\app"

if ($Init) {
    cargo tauri android init --ci
    if ($LASTEXITCODE -ne 0) { throw 'init failed' }
    robocopy "$work\app\gen\android" "$root\app\gen\android" /E /XD build .gradle jniLibs /XF local.properties /NFL /NDL /NJH /NJS /NP | Out-Null
    exit 0
}

# the signing key, outside the project
$key = "$home2\muthakir-key"
if (-not (Test-Path "$key\muthakir.jks")) {
    New-Item -ItemType Directory -Force $key | Out-Null
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $pass = [Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', 'x'
    & keytool -genkeypair -keystore "$key\muthakir.jks" -alias muthakir -keyalg RSA -keysize 4096 -validity 20000 -storepass $pass -keypass $pass -dname 'CN=Muthakir' | Out-Null
    "storeFile=$($key -replace '\\', '/')/muthakir.jks`npassword=$pass`nkeyAlias=muthakir" | Out-File -Encoding ascii "$key\keystore.properties"
}
Copy-Item "$key\keystore.properties" "$work\app\gen\android\keystore.properties" -Force

$env:CARGO_ENCODED_RUSTFLAGS = $null
# Keep this computer's user name out of the published file. In a config file, not the
# environment: Gradle calls cargo a second time and must see the same flags, or it rebuilds everything.
$flag = "--remap-path-prefix=$env:USERPROFILE=home" -replace '\\', '\\'
New-Item -ItemType Directory -Force "$work\.cargo" | Out-Null
"[target.aarch64-linux-android]`nrustflags = [`"$flag`"]`n[target.armv7-linux-androideabi]`nrustflags = [`"$flag`"]" | Out-File -Encoding ascii "$work\.cargo\config.toml"
if ($Fast) {
    cargo tauri android build --debug --apk --target x86_64 --ci
} else {
    cargo tauri android build --apk --target aarch64 armv7 --ci
}
if ($LASTEXITCODE -ne 0) { throw 'android build failed' }
$apk = Get-ChildItem "$work\app\gen\android\app\build\outputs\apk" -Recurse -Filter *.apk | Sort-Object LastWriteTime | Select-Object -Last 1
New-Item -ItemType Directory -Force "$root\dist" | Out-Null
$name = if ($Fast) { 'Muthakir-emulator.apk' } else { 'Muthakir.apk' }
Copy-Item $apk.FullName "$root\dist\$name" -Force
"{0}  {1:N1} MB" -f $name, ($apk.Length / 1MB)
