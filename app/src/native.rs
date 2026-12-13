//! Android side of the things Windows does differently: picking and saving files, opening them
//! in other apps, notifications that fire while the app is closed, and installing an update.
//! The other half is NativePlugin.kt in gen/android.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};

type R<T> = Result<T, String>;

struct Native(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("native")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.muthakir.app", "NativePlugin")?;
            app.manage(Native(handle));
            Ok(())
        })
        .build()
}

/// Never call this from the main thread (non-async commands): the answer arrives on it.
fn call<T: DeserializeOwned>(app: &AppHandle, cmd: &str, args: Value) -> R<T> {
    app.state::<Native>().0.run_mobile_plugin(cmd, args).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct Paths {
    paths: Vec<PathBuf>,
}
#[derive(Deserialize)]
struct Done {
    #[serde(default)]
    ok: bool,
}
#[derive(Deserialize)]
struct Name {
    #[serde(default)]
    name: String,
}

fn mime(name: &str) -> &'static str {
    match Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "mp4" => "video/mp4",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "txt" | "md" => "text/plain",
        "apk" => "application/vnd.android.package-archive",
        _ => "application/octet-stream",
    }
}

/// The system's file picker. Chosen files are copied into the cache under their real names.
pub fn pick(app: &AppHandle, exts: &[&str], multiple: bool) -> R<Vec<PathBuf>> {
    let mut mimes: Vec<&str> = exts.iter().map(|e| mime(&format!("x.{e}"))).collect();
    if mimes.iter().all(|m| m.starts_with("image/") || *m == "application/octet-stream") && exts.contains(&"png") {
        mimes = vec!["image/*"];
    } else if exts.is_empty() || mimes.contains(&"application/octet-stream") || exts.contains(&"mp4") {
        mimes = vec!["*/*"];
    }
    call::<Paths>(app, "pickFiles", json!({ "mimes": mimes, "multiple": multiple })).map(|p| p.paths)
}

/// Lets the student choose where to keep a file the app made. None = cancelled.
pub fn save(app: &AppHandle, path: &Path, name: &str) -> R<Option<String>> {
    let r: Name = call(app, "saveFile", json!({ "path": path, "name": name, "mime": mime(name) }))?;
    Ok((!r.name.is_empty()).then_some(r.name))
}

pub fn open(app: &AppHandle, path: &str) -> R<()> {
    let d: Done = call(app, "openFile", json!({ "path": path, "mime": mime(path) }))?;
    if d.ok { Ok(()) } else { Err("no app can open this file".into()) }
}

pub fn install(app: &AppHandle, apk: &Path) -> R<()> {
    let d: Done = call(app, "installApk", json!({ "path": apk }))?;
    if d.ok { Ok(()) } else { Err("permission needed".into()) }
}

pub fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = call::<Done>(app, "notify", json!({ "title": title, "body": body }));
}

#[derive(Serialize)]
pub struct Planned {
    pub id: i32,
    pub at: i64,
    pub title: String,
    pub body: String,
    /// rings like an alarm instead of a quiet notification
    pub ring: bool,
    /// what tapping it opens (see reminders::Reminder::open)
    pub open: String,
}

/// Replaces every planned reminder (they fire even when the app is closed).
pub fn plan(app: &AppHandle, items: &[Planned]) {
    let _ = call::<Done>(app, "plan", json!({ "items": items }));
}

/// The focus timer's alarm; `None` cancels it.
pub fn timer(app: &AppHandle, item: Option<Planned>) {
    let _ = call::<Done>(app, "timer", json!({ "item": item }));
}

#[derive(Deserialize)]
struct Target {
    target: String,
}

/// Where the reminder the user just tapped points, once.
pub fn take_open(app: &AppHandle) -> String {
    call::<Target>(app, "takeOpen", json!({})).map(|t| t.target).unwrap_or_default()
}

/// Files another app shared with us since the last call.
pub fn take_shared(app: &AppHandle) -> Vec<PathBuf> {
    call::<Paths>(app, "takeShared", json!({})).map(|p| p.paths).unwrap_or_default()
}

/// Colour behind the phone's status and navigation bars (follows the theme).
pub fn bars(app: &AppHandle, color: &str, light: bool) {
    let _ = call::<Done>(app, "bars", json!({ "color": color, "light": light }));
}

pub fn model(app: &AppHandle) -> String {
    call::<Name>(app, "model", json!({})).map(|n| n.name).unwrap_or_default()
}
