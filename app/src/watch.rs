//! Watches a folder (Downloads by default). When a new study file finishes
//! downloading, the UI is told so it can ask which subject it belongs to.

use notify::event::{EventKind, ModifyKind};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NewFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub kind: String,
}

const EXTS: [&str; 19] = ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "txt", "md", "png", "jpg", "jpeg", "webp", "heic", "mp3", "m4a", "mp4", "zip", "rar"];
const TEMP: [&str; 6] = ["crdownload", "part", "partial", "tmp", "download", "opdownload"];

#[derive(Default)]
pub struct WatchState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    /// recently announced paths (a download fires several events)
    seen: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

fn wanted(p: &Path) -> bool {
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if name.starts_with('.') || name.starts_with("~$") {
        return false;
    }
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    !TEMP.contains(&ext.as_str()) && EXTS.contains(&ext.as_str())
}

/// Waits until the file stops growing (browsers write in chunks), max ~10 minutes.
fn wait_stable(p: &Path) -> Option<u64> {
    let mut last = u64::MAX;
    let mut same = 0;
    for _ in 0..750 {
        std::thread::sleep(Duration::from_millis(800));
        let size = std::fs::metadata(p).ok()?.len();
        if size == last && size > 0 {
            same += 1;
            if same >= 2 {
                // a file still being written is usually locked on Windows
                // (read-only files can't be opened for writing: accept them after a while)
                if same >= 6 || std::fs::OpenOptions::new().read(true).write(true).open(p).is_ok() {
                    return Some(size);
                }
            }
        } else {
            same = 0;
        }
        last = size;
    }
    None
}

impl WatchState {
    pub fn stop(&self) {
        *self.watcher.lock().unwrap() = None;
    }

    pub fn start(&self, app: &AppHandle, folder: &Path, kind_of: fn(&str) -> &'static str) -> Result<(), String> {
        self.stop();
        if !folder.is_dir() {
            return Err(format!("{} not found", folder.display()));
        }
        let (tx, rx) = std::sync::mpsc::channel::<notify::Result<notify::Event>>();
        let mut w = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
        w.watch(folder, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        *self.watcher.lock().unwrap() = Some(w);
        let seen = self.seen.clone();
        let app = app.clone();
        std::thread::spawn(move || {
            // the loop ends when the watcher (and with it the sender) is dropped
            for ev in rx.into_iter().flatten() {
                if !matches!(ev.kind, EventKind::Create(_) | EventKind::Modify(ModifyKind::Name(_))) {
                    continue;
                }
                for p in ev.paths.into_iter().filter(|p| wanted(p)) {
                    {
                        let mut s = seen.lock().unwrap();
                        s.retain(|_, t| t.elapsed() < Duration::from_secs(120));
                        if s.contains_key(&p) {
                            continue;
                        }
                        s.insert(p.clone(), Instant::now());
                    }
                    let app = app.clone();
                    std::thread::spawn(move || {
                        let Some(size) = wait_stable(&p) else { return };
                        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
                        let nf = NewFile { path: p.to_string_lossy().into_owned(), kind: kind_of(&name).into(), name, size };
                        let _ = app.emit("watch-file", nf.clone());
                        // not looking at the app? also show a Windows notification
                        let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
                        if !focused {
                            use tauri_plugin_notification::NotificationExt;
                            let _ = app.notification().builder().title("مُذاكِر — ملف جديد").body(format!("{} — لأي مادة تريد تنقله؟", nf.name)).show();
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational));
                            }
                        }
                    });
                }
            }
        });
        Ok(())
    }
}
