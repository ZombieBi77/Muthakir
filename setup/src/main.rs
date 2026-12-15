#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Animated installer / uninstaller for Muthakir.
//! The app executable is embedded in this binary and extracted on install.

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use winreg::enums::*;
use winreg::RegKey;

static PAYLOAD: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../target/release/muthakir.exe"));
/// The app icon, written next to the exe under a name that changes with every
/// version: Windows caches shortcut icons by path, so a fresh path is what makes
/// a new logo show up on the desktop without a restart.
static APP_ICON: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/icons/icon.ico"));

const APP_EXE: &str = "Muthakir.exe";
const UNINSTALL_EXE: &str = "uninstall.exe";
const SHORTCUT: &str = "مُذاكِر Muthakir";
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Muthakir";
const VERSION: &str = env!("CARGO_PKG_VERSION");
const NO_WINDOW: u32 = 0x0800_0000;

type R<T> = Result<T, String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    mode: String,
    default_dir: String,
    installed_dir: Option<String>,
    version: String,
    size_mb: f64,
}

#[derive(Serialize, Clone)]
struct Progress {
    pct: f64,
    step: String,
}

fn local_appdata() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\"))
}

fn installed_dir() -> Option<String> {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(UNINSTALL_KEY)
        .ok()?
        .get_value::<String, _>("InstallLocation")
        .ok()
}

/// Desktop / Start-menu "Programs" folder (handles OneDrive-redirected desktops).
fn known_folder(id: &windows::core::GUID) -> Option<PathBuf> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{SHGetKnownFolderPath, KNOWN_FOLDER_FLAG};
    unsafe {
        let p = SHGetKnownFolderPath(id, KNOWN_FOLDER_FLAG(0), None).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const _));
        s.map(PathBuf::from)
    }
}

fn shortcut_dirs(desktop: bool, start_menu: bool) -> Vec<PathBuf> {
    use windows::Win32::UI::Shell::{FOLDERID_Desktop, FOLDERID_Programs};
    let mut out = vec![];
    if desktop {
        out.extend(known_folder(&FOLDERID_Desktop));
    }
    if start_menu {
        out.extend(known_folder(&FOLDERID_Programs));
    }
    out
}

/// Writes a .lnk through the native Unicode shell API. (WScript.Shell can't save
/// names with Arabic letters — "مُذاكِر" became "???????" and the save failed.)
fn create_shortcut(lnk: &Path, target: &Path, workdir: &Path, icon: &Path) -> R<()> {
    let (lnk, target, workdir, icon) = (lnk.to_path_buf(), target.to_path_buf(), workdir.to_path_buf(), icon.to_path_buf());
    // COM gets its own thread so its apartment never clashes with the async runtime
    std::thread::spawn(move || -> R<()> {
        use windows::core::{Interface, HSTRING};
        use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
        use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
        let es = |e: windows::core::Error| format!("shortcut {}: {e}", lnk.display());
        unsafe {
            let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let r = (|| -> R<()> {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(es)?;
                link.SetPath(&HSTRING::from(target.as_os_str())).map_err(es)?;
                link.SetWorkingDirectory(&HSTRING::from(workdir.as_os_str())).map_err(es)?;
                link.SetIconLocation(&HSTRING::from(icon.as_os_str()), 0).map_err(es)?;
                link.SetDescription(&HSTRING::from("Muthakir")).map_err(es)?;
                let file: IPersistFile = link.cast().map_err(es)?;
                file.Save(&HSTRING::from(lnk.as_os_str()), true).map_err(es)
            })();
            if init.is_ok() {
                CoUninitialize();
            }
            r
        }
    })
    .join()
    .map_err(|_| "shortcut thread panicked".to_string())?
}

/// Every name the app can run under: the installed exe and the portable build.
/// (The app now hides in the tray, so a copy is often running without a window.)
const APP_NAMES: [&str; 2] = [APP_EXE, "Muthakir-Portable.exe"];

fn app_running() -> bool {
    APP_NAMES.iter().any(|n| {
        Command::new("tasklist")
            .args(["/FI", &format!("IMAGENAME eq {n}"), "/NH"])
            .creation_flags(NO_WINDOW)
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_ascii_lowercase().contains(&n.to_ascii_lowercase()))
            .unwrap_or(false)
    })
}

/// Closes every running copy (with its WebView child processes) and waits until they're gone,
/// so nothing still holding the old data in memory can write it back after we delete it.
fn kill_running() {
    for n in APP_NAMES {
        let _ = Command::new("taskkill").args(["/IM", n, "/T", "/F"]).creation_flags(NO_WINDOW).status();
    }
    for _ in 0..20 {
        if !app_running() {
            break;
        }
        pause(150);
    }
    pause(300); // let WebView2 release its cache files
}

/// remove_dir_all, retried briefly: files can stay locked for a moment after a process exits.
fn remove_dir_retry(p: &Path) {
    for _ in 0..8 {
        if !p.exists() || fs::remove_dir_all(p).is_ok() {
            return;
        }
        pause(250);
    }
}

fn emit(app: &AppHandle, pct: f64, step: &str) {
    let _ = app.emit("progress", Progress { pct, step: step.into() });
}

fn pause(ms: u64) {
    std::thread::sleep(std::time::Duration::from_millis(ms));
}

#[tauri::command]
fn info() -> Info {
    let has = |x: &str| std::env::args().any(|a| a == x);
    // started by the app itself: install over the existing copy without questions
    let mode = if has("--uninstall") { "uninstall" } else if has("--update") && installed_dir().is_some() { "update" } else { "install" };
    Info {
        mode: mode.into(),
        default_dir: installed_dir()
            .unwrap_or_else(|| local_appdata().join("Programs").join("Muthakir").to_string_lossy().into_owned()),
        installed_dir: installed_dir(),
        version: VERSION.into(),
        size_mb: (PAYLOAD.len() as f64 / 1_048_576.0 * 10.0).round() / 10.0,
    }
}

#[tauri::command]
async fn pick_dir(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.join("Muthakir").to_string_lossy().into_owned())
}

#[tauri::command]
async fn install(app: AppHandle, dir: String, desktop: bool, start_menu: bool) -> R<()> {
    let dir = PathBuf::from(dir);
    emit(&app, 2.0, "prepare");
    kill_running();
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    pause(350);

    // 1) extract the application in chunks so the progress bar is truthful
    emit(&app, 8.0, "extract");
    let exe = dir.join(APP_EXE);
    let mut f = fs::File::create(&exe).map_err(|e| format!("{}: {e}", exe.display()))?;
    let chunk = (PAYLOAD.len() / 60).max(64 * 1024);
    let mut written = 0usize;
    for part in PAYLOAD.chunks(chunk) {
        f.write_all(part).map_err(|e| e.to_string())?;
        written += part.len();
        emit(&app, 8.0 + 62.0 * written as f64 / PAYLOAD.len() as f64, "extract");
        pause(18);
    }
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);

    // 2) uninstaller = a copy of this setup binary
    emit(&app, 74.0, "uninstaller");
    if let Ok(me) = std::env::current_exe() {
        let target = dir.join(UNINSTALL_EXE);
        if me != target {
            fs::copy(&me, &target).map_err(|e| e.to_string())?;
        }
    }
    pause(250);

    // 3) shortcuts
    emit(&app, 82.0, "shortcuts");
    let exe_s = exe.to_string_lossy().to_string();
    let dir_s = dir.to_string_lossy().to_string();
    let icon = dir.join(format!("icon-{VERSION}.ico"));
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("icon-") && n.ends_with(".ico") {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    let icon_ok = fs::write(&icon, APP_ICON).is_ok();
    // new shortcuts the student picked, plus the ones already there (an update re-points
    // them at this version's icon file, so the desktop shows the new logo)
    let wanted = shortcut_dirs(desktop, start_menu);
    for folder in shortcut_dirs(true, true) {
        let lnk = folder.join(format!("{SHORTCUT}.lnk"));
        if wanted.contains(&folder) || lnk.exists() {
            create_shortcut(&lnk, &exe, &dir, if icon_ok { &icon } else { &exe })?;
        }
    }

    // 4) Add/Remove programs entry
    emit(&app, 92.0, "register");
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(UNINSTALL_KEY).map_err(|e| e.to_string())?;
    let un = dir.join(UNINSTALL_EXE).to_string_lossy().to_string();
    key.set_value("DisplayName", &"مُذاكِر — Muthakir").map_err(|e| e.to_string())?;
    key.set_value("DisplayVersion", &VERSION).map_err(|e| e.to_string())?;
    key.set_value("Publisher", &"Muthakir").map_err(|e| e.to_string())?;
    key.set_value("DisplayIcon", &format!("{exe_s},0")).map_err(|e| e.to_string())?;
    key.set_value("InstallLocation", &dir_s).map_err(|e| e.to_string())?;
    key.set_value("UninstallString", &format!("\"{un}\" --uninstall")).map_err(|e| e.to_string())?;
    key.set_value("NoModify", &1u32).map_err(|e| e.to_string())?;
    key.set_value("NoRepair", &1u32).map_err(|e| e.to_string())?;
    key.set_value("EstimatedSize", &((PAYLOAD.len() * 2 / 1024) as u32)).map_err(|e| e.to_string())?;
    pause(300);

    // 5) Windows keeps old icons in a cache, so after an update the desktop and
    //    taskbar would show the previous logo until a restart. Ask it to refresh.
    let _ = Command::new(Path::new(&std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())).join("System32\\ie4uinit.exe"))
        .arg("-show")
        .creation_flags(NO_WINDOW)
        .status();

    emit(&app, 100.0, "done");
    Ok(())
}

#[tauri::command]
fn launch(dir: String) -> R<()> {
    Command::new(Path::new(&dir).join(APP_EXE))
        .current_dir(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn uninstall(app: AppHandle, keep_data: bool) -> R<()> {
    let dir = installed_dir().map(PathBuf::from).or_else(|| std::env::current_exe().ok()?.parent().map(Path::to_path_buf));
    emit(&app, 5.0, "prepare");
    kill_running();

    emit(&app, 30.0, "shortcuts");
    for folder in shortcut_dirs(true, true) {
        let _ = fs::remove_file(folder.join(format!("{SHORTCUT}.lnk")));
    }
    pause(300);

    emit(&app, 55.0, "register");
    let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(UNINSTALL_KEY);
    // "start with Windows" entry written by the app itself
    if let Ok(run) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Run", winreg::enums::KEY_SET_VALUE) {
        let _ = run.delete_value("Muthakir");
    }
    pause(300);

    emit(&app, 75.0, "files");
    if let Some(dir) = &dir {
        if let Ok(rd) = fs::read_dir(dir) {
            for e in rd.flatten() {
                if e.file_name() != UNINSTALL_EXE {
                    let p = e.path();
                    let _ = if p.is_dir() { fs::remove_dir_all(&p) } else { fs::remove_file(&p) };
                }
            }
        }
    }
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from);
    if !keep_data {
        kill_running(); // in case a copy was started again meanwhile
        if let Some(r) = &roaming {
            remove_dir_retry(&r.join("com.muthakir.app"));
        }
    }
    remove_dir_retry(&local_appdata().join("com.muthakir.app"));
    pause(400);

    // the running uninstaller (and the setup webview cache) are removed after exit
    let mut cleanup = String::from("ping 127.0.0.1 -n 3 > nul");
    if let Some(dir) = &dir {
        cleanup += &format!(" & rmdir /s /q \"{}\"", dir.display());
    }
    cleanup += &format!(" & rmdir /s /q \"{}\"", local_appdata().join("com.muthakir.setup").display());
    let _ = Command::new("cmd").arg("/C").raw_arg(cleanup).creation_flags(NO_WINDOW).spawn();

    emit(&app, 100.0, "done");
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                pause(4000);
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.show();
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![info, pick_dir, install, launch, uninstall])
        .run(tauri::generate_context!())
        .expect("error while running setup");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arabic_shortcut_name_and_target() {
        let dir = std::env::temp_dir().join("مُذاكِر-اختبار-lnk");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let target = std::env::current_exe().unwrap();
        let lnk = dir.join(format!("{SHORTCUT}.lnk"));
        create_shortcut(&lnk, &target, &dir, &target).unwrap();
        let bytes = fs::read(&lnk).expect("shortcut file written under its Arabic name");
        assert_eq!(&bytes[..4], &[0x4C, 0, 0, 0], "valid .lnk header");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn known_folders_resolve() {
        let d = shortcut_dirs(true, true);
        assert_eq!(d.len(), 2);
        assert!(d.iter().all(|p| p.is_dir()), "{d:?}");
    }
}
