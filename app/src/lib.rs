//! Muthakir: the store and every command the UI calls. Windows and Android share all of it;
//! the few things the systems do differently are marked `cfg(desktop)` / `cfg(mobile)`.

mod backup;
mod focus;
mod index;
mod office;
mod model;
#[cfg(mobile)]
mod native;
mod pdftools;
mod reminders;
mod schedule;
mod search;
mod sync;
mod update;
#[cfg(desktop)]
mod watch;
mod wifi;

use base64::Engine;
use index::Index;
use model::*;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

struct Store {
    data: Mutex<Data>,
    dir: PathBuf,
    file: PathBuf,
    library: PathBuf,
    index: Arc<Index>,
}

type R<T> = Result<T, String>;

fn now_ms() -> i64 {
    chrono::Local::now().timestamp_millis()
}

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..12].to_string()
}

impl Store {
    fn load(dir: &Path) -> Self {
        let file = dir.join("data.json");
        let library = dir.join("library");
        let _ = fs::create_dir_all(&library);
        let mut data = fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str::<Data>(&s).ok())
            .unwrap_or_else(|| {
                // keep a copy of an unreadable file instead of silently losing it
                if file.exists() {
                    let _ = fs::copy(&file, dir.join(format!("data.broken-{}.json", now_ms())));
                }
                // fall back to the newest daily snapshot rather than starting empty
                backup::newest_valid(dir).unwrap_or(Data { version: 1, ..Default::default() })
            });
        // files whose folder moved (app data relocated / restored elsewhere) get re-pointed
        backup::relink(&mut data, &library);
        // v1 → v2: lectures only had a done flag
        for l in &mut data.lectures {
            if !STATUSES.contains(&l.status.as_str()) {
                l.status = if l.done { "mastered" } else { "new" }.into();
            }
        }
        data.version = 2;
        let migrated = ensure_semester(&mut data);
        let _ = backup::daily_snapshot(dir, &data);
        let store = Self { data: Mutex::new(data), dir: dir.to_path_buf(), file, library, index: Arc::new(Index::new(dir.join("index"))) };
        if migrated {
            // persist new ids right away so they stay stable across launches
            let _ = store.save(&store.data.lock().unwrap());
        }
        store
    }

    /// Atomic save: write to a temp file, then rename over the old one.
    /// Also keeps one snapshot per day (a no-op after the first save of the day).
    fn save(&self, data: &Data) -> R<()> {
        let json = serde_json::to_vec(data).map_err(|e| e.to_string())?;
        let tmp = self.file.with_extension("json.tmp");
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &self.file).map_err(|e| e.to_string())?;
        let _ = backup::daily_snapshot(&self.dir, data);
        Ok(())
    }

    fn mutate<T>(&self, f: impl FnOnce(&mut Data) -> R<T>) -> R<T> {
        let mut d = self.data.lock().unwrap();
        let out = f(&mut d)?;
        self.save(&d)?;
        Ok(out)
    }

    /// One folder per lecture: library/<subject>/<lecture> (or _general for subject files);
    /// past-exam questions live in library/<subject>/_questions/<question>.
    fn target_dir(&self, t: &Target) -> PathBuf {
        let s = self.library.join(&t.subject_id);
        match (&t.question_id, &t.lecture_id) {
            (Some(q), _) => s.join("_questions").join(q),
            (None, Some(l)) => s.join(l),
            (None, None) => s.join("_general"),
        }
    }
}

/// The newest semester that isn't archived (where new subjects go).
fn current_semester(d: &Data) -> String {
    d.semesters.iter().rev().find(|m| !m.archived).or(d.semesters.last()).map(|m| m.id.clone()).unwrap_or_default()
}

/// Older data has no semesters: put every subject into one "current semester".
fn ensure_semester(d: &mut Data) -> bool {
    let mut changed = false;
    if d.semesters.is_empty() {
        let name = if d.settings.lang == "en" { "Current semester" } else { "الفصل الحالي" };
        d.semesters.push(Semester { id: new_id(), name: name.into(), archived: false, created: now_ms(), stage: d.settings.stage.min(6), ministerial: false });
        changed = true;
    }
    let cur = current_semester(d);
    let ids: Vec<String> = d.semesters.iter().map(|m| m.id.clone()).collect();
    for s in d.subjects.iter_mut().filter(|s| !ids.contains(&s.semester_id)) {
        s.semester_id = cur.clone();
        changed = true;
    }
    changed
}

/// The file list a target points to (lecture, subject, or question / solution).
fn files_mut<'a>(d: &'a mut Data, t: &Target) -> R<&'a mut Vec<FileItem>> {
    if let Some(qid) = &t.question_id {
        let q = d.questions.iter_mut().find(|q| &q.id == qid).ok_or("question not found")?;
        return Ok(if t.solution { &mut q.solutions } else { &mut q.files });
    }
    Ok(match &t.lecture_id {
        Some(lid) => &mut d.lectures.iter_mut().find(|l| &l.id == lid).ok_or("lecture not found")?.files,
        None => &mut d.subjects.iter_mut().find(|s| s.id == t.subject_id).ok_or("subject not found")?.files,
    })
}

/// Every file in the library (for indexing).
fn all_files(d: &Data) -> Vec<FileItem> {
    d.subjects
        .iter()
        .flat_map(|s| s.files.clone())
        .chain(d.lectures.iter().flat_map(|l| l.files.clone()))
        .chain(d.questions.iter().flat_map(|q| q.files.iter().chain(q.solutions.iter()).cloned()))
        .collect()
}

fn file_kind(name: &str) -> &'static str {
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "pdf" => "pdf",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "heic" | "avif" => "image",
        "doc" | "docx" | "odt" | "rtf" | "txt" | "md" => "doc",
        "ppt" | "pptx" | "odp" | "key" => "slides",
        "xls" | "xlsx" | "csv" | "ods" => "sheet",
        "mp4" | "mkv" | "mov" | "avi" => "video",
        "mp3" | "wav" | "m4a" | "ogg" | "aac" | "opus" | "weba" | "webm" | "amr" => "audio",
        "zip" | "rar" | "7z" => "archive",
        _ => "other",
    }
}

fn push_files(store: &Store, target: &Target, items: Vec<FileItem>) -> R<()> {
    store.mutate(|d| {
        files_mut(d, target)?.extend(items);
        Ok(())
    })
}

/// Index new documents in the background and tell the UI when they become searchable.
fn index_in_background(app: &AppHandle, store: &Store, items: &[FileItem]) {
    let files: Vec<(String, String)> = items.iter().filter(|f| index::indexable(&f.name)).map(|f| (f.id.clone(), f.path.clone())).collect();
    if files.is_empty() {
        return;
    }
    let idx = store.index.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        idx.ensure_all(files, |done, total| {
            let _ = app.emit("index-progress", (done, total));
        });
        let _ = app.emit("indexed", ());
    });
}

fn import_into(app: &AppHandle, store: &Store, target: &Target, paths: Vec<PathBuf>) -> R<Vec<FileItem>> {
    let dest_dir = store.target_dir(target);
    fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for src in paths.into_iter().filter(|p| p.is_file()) {
        let name = src.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
        let id = new_id();
        let mut dest = dest_dir.join(&name);
        if dest.exists() {
            dest = dest_dir.join(format!("{}_{name}", &id[..6]));
        }
        let size = fs::copy(&src, &dest).map_err(|e| format!("{name}: {e}"))?;
        items.push(FileItem { id, kind: file_kind(&name).into(), name, path: dest.to_string_lossy().into_owned(), size, added: now_ms() });
    }
    push_files(store, target, items.clone())?;
    index_in_background(app, store, &items);
    Ok(items)
}

fn sanitize(name: &str) -> String {
    name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '-' } else { c }).collect()
}

/// The system's "open file" window. Empty = cancelled.
fn choose(app: &AppHandle, label: &str, exts: &[&str], multiple: bool) -> R<Vec<PathBuf>> {
    #[cfg(mobile)]
    {
        let _ = label;
        native::pick(app, exts, multiple)
    }
    #[cfg(desktop)]
    {
        let mut d = app.dialog().file();
        if !exts.is_empty() {
            d = d.add_filter(label, exts);
        }
        if multiple {
            d = d.add_filter("All", &["*"]);
        }
        let picked = if multiple { d.blocking_pick_files() } else { d.blocking_pick_file().map(|p| vec![p]) };
        Ok(picked.unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect())
    }
}

/// Asks where to save, then lets `write` produce the file. None = cancelled.
fn save_as(app: &AppHandle, name: &str, label: &str, ext: &str, write: impl FnOnce(&Path) -> R<()>) -> R<Option<String>> {
    #[cfg(mobile)]
    {
        let _ = (label, ext);
        let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("out");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let tmp = dir.join(sanitize(name));
        write(&tmp)?;
        let r = native::save(app, &tmp, name);
        let _ = fs::remove_file(&tmp);
        r
    }
    #[cfg(desktop)]
    {
        let Some(dest) = app.dialog().file().set_file_name(name).add_filter(label, &[ext]).blocking_save_file() else {
            return Ok(None);
        };
        let dest = dest.into_path().map_err(|e| e.to_string())?;
        write(&dest)?;
        Ok(Some(dest.to_string_lossy().into_owned()))
    }
}

// ───────────────────────── commands ─────────────────────────

#[tauri::command]
fn get_state(store: State<Store>) -> Data {
    store.data.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(store: State<Store>, settings: Settings) -> R<()> {
    store.mutate(|d| {
        d.settings = settings;
        Ok(())
    })
}

#[tauri::command]
fn upsert_subject(store: State<Store>, mut subject: Subject) -> R<Subject> {
    store.mutate(|d| {
        if let Some(s) = d.subjects.iter_mut().find(|s| s.id == subject.id && !subject.id.is_empty()) {
            s.name = subject.name;
            s.code = subject.code;
            s.color = subject.color;
            s.icon = subject.icon;
            return Ok(s.clone());
        }
        subject.id = new_id();
        subject.created = now_ms();
        subject.files.clear();
        if !d.semesters.iter().any(|m| m.id == subject.semester_id) {
            subject.semester_id = current_semester(d);
        }
        d.subjects.push(subject.clone());
        Ok(subject)
    })
}

#[tauri::command]
fn delete_subject(store: State<Store>, id: String) -> R<()> {
    let file_ids = store.mutate(|d| {
        let mut ids: Vec<String> = d.subjects.iter().filter(|s| s.id == id).flat_map(|s| s.files.iter().map(|f| f.id.clone())).collect();
        ids.extend(d.lectures.iter().filter(|l| l.subject_id == id).flat_map(|l| l.files.iter().map(|f| f.id.clone())));
        ids.extend(d.questions.iter().filter(|q| q.subject_id == id).flat_map(|q| q.files.iter().chain(q.solutions.iter()).map(|f| f.id.clone())));
        d.subjects.retain(|s| s.id != id);
        d.lectures.retain(|l| l.subject_id != id);
        d.exams.retain(|e| e.subject_id != id);
        d.cheats.retain(|c| c.subject_id != id);
        d.questions.retain(|q| q.subject_id != id);
        d.focus.retain(|f| f.subject_id != id);
        d.plan.retain(|p| p.subject_id != id);
        d.classes.retain(|c| c.subject_id != id);
        d.annotations.retain(|a| !ids.contains(&a.file_id));
        Ok(ids)
    })?;
    for f in file_ids {
        store.index.remove(&f);
    }
    let _ = fs::remove_dir_all(store.library.join(&id));
    Ok(())
}

#[tauri::command]
fn upsert_lecture(store: State<Store>, mut lecture: Lecture) -> R<Lecture> {
    if !STATUSES.contains(&lecture.status.as_str()) {
        lecture.status = if lecture.done { "mastered" } else { "new" }.into();
    }
    lecture.done = lecture.status == "mastered";
    store.mutate(|d| {
        if let Some(l) = d.lectures.iter_mut().find(|l| l.id == lecture.id && !lecture.id.is_empty()) {
            // files and links are managed by their own commands
            lecture.files = std::mem::take(&mut l.files);
            lecture.links = std::mem::take(&mut l.links);
            lecture.created = l.created;
            *l = lecture.clone();
            return Ok(lecture);
        }
        if lecture.number == 0 {
            lecture.number = d.lectures.iter().filter(|l| l.subject_id == lecture.subject_id).map(|l| l.number).max().unwrap_or(0) + 1;
        }
        lecture.id = new_id();
        lecture.created = now_ms();
        lecture.files.clear();
        lecture.links.clear();
        d.lectures.push(lecture.clone());
        Ok(lecture)
    })
}

#[tauri::command]
fn delete_lecture(store: State<Store>, id: String) -> R<()> {
    let l = store.mutate(|d| {
        let pos = d.lectures.iter().position(|l| l.id == id).ok_or("lecture not found")?;
        let l = d.lectures.remove(pos);
        d.cheats.retain(|c| c.lecture_id != id);
        for q in &mut d.questions {
            q.lecture_ids.retain(|x| x != &id);
        }
        d.annotations.retain(|a| !l.files.iter().any(|f| f.id == a.file_id));
        Ok(l)
    })?;
    for f in &l.files {
        store.index.remove(&f.id);
        let _ = fs::remove_file(&f.path);
    }
    let _ = fs::remove_dir_all(store.library.join(&l.subject_id).join(&l.id));
    Ok(())
}

#[tauri::command]
async fn pick_files(app: AppHandle, store: State<'_, Store>, target: Target) -> R<Vec<FileItem>> {
    let paths = choose(&app, "Study files", &["pdf", "png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "txt", "md", "mp4", "mp3", "m4a", "wav", "ogg", "opus", "zip", "rar"], true)?;
    import_into(&app, &store, &target, paths)
}

#[tauri::command]
async fn import_paths(app: AppHandle, store: State<'_, Store>, target: Target, paths: Vec<String>) -> R<Vec<FileItem>> {
    import_into(&app, &store, &target, paths.into_iter().map(PathBuf::from).collect())
}

/// Saves bytes produced in the UI (voice recordings, pasted screenshots).
#[tauri::command]
async fn save_bytes(store: State<'_, Store>, target: Target, name: String, data: String) -> R<FileItem> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    let dir = store.target_dir(&target);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = sanitize(&name);
    let mut dest = dir.join(&name);
    let id = new_id();
    if dest.exists() {
        dest = dir.join(format!("{}_{name}", &id[..6]));
    }
    fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    let item = FileItem { id, kind: file_kind(&name).into(), name, path: dest.to_string_lossy().into_owned(), size: bytes.len() as u64, added: now_ms() };
    push_files(&store, &target, vec![item.clone()])?;
    Ok(item)
}

#[tauri::command]
fn rename_file(store: State<Store>, target: Target, file_id: String, name: String) -> R<()> {
    store.mutate(|d| {
        let f = files_mut(d, &target)?.iter_mut().find(|f| f.id == file_id).ok_or("file not found")?;
        f.name = name;
        Ok(())
    })
}

#[tauri::command]
fn remove_file(store: State<Store>, target: Target, file_id: String) -> R<()> {
    let removed = store.mutate(|d| {
        let list = files_mut(d, &target)?;
        let pos = list.iter().position(|f| f.id == file_id).ok_or("file not found")?;
        let f = list.remove(pos);
        d.annotations.retain(|a| a.file_id != f.id);
        d.reading.remove(&f.id);
        Ok(f)
    })?;
    store.index.remove(&removed.id);
    let _ = fs::remove_file(removed.path);
    Ok(())
}

/// Folder of a lecture (created on demand) so it can be opened in Explorer.
#[tauri::command]
fn target_dir(store: State<Store>, target: Target) -> R<String> {
    let dir = store.target_dir(&target);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

fn youtube_title(url: &str) -> Option<String> {
    if !(url.contains("youtube.com") || url.contains("youtu.be")) {
        return None;
    }
    let api = format!("https://www.youtube.com/oembed?format=json&url={}", url.replace('&', "%26"));
    let v: serde_json::Value = ureq::get(&api).timeout(std::time::Duration::from_secs(5)).call().ok()?.into_json().ok()?;
    v.get("title")?.as_str().map(str::to_string)
}

/// Name of a YouTube video (shown in the list beside the player).
#[tauri::command]
async fn yt_title(id: String) -> R<String> {
    if id.len() != 11 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("invalid video".into());
    }
    youtube_title(&format!("https://www.youtube.com/watch?v={id}")).ok_or_else(|| "not found".into())
}

/// Channel id ("UC…") behind a youtube.com/@name address.
#[tauri::command]
async fn yt_channel(url: String) -> R<String> {
    let rest = url.split_once("youtube.com/").filter(|(a, _)| matches!(*a, "https://" | "http://" | "https://www." | "http://www." | "https://m.")).ok_or("not a YouTube channel")?.1;
    let name = rest.split(['?', '#']).next().unwrap_or_default().trim_end_matches('/');
    let page = ureq::get(&format!("https://www.youtube.com/{name}"))
        .set("Accept-Language", "en")
        .timeout(std::time::Duration::from_secs(12))
        .call()
        .map_err(|e| e.to_string())?
        .into_string()
        .map_err(|e| e.to_string())?;
    channel_id(&page).ok_or_else(|| "channel not found".into())
}

fn channel_id(page: &str) -> Option<String> {
    ["\"externalId\":\"", "youtube.com/channel/"].iter().find_map(|mark| {
        let id: String = page.split(mark).nth(1)?.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
        (id.len() == 24 && id.starts_with("UC")).then_some(id)
    })
}

#[tauri::command]
async fn add_link(store: State<'_, Store>, lecture_id: Option<String>, subject_id: Option<String>, url: String, title: String) -> R<Link> {
    let mut url = url.trim().to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        url = format!("https://{url}");
    }
    let title = if title.trim().is_empty() { youtube_title(&url).unwrap_or_else(|| url.clone()) } else { title.trim().to_string() };
    let link = Link { id: new_id(), title, url, added: now_ms() };
    let out = link.clone();
    store.mutate(|d| {
        // a link belongs to one lecture, or to the subject as a whole
        match (&lecture_id, &subject_id) {
            (Some(lid), _) => d.lectures.iter_mut().find(|l| &l.id == lid).ok_or("lecture not found")?.links.push(link),
            (None, Some(sid)) => d.subjects.iter_mut().find(|s| &s.id == sid).ok_or("subject not found")?.links.push(link),
            (None, None) => return Err("no lecture or subject".into()),
        }
        Ok(())
    })?;
    Ok(out)
}

#[tauri::command]
fn remove_link(store: State<Store>, lecture_id: Option<String>, subject_id: Option<String>, link_id: String) -> R<()> {
    store.mutate(|d| {
        match (&lecture_id, &subject_id) {
            (Some(lid), _) => d.lectures.iter_mut().find(|l| &l.id == lid).ok_or("lecture not found")?.links.retain(|k| k.id != link_id),
            (None, Some(sid)) => d.subjects.iter_mut().find(|s| &s.id == sid).ok_or("subject not found")?.links.retain(|k| k.id != link_id),
            (None, None) => return Err("no lecture or subject".into()),
        }
        // what was written and remembered on a YouTube link goes with it
        let mine = |id: &str| id.split(':').next() == Some(link_id.as_str());
        d.video_notes.retain(|n| !mine(&n.file_id));
        d.progress.retain(|id, _| !mine(id));
        Ok(())
    })
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> R<()> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("invalid url".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_file(app: AppHandle, path: String) -> R<()> {
    #[cfg(mobile)]
    return native::open(&app, &path);
    #[cfg(desktop)]
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(mobile)]
#[tauri::command]
async fn reveal_file(app: AppHandle, path: String) -> R<()> {
    native::open(&app, &path)
}

#[cfg(desktop)]
#[tauri::command]
fn reveal_file(path: String) -> R<()> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("explorer").raw_arg(format!("/select,\"{path}\"")).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn upsert_exam(store: State<Store>, mut exam: Exam) -> R<Exam> {
    if schedule::parse_at(&exam.at).is_none() {
        return Err("invalid date".into());
    }
    store.mutate(|d| {
        if let Some(e) = d.exams.iter_mut().find(|e| e.id == exam.id && !exam.id.is_empty()) {
            *e = exam.clone();
            return Ok(exam);
        }
        exam.id = new_id();
        d.exams.push(exam.clone());
        Ok(exam)
    })
}

#[tauri::command]
fn delete_exam(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.exams.retain(|e| e.id != id);
        Ok(())
    })
}

#[tauri::command]
fn get_schedule(store: State<Store>) -> R<Vec<Day>> {
    let mut d = store.data.lock().unwrap();
    if schedule::ensure(&mut d) {
        store.save(&d)?;
    }
    Ok(schedule::days(&d))
}

#[tauri::command]
fn schedule_status(store: State<Store>) -> ScheduleStatus {
    schedule::status(&store.data.lock().unwrap())
}

/// "I missed a day": move everything not done yet onto the days ahead.
#[tauri::command]
fn redistribute(store: State<Store>) -> R<()> {
    store.mutate(|d| {
        schedule::replan(d);
        schedule::drop_missed(d);
        Ok(())
    })
}

#[tauri::command]
fn save_tracking(store: State<Store>, subject_id: String, tracking: Tracking) -> R<()> {
    store.mutate(|d| {
        d.subjects.iter_mut().find(|s| s.id == subject_id).ok_or("subject not found")?.tracking = tracking;
        Ok(())
    })
}

// ───────── weekly timetable & attendance ─────────

#[tauri::command]
fn upsert_class(store: State<Store>, mut slot: ClassSlot) -> R<ClassSlot> {
    let (Some(a), Some(b)) = (reminders::hm(&slot.start), reminders::hm(&slot.end)) else { return Err("invalid time".into()) };
    if b <= a || slot.weekday > 6 {
        return Err("invalid time".into());
    }
    store.mutate(|d| {
        if let Some(c) = d.classes.iter_mut().find(|c| c.id == slot.id && !slot.id.is_empty()) {
            slot.created = c.created;
            *c = slot.clone();
            return Ok(slot);
        }
        slot.id = new_id();
        slot.created = now_ms();
        d.classes.push(slot.clone());
        Ok(slot)
    })
}

#[tauri::command]
fn delete_class(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.classes.retain(|c| c.id != id);
        Ok(())
    })
}

/// Marks a class as attended / missed / cancelled ("" clears it). A missed class
/// becomes an absence in the subject's tracking, so the warning counter stays right.
#[tauri::command]
fn set_attendance(store: State<Store>, date: String, slot_id: String, value: String) -> R<()> {
    store.mutate(|d| {
        let sid = d.classes.iter().find(|c| c.id == slot_id).map(|c| c.subject_id.clone()).ok_or("class not found")?;
        let key = format!("{date}|{slot_id}");
        let abs_id = format!("att-{date}-{slot_id}");
        if value.is_empty() {
            d.attendance.remove(&key);
        } else {
            d.attendance.insert(key, value.clone());
        }
        let ar = d.settings.lang != "en";
        let s = d.subjects.iter_mut().find(|s| s.id == sid).ok_or("subject not found")?;
        s.tracking.absences.retain(|a| a.id != abs_id);
        if value == "absent" {
            let note = if ar { "من الجدول الأسبوعي" } else { "from the timetable" };
            s.tracking.absences.push(Absence { id: abs_id, date, note: note.into(), excused: false });
        }
        Ok(())
    })
}

// ───────── semesters & GPA ─────────

#[tauri::command]
fn upsert_semester(store: State<Store>, mut semester: Semester, archive_others: bool) -> R<Semester> {
    store.mutate(|d| {
        if let Some(m) = d.semesters.iter_mut().find(|m| m.id == semester.id && !semester.id.is_empty()) {
            m.name = semester.name.clone();
            m.archived = semester.archived;
            m.stage = semester.stage.min(6);
            m.ministerial = semester.ministerial;
            return Ok(m.clone());
        }
        if archive_others {
            d.semesters.iter_mut().for_each(|m| m.archived = true);
        }
        semester.id = new_id();
        semester.created = now_ms();
        semester.archived = false;
        d.semesters.push(semester.clone());
        Ok(semester)
    })
}

#[tauri::command]
fn delete_semester(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        if d.subjects.iter().any(|s| s.semester_id == id) {
            return Err("semester has subjects".into());
        }
        d.semesters.retain(|m| m.id != id);
        ensure_semester(d);
        Ok(())
    })
}

#[tauri::command]
fn set_subject_grade(store: State<Store>, subject_id: String, semester_id: String, credits: f64, final_grade: Option<f64>, marks: Option<model::Marks>) -> R<()> {
    store.mutate(|d| {
        if !d.semesters.iter().any(|m| m.id == semester_id) {
            return Err("semester not found".into());
        }
        let s = d.subjects.iter_mut().find(|s| s.id == subject_id).ok_or("subject not found")?;
        s.semester_id = semester_id;
        s.credits = credits.clamp(0.0, 30.0);
        s.final_grade = final_grade.map(|g| g.clamp(0.0, 100.0));
        if let Some(m) = marks {
            let c = |v: Option<f64>| v.map(|x| x.clamp(0.0, 100.0));
            s.marks = model::Marks { coursework: c(m.coursework), exam: c(m.exam), t1a: c(m.t1a), t1b: c(m.t1b), mid: c(m.mid), t2a: c(m.t2a), t2b: c(m.t2b), ..m };
        }
        Ok(())
    })
}

// ───────── tray, autostart, reminders ─────────

static START_HIDDEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[cfg(desktop)]
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// Started by Windows at sign-in → stay in the tray instead of opening the window.
#[tauri::command]
fn startup_hidden() -> bool {
    START_HIDDEN.load(std::sync::atomic::Ordering::Relaxed)
}

#[cfg(mobile)]
#[tauri::command]
fn autostart_get() -> bool {
    false
}
#[cfg(mobile)]
#[tauri::command]
fn autostart_set(enabled: bool) -> R<bool> {
    Ok(enabled && false)
}

#[cfg(desktop)]
#[tauri::command]
fn autostart_get() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(RUN_KEY)
        .and_then(|k| k.get_value::<String, _>("Muthakir"))
        .is_ok()
}

#[cfg(desktop)]
#[tauri::command]
fn autostart_set(enabled: bool) -> R<bool> {
    let (key, _) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(RUN_KEY).map_err(|e| e.to_string())?;
    if enabled {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        key.set_value("Muthakir", &format!("\"{}\" --minimized", exe.display())).map_err(|e| e.to_string())?;
    } else {
        let _ = key.delete_value("Muthakir");
    }
    Ok(autostart_get())
}

#[cfg(desktop)]
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    #[cfg(mobile)]
    native::notify(app, title, body);
    #[cfg(desktop)]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

#[tauri::command]
async fn test_notification(app: AppHandle, title: String, body: String) {
    notify(&app, &title, &body);
}

#[cfg(desktop)]
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let ar = app.state::<Store>().data.lock().unwrap().settings.lang != "en";
    let open = MenuItem::with_id(app, "open", if ar { "فتح مُذاكِر" } else { "Open Muthakir" }, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", if ar { "خروج نهائي" } else { "Quit" }, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &sep, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip(if ar { "مُذاكِر — التذكيرات شغالة" } else { "Muthakir — reminders on" })
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Rings an alarm: Windows notification, the window comes forward (even from the tray),
/// and the UI shows the ringing screen with sound.
fn fire_alarm(app: &AppHandle, r: &reminders::Reminder) {
    #[cfg(desktop)]
    {
        notify(app, &r.title, &r.body);
        show_main(app);
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
        }
    }
    let _ = app.emit("alarm", r);
}

/// Bumped on every schedule/cancel, so only the newest timer alarm may ring.
static ALARM_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// The focus timer (or a snooze) asks for an alarm at `at_ms`. Kept in Rust so it rings on
/// time even while the window is hidden and its page timers are throttled.
#[tauri::command]
async fn alarm_schedule(app: AppHandle, at_ms: i64, kind: String, title: String, body: String, subject_id: Option<String>) -> u64 {
    use std::sync::atomic::Ordering;
    let gen = ALARM_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    #[cfg(mobile)] // rings even if the phone closed the app meanwhile
    native::timer(&app, Some(native::Planned { id: 1, at: at_ms, title: title.clone(), body: body.clone(), ring: true, open: "focus".into() }));
    std::thread::spawn(move || {
        loop {
            if ALARM_GEN.load(Ordering::SeqCst) != gen {
                return; // cancelled or replaced
            }
            let left = at_ms - now_ms();
            if left <= 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(left.clamp(50, 500) as u64));
        }
        let r = reminders::Reminder { key: format!("timer|{gen}"), kind, title, body, subject_id: subject_id.unwrap_or_default(), open: String::new() };
        fire_alarm(&app, &r);
    });
    gen
}

#[tauri::command]
async fn alarm_cancel(app: AppHandle) {
    ALARM_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    #[cfg(mobile)]
    native::timer(&app, None);
    #[cfg(desktop)]
    let _ = app;
}

/// Keeps a copy of the timetable photo in the data folder ("" clears it).
#[tauri::command]
fn set_timetable_image(store: State<Store>, path: String) -> R<String> {
    let old = store.data.lock().unwrap().timetable_image.clone();
    let mut new = String::new();
    if !path.is_empty() {
        let src = PathBuf::from(&path);
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("png").to_ascii_lowercase();
        if file_kind(&format!("x.{ext}")) != "image" {
            return Err("not an image".into());
        }
        // a new name each time so the page never shows a cached old picture
        let dest = store.dir.join(format!("timetable-{}.{ext}", now_ms()));
        fs::copy(&src, &dest).map_err(|e| e.to_string())?;
        new = dest.to_string_lossy().into_owned();
    }
    store.mutate(|d| {
        d.timetable_image = new.clone();
        Ok(())
    })?;
    if !old.is_empty() && old != new && Path::new(&old).starts_with(&store.dir) {
        let _ = fs::remove_file(&old);
    }
    Ok(new)
}

/// Lets the student pick a photo; returns it upright and small enough for the crop window.
#[tauri::command]
async fn pick_avatar(app: AppHandle) -> R<Option<String>> {
    choose(&app, "image", &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"], false)?.first().map(|p| avatar_source(p)).transpose()
}

fn avatar_source(path: &Path) -> R<String> {
    use base64::Engine;
    use image::{DynamicImage, ImageDecoder, ImageReader};
    let mut dec = ImageReader::open(path).map_err(|e| e.to_string())?.with_guessed_format().map_err(|e| e.to_string())?.into_decoder().map_err(|e| e.to_string())?;
    let turn = dec.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(dec).map_err(|e| e.to_string())?;
    img.apply_orientation(turn); // phone photos
    if img.width().max(img.height()) > 1000 {
        img = img.resize(1000, 1000, image::imageops::FilterType::Triangle);
    }
    let mut png = std::io::Cursor::new(vec![]);
    img.to_rgba8().write_to(&mut png, image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())))
}

#[tauri::command]
async fn check_update() -> R<update::Update> {
    update::check()
}

/// Downloads the new installer, starts it in update mode and closes the app for it.
#[tauri::command]
async fn install_update(app: AppHandle) -> R<()> {
    let mut last = std::time::Instant::now();
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("update");
    let setup = update::download(&dir, |done| {
        if last.elapsed().as_millis() > 100 {
            last = std::time::Instant::now();
            let _ = app.emit("update-progress", done);
        }
    })?;
    #[cfg(mobile)]
    return native::install(&app, &setup);
    #[cfg(desktop)]
    {
        std::process::Command::new(setup).arg("--update").spawn().map_err(|e| e.to_string())?;
        app.exit(0);
        Ok(())
    }
}

#[tauri::command]
fn upsert_alarm(store: State<Store>, mut alarm: AlarmItem) -> R<AlarmItem> {
    if reminders::hm(&alarm.time).is_none() {
        return Err("invalid time".into());
    }
    alarm.days.retain(|d| *d <= 6);
    alarm.days.sort();
    alarm.days.dedup();
    store.mutate(|d| {
        if let Some(a) = d.alarms.iter_mut().find(|a| a.id == alarm.id && !alarm.id.is_empty()) {
            *a = alarm.clone();
            return Ok(alarm);
        }
        alarm.id = new_id();
        d.alarms.push(alarm.clone());
        Ok(alarm)
    })
}

#[tauri::command]
fn delete_alarm(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.alarms.retain(|a| a.id != id);
        Ok(())
    })
}

/// Every 30 s: show whatever reminders are due, remember them, and tell the UI.
fn reminder_loop(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(15));
        loop {
            let store = app.state::<Store>();
            let now = chrono::Local::now().naive_local();
            let (due, study_alarm) = {
                let d = store.data.lock().unwrap();
                (reminders::due(&d, now), d.settings.study_alarm)
            };
            // with a phone linked, study nudges go to the phone only (it is always at hand)
            let mut due = due;
            if cfg!(desktop) && !sync::Config::load(&store.dir).peer.is_empty() {
                due.retain(|r| r.kind != "nudge");
            }
            if !due.is_empty() {
                for r in &due {
                    // review alarms (and the daily plan, if set) ring; the rest are notifications
                    if r.kind == "alarm" || (r.kind == "study" && study_alarm) {
                        fire_alarm(&app, r);
                    } else if cfg!(desktop) {
                        notify(&app, &r.title, &r.body);
                    }
                }
                let _ = store.mutate(|d| {
                    let t = now_ms();
                    d.reminded.extend(due.iter().map(|r| (r.key.clone(), t)));
                    d.reminded.retain(|_, at| t - *at < 31 * 86_400_000);
                    Ok(())
                });
                let _ = app.emit("reminders", &due);
            }
            std::thread::sleep(std::time::Duration::from_secs(30));
        }
    });
}

/// Phone: hands the coming two weeks of reminders to Android, again whenever the data changes,
/// because the app itself is usually closed when they are due.
#[cfg(mobile)]
fn plan_loop(app: AppHandle) {
    std::thread::spawn(move || {
        let mut planned = String::new();
        loop {
            std::thread::sleep(std::time::Duration::from_secs(6));
            let store = app.state::<Store>();
            let data = store.data.lock().unwrap().clone();
            let now = chrono::Local::now().naive_local();
            // what reminders depend on; unchanged since last time → nothing to do
            // (studying moves the day's nudges: the last page turned, to ten minutes)
            let read = data.progress.values().map(|p| p.updated).max().unwrap_or(0) / 600_000;
            let sig = format!("{}{}", now.format("%Y-%m-%d %H"), serde_json::json!([data.settings, data.classes, data.exams, data.alarms, data.attendance, data.subjects, data.lectures.iter().map(|l| (&l.status, l.done)).collect::<Vec<_>>(), data.plan, data.done_sessions.len(), data.focus.len(), read]));
            if sig == planned {
                continue;
            }
            planned = sig;
            let study_alarm = data.settings.study_alarm;
            let items: Vec<native::Planned> = reminders::upcoming(data, now, 14)
                .into_iter()
                .take(120)
                .enumerate()
                .filter_map(|(i, (at, r))| {
                    let at = at.and_local_timezone(chrono::Local).earliest()?.timestamp_millis();
                    let ring = r.kind == "alarm" || (r.kind == "study" && study_alarm);
                    Some(native::Planned { id: 100 + i as i32, at, title: r.title, body: r.body, ring, open: r.open })
                })
                .collect();
            native::plan(&app, &items);
        }
    });
}

#[tauri::command]
fn add_focus(store: State<Store>, mut session: FocusSession) -> R<FocusSession> {
    if session.minutes <= 0.0 {
        return Err("empty".into());
    }
    session.id = new_id();
    store.mutate(|d| {
        d.focus.push(session.clone());
        Ok(session)
    })
}

#[tauri::command]
fn delete_focus(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.focus.retain(|f| f.id != id);
        Ok(())
    })
}

// ───────────────────────── skills (count-up timer) ─────────────────────────

/// Ends a running skill timer and logs the time. `minutes` replaces the measured time
/// (the student forgot it running and corrected it). Nothing is logged under half a minute.
fn end_skill(d: &mut Data, id: &str, minutes: Option<f64>) -> Option<SkillSession> {
    let s = d.skills.iter_mut().find(|s| s.id == id && s.running_since > 0)?;
    let since = std::mem::take(&mut s.running_since);
    let measured = (now_ms() - since).max(0) as f64 / 60000.0;
    let minutes = minutes.unwrap_or(measured).clamp(0.0, measured.max(0.0));
    (minutes >= 0.5).then(|| {
        let x = SkillSession { id: new_id(), skill_id: id.into(), start: since, minutes: (minutes * 10.0).round() / 10.0 };
        d.skill_sessions.push(x.clone());
        x
    })
}

#[tauri::command]
fn upsert_skill(store: State<Store>, skill: Skill) -> R<Skill> {
    let name = skill.name.trim().to_string();
    if name.is_empty() {
        return Err("name".into());
    }
    store.mutate(|d| {
        if let Some(s) = d.skills.iter_mut().find(|s| s.id == skill.id && !skill.id.is_empty()) {
            s.name = name;
            s.icon = skill.icon;
            s.color = skill.color;
            return Ok(s.clone());
        }
        let s = Skill { id: new_id(), name, created: now_ms(), running_since: 0, ..skill };
        d.skills.push(s.clone());
        Ok(s)
    })
}

#[tauri::command]
fn delete_skill(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.skills.retain(|s| s.id != id);
        d.skill_sessions.retain(|x| x.skill_id != id);
        Ok(())
    })
}

/// Starts a skill's timer. Only one runs at a time: another running one is stopped and saved.
#[tauri::command]
fn skill_start(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        if !d.skills.iter().any(|s| s.id == id) {
            return Err("skill not found".into());
        }
        let others: Vec<String> = d.skills.iter().filter(|s| s.running_since > 0 && s.id != id).map(|s| s.id.clone()).collect();
        for o in others {
            end_skill(d, &o, None);
        }
        let s = d.skills.iter_mut().find(|s| s.id == id).unwrap();
        if s.running_since == 0 {
            s.running_since = now_ms();
        }
        Ok(())
    })
}

#[tauri::command]
fn skill_stop(store: State<Store>, id: String, minutes: Option<f64>) -> R<Option<SkillSession>> {
    store.mutate(|d| Ok(end_skill(d, &id, minutes)))
}

/// Time learned away from the timer, added by hand.
#[tauri::command]
fn add_skill_time(store: State<Store>, skill_id: String, start: i64, minutes: f64) -> R<SkillSession> {
    if !(minutes > 0.0 && minutes <= 24.0 * 60.0) {
        return Err("minutes".into());
    }
    store.mutate(|d| {
        if !d.skills.iter().any(|s| s.id == skill_id) {
            return Err("skill not found".into());
        }
        let x = SkillSession { id: new_id(), skill_id, start, minutes: (minutes * 10.0).round() / 10.0 };
        d.skill_sessions.push(x.clone());
        Ok(x)
    })
}

#[tauri::command]
fn delete_skill_session(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.skill_sessions.retain(|x| x.id != id);
        Ok(())
    })
}

/// `offset` = weeks back from the current week (0 = this week).
#[tauri::command]
fn focus_week(store: State<Store>, offset: i64) -> FocusWeek {
    let start = focus::week_start(chrono::Local::now().date_naive()) - chrono::Duration::days(7 * offset.max(0));
    focus::week(&store.data.lock().unwrap(), start)
}

#[tauri::command]
fn toggle_session(store: State<Store>, key: String) -> R<bool> {
    store.mutate(|d| {
        if d.done_sessions.remove(&key) {
            Ok(false)
        } else {
            d.done_sessions.insert(key);
            Ok(true)
        }
    })
}

#[tauri::command]
async fn search(store: State<'_, Store>, query: String) -> R<Vec<Hit>> {
    let data = store.data.lock().unwrap().clone();
    Ok(search::run(&data, &store.index, &query))
}

/// Searchable page count per file id (0 = no text, e.g. a scanned PDF).
#[tauri::command]
fn index_info(store: State<Store>) -> HashMap<String, usize> {
    let d = store.data.lock().unwrap();
    all_files(&d).into_iter().filter(|f| index::indexable(&f.name)).map(|f| (f.id.clone(), store.index.pages(&f.id))).collect()
}

// ── exam-night summary sheet
#[tauri::command]
fn upsert_cheat(store: State<Store>, mut item: CheatItem) -> R<CheatItem> {
    if item.text.trim().is_empty() {
        return Err("empty".into());
    }
    store.mutate(|d| {
        if let Some(c) = d.cheats.iter_mut().find(|c| c.id == item.id && !item.id.is_empty()) {
            c.kind = item.kind;
            c.text = item.text;
            c.lecture_id = item.lecture_id;
            return Ok(c.clone());
        }
        item.id = new_id();
        item.created = now_ms();
        d.cheats.push(item.clone());
        Ok(item)
    })
}

#[tauri::command]
fn delete_cheat(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.cheats.retain(|c| c.id != id);
        Ok(())
    })
}

// ── past exam questions
#[tauri::command]
fn upsert_question(store: State<Store>, mut question: Question) -> R<Question> {
    store.mutate(|d| {
        if let Some(q) = d.questions.iter_mut().find(|q| q.id == question.id && !question.id.is_empty()) {
            question.files = std::mem::take(&mut q.files);
            question.solutions = std::mem::take(&mut q.solutions);
            question.created = q.created;
            *q = question.clone();
            return Ok(question);
        }
        question.id = new_id();
        question.created = now_ms();
        question.files.clear();
        question.solutions.clear();
        d.questions.push(question.clone());
        Ok(question)
    })
}

#[tauri::command]
fn delete_question(store: State<Store>, id: String) -> R<()> {
    let q = store.mutate(|d| {
        let pos = d.questions.iter().position(|q| q.id == id).ok_or("question not found")?;
        Ok(d.questions.remove(pos))
    })?;
    for f in q.files.iter().chain(q.solutions.iter()) {
        store.index.remove(&f.id);
    }
    let _ = fs::remove_dir_all(store.library.join(&q.subject_id).join("_questions").join(&q.id));
    Ok(())
}

// ── PDF reader: highlights, side notes, reading position
#[tauri::command]
fn read_file(path: String) -> R<tauri::ipc::Response> {
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn upsert_annotation(store: State<Store>, mut ann: Annotation) -> R<Annotation> {
    store.mutate(|d| {
        if let Some(a) = d.annotations.iter_mut().find(|a| a.id == ann.id && !ann.id.is_empty()) {
            ann.created = a.created;
            *a = ann;
            return Ok(a.clone());
        }
        if ann.id.is_empty() {
            ann.id = new_id(); // an existing id means "undo delete": keep it
            ann.created = now_ms();
        }
        d.annotations.push(ann.clone());
        Ok(ann)
    })
}

/// Saves a copy of a PDF with the student's highlights, text and drawings on it.
#[tauri::command]
async fn annotate_pdf(app: AppHandle, path: String, name: String, pages: Vec<pdftools::PageInk>) -> R<Option<String>> {
    let src = PathBuf::from(path);
    save_as(&app, &name, "PDF", "pdf", |dest| {
        if same_file(&src, dest) {
            return Err("cannot overwrite the original".into());
        }
        pdftools::annotate(&src, &pages, dest)
    })
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

#[tauri::command]
fn delete_annotation(store: State<Store>, id: String) -> R<()> {
    store.mutate(|d| {
        d.annotations.retain(|a| a.id != id);
        Ok(())
    })
}

/// Adds a note at a moment of a video (optionally with a snapshot of the frame, sent as
/// base64 JPEG), or edits the text of an existing one.
#[tauri::command]
fn upsert_video_note(store: State<Store>, mut note: VideoNote, image: Option<String>) -> R<VideoNote> {
    note.text = note.text.trim().to_string();
    if let Some(n) = store.data.lock().unwrap().video_notes.iter().find(|n| n.id == note.id && !note.id.is_empty()).cloned() {
        return store.mutate(|d| {
            let cur = d.video_notes.iter_mut().find(|x| x.id == n.id).ok_or("note not found")?;
            cur.text = note.text.clone();
            Ok(cur.clone())
        });
    }
    if note.text.is_empty() && image.is_none() {
        return Err("empty note".into());
    }
    note.id = new_id();
    note.created = now_ms();
    note.image = String::new();
    if let Some(b64) = image {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()).map_err(|e| e.to_string())?;
        if bytes.len() > 8 * 1024 * 1024 {
            return Err("snapshot too large".into());
        }
        let dir = office::cache_dir(&store.dir, &note.file_id).join("shots");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(format!("{}.jpg", note.id));
        fs::write(&path, bytes).map_err(|e| e.to_string())?;
        note.image = path.to_string_lossy().into_owned();
    }
    store.mutate(|d| {
        d.video_notes.push(note.clone());
        Ok(note)
    })
}

#[tauri::command]
fn delete_video_note(store: State<Store>, id: String) -> R<()> {
    let image = store.mutate(|d| {
        let img = d.video_notes.iter().find(|n| n.id == id).map(|n| n.image.clone()).unwrap_or_default();
        d.video_notes.retain(|n| n.id != id);
        Ok(img)
    })?;
    if !image.is_empty() && Path::new(&image).starts_with(&store.dir) {
        let _ = fs::remove_file(image);
    }
    Ok(())
}

/// Remembers where the student stopped in a file. `done` / `asked` are only changed when given.
#[tauri::command]
fn set_progress(store: State<Store>, key: String, pos: f64, total: f64, done: Option<bool>, asked: Option<bool>) -> R<()> {
    store.mutate(|d| {
        let p = d.progress.entry(key).or_default();
        p.pos = pos;
        p.total = total;
        p.updated = now_ms();
        if let Some(v) = done {
            p.done = v;
        }
        if let Some(v) = asked {
            p.asked = v;
        }
        Ok(())
    })
}

/// Word / PowerPoint → exact PDF through the installed Office (cached per file).
#[tauri::command]
async fn office_to_pdf(store: State<'_, Store>, file_id: String, path: String) -> R<String> {
    let src = PathBuf::from(&path);
    let out = office::cache_dir(&store.dir, &file_id).join("converted.pdf");
    let fresh = |a: &Path, b: &Path| fs::metadata(a).and_then(|m| m.modified()).ok() >= fs::metadata(b).and_then(|m| m.modified()).ok();
    if !(out.is_file() && fresh(&out, &src)) {
        office::to_pdf(&src, &out)?;
    }
    Ok(out.to_string_lossy().into_owned())
}

/// A Word file as HTML, for the built-in reader.
#[tauri::command]
async fn docx_html(store: State<'_, Store>, file_id: String, path: String) -> R<String> {
    let dir = office::cache_dir(&store.dir, &file_id).join("media");
    std::panic::catch_unwind(|| office::docx_html(Path::new(&path), &dir)).unwrap_or_else(|_| Err("could not read this document".into()))
}

/// A PowerPoint file as slides, for the built-in viewer.
#[tauri::command]
async fn pptx_deck(store: State<'_, Store>, file_id: String, path: String) -> R<office::Deck> {
    let dir = office::cache_dir(&store.dir, &file_id).join("media");
    std::panic::catch_unwind(|| office::pptx_deck(Path::new(&path), &dir)).unwrap_or_else(|_| Err("could not read this presentation".into()))
}

#[tauri::command]
fn set_reading(store: State<Store>, file_id: String, page: u32) -> R<()> {
    // the UI debounces page turns, so this is a rare small write
    store.mutate(|d| {
        d.reading.insert(file_id, page);
        Ok(())
    })
}

// ── watched folder (Downloads)
fn watch_folder(app: &AppHandle, s: &Settings) -> PathBuf {
    if s.watch_folder.trim().is_empty() {
        app.path().download_dir().unwrap_or_default()
    } else {
        PathBuf::from(&s.watch_folder)
    }
}

/// Phone: the system bars take the theme's colour.
#[tauri::command]
async fn set_bars(app: AppHandle, color: String, light: bool) {
    #[cfg(mobile)]
    native::bars(&app, &color, light);
    #[cfg(desktop)]
    let _ = (app, color, light);
}

/// Phone: where the reminder the user tapped points ("lecture:<id>", "subject:<id>", "focus").
#[tauri::command]
fn take_open(app: AppHandle) -> String {
    #[cfg(mobile)]
    return native::take_open(&app);
    #[cfg(desktop)]
    {
        let _ = app;
        String::new()
    }
}

/// Files shared to the app from Telegram, the gallery… (phone only).
#[tauri::command]
async fn take_shared(app: AppHandle) -> Vec<serde_json::Value> {
    #[cfg(mobile)]
    return native::take_shared(&app)
        .into_iter()
        .filter_map(|p| {
            let name = p.file_name()?.to_str()?.to_string();
            Some(serde_json::json!({ "path": p, "name": name, "size": fs::metadata(&p).ok()?.len(), "kind": file_kind(&name) }))
        })
        .collect();
    #[cfg(desktop)]
    {
        let _ = app;
        vec![]
    }
}

#[cfg(mobile)]
fn apply_watch(_app: &AppHandle, _s: &Settings) -> R<String> {
    Ok(String::new())
}

#[cfg(desktop)]
fn apply_watch(app: &AppHandle, s: &Settings) -> R<String> {
    let w = app.state::<watch::WatchState>();
    let folder = watch_folder(app, s);
    if s.watch_enabled {
        w.start(app, &folder, file_kind)?;
    } else {
        w.stop();
    }
    Ok(folder.to_string_lossy().into_owned())
}

#[tauri::command]
fn set_watch(app: AppHandle, store: State<Store>, enabled: bool, folder: String) -> R<String> {
    let s = store.mutate(|d| {
        d.settings.watch_enabled = enabled;
        d.settings.watch_folder = folder;
        Ok(d.settings.clone())
    })?;
    apply_watch(&app, &s)
}

#[tauri::command]
fn watch_info(app: AppHandle, store: State<Store>) -> String {
    watch_folder(&app, &store.data.lock().unwrap().settings).to_string_lossy().into_owned()
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    #[cfg(mobile)]
    {
        let _ = app;
        None
    }
    #[cfg(desktop)]
    app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// Brings an outside file (e.g. from Downloads) into a lecture: moves (or copies) and renames it.
#[tauri::command]
async fn import_external(app: AppHandle, store: State<'_, Store>, path: String, target: Target, name: String, keep_original: bool) -> R<FileItem> {
    let src = PathBuf::from(&path);
    if !src.is_file() {
        return Err("file not found".into());
    }
    let dir = store.target_dir(&target);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut name = sanitize(name.trim());
    if name.is_empty() {
        name = src.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
    }
    // keep the original extension if the new name dropped it
    if let Some(ext) = src.extension().and_then(|e| e.to_str()) {
        if !name.to_lowercase().ends_with(&format!(".{}", ext.to_lowercase())) {
            name = format!("{name}.{ext}");
        }
    }
    let id = new_id();
    let mut dest = dir.join(&name);
    if dest.exists() {
        dest = dir.join(format!("{}_{name}", &id[..6]));
    }
    let size = fs::metadata(&src).map_err(|e| e.to_string())?.len();
    if keep_original || fs::rename(&src, &dest).is_err() {
        // copy (also used when moving across drives), then remove the original if moving
        fs::copy(&src, &dest).map_err(|e| e.to_string())?;
        if !keep_original {
            let _ = fs::remove_file(&src);
        }
    }
    let item = FileItem { id, kind: file_kind(&name).into(), name, path: dest.to_string_lossy().into_owned(), size, added: now_ms() };
    push_files(&store, &target, vec![item.clone()])?;
    index_in_background(&app, &store, std::slice::from_ref(&item));
    Ok(item)
}

// ── offline PDF tools
#[tauri::command]
async fn pick_paths(app: AppHandle, kind: String) -> Vec<String> {
    let exts: &[&str] = if kind == "image" { &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"] } else { &["pdf"] };
    choose(&app, &kind, exts, true).unwrap_or_default().into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

#[derive(serde::Serialize)]
struct ToolResult {
    file: FileItem,
    pages: u32,
}

/// Runs a PDF tool into a fresh file in the target folder and registers it.
fn tool_output(app: &AppHandle, store: &Store, target: &Target, name: &str, run: impl FnOnce(&Path) -> R<u32>) -> R<ToolResult> {
    let dir = store.target_dir(target);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut name = sanitize(name.trim());
    if name.is_empty() {
        name = "document".into();
    }
    if !name.to_lowercase().ends_with(".pdf") {
        name.push_str(".pdf");
    }
    let id = new_id();
    let mut dest = dir.join(&name);
    if dest.exists() {
        dest = dir.join(format!("{}_{name}", &id[..6]));
    }
    // a malformed PDF must not take the app down
    let d2 = dest.clone();
    let pages = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&d2))) {
        Ok(Ok(n)) => n,
        Ok(Err(e)) => {
            let _ = fs::remove_file(&dest);
            return Err(e);
        }
        Err(_) => {
            let _ = fs::remove_file(&dest);
            return Err("PDF error".into());
        }
    };
    let size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    let item = FileItem { id, kind: "pdf".into(), name, path: dest.to_string_lossy().into_owned(), size, added: now_ms() };
    push_files(store, target, vec![item.clone()])?;
    index_in_background(app, store, std::slice::from_ref(&item));
    Ok(ToolResult { file: item, pages })
}

#[tauri::command]
async fn pdf_merge(app: AppHandle, store: State<'_, Store>, paths: Vec<String>, target: Target, name: String) -> R<ToolResult> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    tool_output(&app, &store, &target, &name, |out| pdftools::merge(&paths, out))
}

#[tauri::command]
async fn pdf_extract(app: AppHandle, store: State<'_, Store>, path: String, pages: Vec<u32>, target: Target, name: String) -> R<ToolResult> {
    tool_output(&app, &store, &target, &name, |out| pdftools::extract(Path::new(&path), &pages, out))
}

#[tauri::command]
async fn images_to_pdf(app: AppHandle, store: State<'_, Store>, paths: Vec<String>, target: Target, name: String, a4: bool, enhance: bool) -> R<ToolResult> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    tool_output(&app, &store, &target, &name, |out| pdftools::images_to_pdf(&paths, out, a4, enhance))
}

// ── Wi-Fi drop from the phone
#[tauri::command]
fn wifi_start(app: AppHandle, store: State<Store>, wifi: State<wifi::WifiState>, target: Target, label: String) -> R<wifi::DropInfo> {
    let dir = store.target_dir(&target);
    let handle = app.clone();
    let tgt = target.clone();
    wifi.start(
        dir,
        label,
        std::sync::Arc::new(move |path: PathBuf, name: String, size: u64| {
            let store = handle.state::<Store>();
            let item = FileItem { id: new_id(), kind: file_kind(&name).into(), name, path: path.to_string_lossy().into_owned(), size, added: now_ms() };
            if push_files(&store, &tgt, vec![item.clone()]).is_ok() {
                index_in_background(&handle, &store, std::slice::from_ref(&item));
                let _ = handle.emit("drop-received", item);
            }
        }),
    )
}

#[tauri::command]
fn wifi_stop(wifi: State<wifi::WifiState>) {
    wifi.stop();
}

#[tauri::command]
fn data_dir(store: State<Store>) -> String {
    store.file.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

fn backup_progress<'a>(app: &'a AppHandle, phase: &'static str) -> impl FnMut(usize, usize) + 'a {
    let mut last = std::time::Instant::now();
    move |done, total| {
        if done == total || last.elapsed().as_millis() > 120 {
            last = std::time::Instant::now();
            let _ = app.emit("backup-progress", (phase, done, total));
        }
    }
}

/// Full backup (data + all lecture files) to a .zip the user picks.
#[tauri::command]
async fn export_backup(app: AppHandle, store: State<'_, Store>) -> R<Option<String>> {
    let name = format!("Muthakir-backup-{}.zip", chrono::Local::now().format("%Y-%m-%d"));
    let data = store.data.lock().unwrap().clone();
    save_as(&app, &name, "Muthakir backup", "zip", |dest| backup::write_archive(dest, &data, &store.library, backup_progress(&app, "export")).map(|_| ()))
}

#[tauri::command]
fn backup_list(store: State<Store>) -> Vec<backup::BackupEntry> {
    backup::list(&store.dir)
}

/// Lets the user choose a backup file and returns what's inside it (for the confirm dialog).
#[tauri::command]
async fn backup_pick(app: AppHandle) -> R<Option<backup::BackupInfo>> {
    choose(&app, "Muthakir backup", &["zip", "json"], false)?.first().map(|p| backup::inspect(p)).transpose()
}

#[tauri::command]
fn backup_inspect(path: String) -> R<backup::BackupInfo> {
    backup::inspect(Path::new(&path))
}

/// Replaces the current data with a backup. The current state is snapshotted first,
/// so the restore itself can be undone from the backups list.
#[tauri::command]
async fn backup_restore(app: AppHandle, store: State<'_, Store>, path: String) -> R<()> {
    let current = store.data.lock().unwrap().clone();
    backup::pre_restore_snapshot(&store.dir, &current)?;
    let mut data = backup::restore(Path::new(&path), &store.library, backup_progress(&app, "restore"))?;
    data.version = data.version.max(2);
    ensure_semester(&mut data);
    for l in &mut data.lectures {
        if !STATUSES.contains(&l.status.as_str()) {
            l.status = if l.done { "mastered" } else { "new" }.into();
        }
    }
    {
        let mut d = store.data.lock().unwrap();
        *d = data;
        store.save(&d)?;
    }
    let (settings, all) = {
        let d = store.data.lock().unwrap();
        (d.settings.clone(), all_files(&d))
    };
    let _ = apply_watch(&app, &settings);
    index_in_background(&app, &store, &all);
    Ok(())
}

#[tauri::command]
fn backup_set_auto(store: State<Store>, folder: String, every: u32) -> R<()> {
    store.mutate(|d| {
        d.settings.backup_folder = folder;
        d.settings.backup_every = every.clamp(1, 30);
        Ok(())
    })
}

fn run_auto_backup(app: &AppHandle) -> R<String> {
    let store = app.state::<Store>();
    let data = store.data.lock().unwrap().clone();
    let folder = data.settings.backup_folder.trim().to_string();
    if folder.is_empty() {
        return Err("no backup folder".into());
    }
    let dest = backup::write_to_folder(Path::new(&folder), &data, &store.library, backup_progress(app, "auto"))?;
    store.mutate(|d| {
        d.last_full_backup = now_ms();
        Ok(())
    })?;
    let path = dest.to_string_lossy().into_owned();
    let _ = app.emit("auto-backup", &path);
    Ok(path)
}

/// "Back up now" button for the automatic backup folder.
#[tauri::command]
async fn backup_run_auto(app: AppHandle) -> R<String> {
    run_auto_backup(&app)
}

/// At startup: a full backup into the chosen folder when the last one is old enough.
fn auto_backup_if_due(app: &AppHandle) {
    let (folder, every, last) = {
        let store = app.state::<Store>();
        let d = store.data.lock().unwrap();
        (d.settings.backup_folder.clone(), d.settings.backup_every.max(1), d.last_full_backup)
    };
    if folder.trim().is_empty() || now_ms() - last < every as i64 * 86_400_000 {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        // let the window open first; a backup is never urgent
        std::thread::sleep(std::time::Duration::from_secs(20));
        if let Err(e) = run_auto_backup(&app) {
            let _ = app.emit("auto-backup-failed", e);
        }
    });
}

// ───────── sync with the phone / computer ─────────

struct AppSide {
    app: AppHandle,
    dir: PathBuf,
}

impl sync::Side for AppSide {
    fn dir(&self) -> &Path {
        &self.dir
    }
    fn name(&self) -> String {
        #[cfg(mobile)]
        return native::model(&self.app);
        #[cfg(desktop)]
        std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".into())
    }
    fn wire(&self) -> serde_json::Value {
        let store = self.app.state::<Store>();
        let d = store.data.lock().unwrap();
        sync::to_wire(&serde_json::to_value(&*d).unwrap_or_default(), &self.dir)
    }
    fn apply(&self, rev: &str, wire: &serde_json::Value) -> R<bool> {
        let store = self.app.state::<Store>();
        let (old, files) = {
            let mut d = store.data.lock().unwrap();
            let mine = serde_json::to_value(&*d).map_err(|e| e.to_string())?;
            let old = sync::to_wire(&mine, &self.dir);
            if sync::rev(&old) != rev {
                return Ok(false);
            }
            let mut new: Data = serde_json::from_value(sync::from_wire(wire, &mine, &self.dir)).map_err(|e| e.to_string())?;
            ensure_semester(&mut new);
            let _ = backup::pre_restore_snapshot(&store.dir, &d); // a way back, whatever happens
            *d = new;
            store.save(&d)?;
            (old, all_files(&d))
        };
        for p in sync::dropped(&old, wire) {
            let _ = fs::remove_file(self.dir.join(p));
        }
        index_in_background(&self.app, &store, &files);
        let _ = self.app.emit("data-changed", ());
        Ok(true)
    }
}

#[derive(Default)]
struct SyncState {
    server: Mutex<Option<sync::Server>>,
    busy: Mutex<()>,
}

fn sync_side(app: &AppHandle) -> Arc<AppSide> {
    Arc::new(AppSide { dir: app.state::<Store>().dir.clone(), app: app.clone() })
}

/// Computer: starts listening for the paired phone (nothing happens when not paired).
fn sync_listen(app: &AppHandle) -> R<u16> {
    let state = app.state::<SyncState>();
    let mut srv = state.server.lock().unwrap();
    if let Some(s) = &*srv {
        return Ok(s.port);
    }
    let dir = app.state::<Store>().dir.clone();
    let key = sync::Config::load(&dir).key().ok_or("not paired")?;
    let app2 = app.clone();
    let seen: sync::Seen = Arc::new(move |name, done| {
        let dir = app2.state::<Store>().dir.clone();
        let mut c = sync::Config::load(&dir);
        c.peer = name.into();
        if done {
            c.last = now_ms();
        }
        let _ = c.save(&dir);
        let _ = app2.emit("sync-seen", done);
    });
    let s = sync::serve(key, sync_side(app), seen)?;
    let port = s.port;
    *srv = Some(s);
    Ok(port)
}

#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct SyncInfo {
    paired: bool,
    peer: String,
    last: i64,
    /// computer only: what the phone scans
    code: String,
    qr: String,
}

#[tauri::command]
async fn sync_info(app: AppHandle) -> R<SyncInfo> {
    let c = sync::Config::load(&app.state::<Store>().dir);
    let mut i = SyncInfo { paired: !c.key.is_empty(), peer: c.peer.clone(), last: c.last, ..Default::default() };
    if cfg!(desktop) && i.paired {
        i.code = sync::pair_code(&c, &wifi::local_ip(), sync_listen(&app)?);
        i.qr = wifi::qr_svg(&i.code)?;
    }
    Ok(i)
}

/// Computer: turns sync on with a fresh key (an older phone has to scan again).
#[tauri::command]
async fn sync_enable(app: AppHandle) -> R<SyncInfo> {
    *app.state::<SyncState>().server.lock().unwrap() = None;
    let mut c = sync::Config::default();
    c.set_key(&sync::new_key());
    c.save(&app.state::<Store>().dir)?;
    sync_info(app).await
}

/// Forgets the other device (its data stays where it is).
#[tauri::command]
async fn sync_forget(app: AppHandle) -> R<()> {
    *app.state::<SyncState>().server.lock().unwrap() = None;
    let dir = app.state::<Store>().dir.clone();
    let _ = fs::remove_file(dir.join("sync-base.json"));
    sync::Config::default().save(&dir)
}

/// Phone: remembers the computer from its QR code, then syncs.
#[tauri::command]
async fn sync_pair(app: AppHandle, code: String) -> R<sync::Report> {
    let c = sync::parse_pair(&code).ok_or("bad code")?;
    let dir = app.state::<Store>().dir.clone();
    let _ = fs::remove_file(dir.join("sync-base.json")); // a new computer: compare from scratch
    c.save(&dir)?;
    sync_now(app).await
}

#[tauri::command]
async fn sync_now(app: AppHandle) -> R<sync::Report> {
    let state = app.state::<SyncState>();
    let Ok(_one) = state.busy.try_lock() else { return Err("busy".into()) };
    let side = sync_side(&app);
    let cfg = sync::Config::load(&side.dir);
    let r = sync::run(&cfg, &*side, |done, total, sending| {
        let _ = app.emit("sync-progress", (done, total, sending));
    })?;
    sync::Config { addr: r.addr.clone(), peer: r.peer.clone(), last: now_ms(), ..cfg }.save(&side.dir)?;
    Ok(r)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    START_HIDDEN.store(std::env::args().any(|a| a == "--minimized"), std::sync::atomic::Ordering::Relaxed);
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        // opening the app again (shortcut, sign-in) just brings the running one forward
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(watch::WatchState::default());
    #[cfg(mobile)]
    let builder = builder.plugin(native::init()).plugin(tauri_plugin_barcode_scanner::init());
    builder
        .plugin(tauri_plugin_opener::init())
        .manage(SyncState::default())
        .manage(wifi::WifiState::default())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            let store = Store::load(&dir);
            let settings = store.data.lock().unwrap().settings.clone();
            let _ = apply_watch(app.handle(), &settings); // a missing folder just means no watching
            // index every document already in the library (cached after the first run)
            let all = all_files(&store.data.lock().unwrap());
            index_in_background(app.handle(), &store, &all);
            app.manage(store);
            auto_backup_if_due(app.handle());
            #[cfg(desktop)]
            if let Err(e) = build_tray(app.handle()) {
                eprintln!("tray: {e}");
            }
            reminder_loop(app.handle().clone());
            #[cfg(mobile)]
            plan_loop(app.handle().clone());
            #[cfg(desktop)]
            let _ = sync_listen(app.handle()); // only if a phone was paired before
            // Safety net: the UI shows the window once painted; never stay hidden
            // (unless Windows started us at sign-in to sit in the tray).
            #[cfg(desktop)]
            let handle = app.handle().clone();
            #[cfg(desktop)]
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if startup_hidden() {
                    return;
                }
                if let Some(w) = handle.get_webview_window("main") {
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(mobile)]
            let _ = (window, event);
            #[cfg(desktop)]
            // the close button hides to the tray so reminders keep coming
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let store = app.state::<Store>();
                let (to_tray, first, ar) = {
                    let d = store.data.lock().unwrap();
                    (d.settings.close_to_tray, !d.reminded.contains_key("tray-hint"), d.settings.lang != "en")
                };
                if to_tray && app.tray_by_id("main").is_some() {
                    api.prevent_close();
                    let _ = window.hide();
                    if first {
                        let (t, b) = if ar {
                            ("مُذاكِر بعده شغّال جنب الساعة ⏰", "حتى توصلك تذكيرات المحاضرات والامتحانات. للخروج النهائي: كليك يمين على الأيقونة ← خروج.")
                        } else {
                            ("Muthakir is still running in the tray ⏰", "So class and exam reminders keep coming. To quit: right-click the icon → Quit.")
                        };
                        notify(app, t, b);
                        let _ = store.mutate(|d| {
                            d.reminded.insert("tray-hint".into(), i64::MAX / 2);
                            Ok(())
                        });
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_state, save_settings, upsert_subject, delete_subject, upsert_lecture, delete_lecture,
            pick_files, import_paths, save_bytes, rename_file, remove_file, target_dir, add_link, remove_link,
            open_url, open_file, reveal_file, upsert_exam, delete_exam, get_schedule, toggle_session,
            search, index_info, data_dir, export_backup, upsert_cheat, delete_cheat, upsert_question,
            delete_question, read_file, upsert_annotation, delete_annotation, annotate_pdf, set_reading,
            schedule_status, redistribute, save_tracking, add_focus, delete_focus, focus_week,
            set_watch, watch_info, pick_folder, import_external, pick_paths, pdf_merge, pdf_extract,
            images_to_pdf, wifi_start, wifi_stop, backup_list, backup_pick, backup_inspect, backup_restore,
            backup_set_auto, backup_run_auto, upsert_class, delete_class, set_attendance, upsert_semester,
            delete_semester, set_subject_grade, startup_hidden, autostart_get, autostart_set, test_notification, alarm_schedule, alarm_cancel,
            upsert_alarm, delete_alarm, yt_title, yt_channel, set_timetable_image, pick_avatar, check_update, install_update, set_progress, office_to_pdf, docx_html, pptx_deck,
            upsert_video_note, delete_video_note, set_bars, take_shared, take_open, sync_info, sync_enable, sync_forget, sync_pair, sync_now,
            upsert_skill, delete_skill, skill_start, skill_stop, add_skill_time, delete_skill_session
        ])
        .run(tauri::generate_context!())
        .expect("error while running Muthakir");
}
