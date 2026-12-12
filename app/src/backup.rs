//! Backups: small daily snapshots of data.json (automatic, local) and full archives
//! (data + every library file in one .zip) that can be restored on another computer.

use crate::model::{Data, FileItem};
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

/// How many daily data snapshots to keep.
pub const KEEP_SNAPSHOTS: usize = 14;
/// How many full archives to keep in the automatic backup folder.
pub const KEEP_ARCHIVES: usize = 5;
const MANIFEST: &str = "muthakir.json";

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub name: String,
    pub path: String,
    /// "auto" | "restore" (taken right before a restore)
    pub kind: String,
    pub modified: i64,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    /// "archive" (.zip with files) | "data" (.json, notes only)
    pub kind: String,
    pub created: i64,
    pub subjects: usize,
    pub lectures: usize,
    pub files: usize,
    pub notes: usize,
}

#[derive(serde::Deserialize, Serialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Manifest {
    app: String,
    version: u32,
    created: i64,
    /// where the library lived on the computer that made the archive
    library: String,
}

fn now_ms() -> i64 {
    chrono::Local::now().timestamp_millis()
}

pub fn snapshot_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("backups")
}

fn write_json(path: &Path, data: &Data) -> Result<(), String> {
    let json = serde_json::to_vec(data).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Writes today's snapshot if there isn't one yet. Cheap enough to call on every save.
pub fn daily_snapshot(data_dir: &Path, data: &Data) -> Result<bool, String> {
    let dir = snapshot_dir(data_dir);
    let dest = dir.join(format!("auto-{}.json", chrono::Local::now().format("%Y-%m-%d")));
    if dest.exists() {
        return Ok(false);
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_json(&dest, data)?;
    prune(&dir, "auto-", ".json", KEEP_SNAPSHOTS);
    Ok(true)
}

/// A snapshot taken right before a restore, so a restore can always be undone.
pub fn pre_restore_snapshot(data_dir: &Path, data: &Data) -> Result<PathBuf, String> {
    let dir = snapshot_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(format!("before-restore-{}.json", chrono::Local::now().format("%Y-%m-%d_%H-%M-%S")));
    write_json(&dest, data)?;
    prune(&dir, "before-restore-", ".json", KEEP_SNAPSHOTS);
    Ok(dest)
}

/// Keeps only the newest `keep` files named `<prefix>*<suffix>` (names sort by date).
fn prune(dir: &Path, prefix: &str, suffix: &str, keep: usize) {
    let mut names: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(prefix) && n.ends_with(suffix)))
        .collect();
    names.sort();
    let extra = names.len().saturating_sub(keep);
    for p in names.into_iter().take(extra) {
        let _ = fs::remove_file(p);
    }
}

pub fn list(data_dir: &Path) -> Vec<BackupEntry> {
    let mut out: Vec<BackupEntry> = fs::read_dir(snapshot_dir(data_dir))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if !name.ends_with(".json") {
                return None;
            }
            let meta = e.metadata().ok()?;
            let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
            let kind = if name.starts_with("before-restore-") { "restore" } else { "auto" };
            Some(BackupEntry { path: e.path().to_string_lossy().into_owned(), name, kind: kind.into(), modified, size: meta.len() })
        })
        .collect();
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}

/// Newest readable snapshot — used when data.json itself is damaged.
pub fn newest_valid(data_dir: &Path) -> Option<Data> {
    list(data_dir).into_iter().find_map(|e| read_data(Path::new(&e.path)).ok().map(|(d, _)| d))
}

/// Files that are already compressed gain nothing from deflate.
fn stored(name: &str) -> bool {
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "pdf" | "jpg" | "jpeg" | "png" | "gif" | "webp" | "heic" | "avif" | "mp3" | "mp4" | "m4a" | "aac" | "ogg" | "opus"
            | "weba" | "webm" | "mkv" | "mov" | "zip" | "rar" | "7z" | "docx" | "pptx" | "xlsx"
    )
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            walk(&p, out);
        } else {
            out.push(p);
        }
    }
}

/// Writes a full archive (data + library files). `progress(done, total)` is called per file.
pub fn write_archive(dest: &Path, data: &Data, library: &Path, mut progress: impl FnMut(usize, usize)) -> Result<usize, String> {
    let mut files = Vec::new();
    walk(library, &mut files);
    let tmp = dest.with_extension("zip.part");
    let result = (|| -> Result<usize, String> {
        let mut zip = zip::ZipWriter::new(fs::File::create(&tmp).map_err(|e| e.to_string())?);
        let deflate = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated).large_file(true);
        let store = SimpleFileOptions::default().compression_method(CompressionMethod::Stored).large_file(true);
        let manifest = Manifest { app: "muthakir".into(), version: data.version, created: now_ms(), library: library.to_string_lossy().into_owned() };
        zip.start_file(MANIFEST, deflate).map_err(|e| e.to_string())?;
        zip.write_all(&serde_json::to_vec_pretty(&manifest).unwrap()).map_err(|e| e.to_string())?;
        zip.start_file("data.json", deflate).map_err(|e| e.to_string())?;
        zip.write_all(&serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let total = files.len();
        for (i, f) in files.iter().enumerate() {
            let Ok(rel) = f.strip_prefix(library) else { continue };
            let name = format!("library/{}", rel.to_string_lossy().replace('\\', "/"));
            let opts = if stored(&name) { store } else { deflate };
            zip.start_file(name, opts).map_err(|e| e.to_string())?;
            let mut src = fs::File::open(f).map_err(|e| format!("{}: {e}", f.display()))?;
            std::io::copy(&mut src, &mut zip).map_err(|e| e.to_string())?;
            progress(i + 1, total);
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(total)
    })();
    match result {
        Ok(n) => {
            fs::rename(&tmp, dest).map_err(|e| e.to_string())?;
            Ok(n)
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// Automatic full backup into a folder the user picked (OneDrive, USB…); keeps the newest few.
pub fn write_to_folder(folder: &Path, data: &Data, library: &Path, progress: impl FnMut(usize, usize)) -> Result<PathBuf, String> {
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let dest = folder.join(format!("Muthakir-backup-{}.zip", chrono::Local::now().format("%Y-%m-%d")));
    write_archive(&dest, data, library, progress)?;
    prune(folder, "Muthakir-backup-", ".zip", KEEP_ARCHIVES);
    Ok(dest)
}

fn is_zip(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

fn read_data(path: &Path) -> Result<(Data, Manifest), String> {
    let bad = || "هذا الملف مو نسخة احتياطية من مُذاكِر / not a Muthakir backup".to_string();
    if is_zip(path) {
        let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(|e| e.to_string())?).map_err(|_| bad())?;
        let manifest = match zip.by_name(MANIFEST) {
            Ok(mut f) => {
                let mut s = String::new();
                f.read_to_string(&mut s).map_err(|e| e.to_string())?;
                serde_json::from_str(&s).unwrap_or_default()
            }
            Err(_) => Manifest::default(),
        };
        let mut s = String::new();
        zip.by_name("data.json").map_err(|_| bad())?.read_to_string(&mut s).map_err(|e| e.to_string())?;
        let data = serde_json::from_str(&s).map_err(|_| bad())?;
        Ok((data, manifest))
    } else {
        let s = fs::read_to_string(path).map_err(|e| e.to_string())?;
        let v: serde_json::Value = serde_json::from_str(&s).map_err(|_| bad())?;
        // a backup must at least look like Muthakir data
        if !v.get("settings").is_some_and(|x| x.is_object()) {
            return Err(bad());
        }
        let data = serde_json::from_value(v).map_err(|_| bad())?;
        let created = fs::metadata(path).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
        Ok((data, Manifest { created, ..Default::default() }))
    }
}

fn all_items(d: &mut Data) -> impl Iterator<Item = &mut FileItem> {
    d.subjects
        .iter_mut()
        .flat_map(|s| s.files.iter_mut())
        .chain(d.lectures.iter_mut().flat_map(|l| l.files.iter_mut()))
        .chain(d.questions.iter_mut().flat_map(|q| q.files.iter_mut().chain(q.solutions.iter_mut())))
}

pub fn inspect(path: &Path) -> Result<BackupInfo, String> {
    let (mut data, manifest) = read_data(path)?;
    let files = all_items(&mut data).count();
    let notes = data.lectures.iter().filter(|l| !l.notes.trim().is_empty()).count() + data.cheats.len() + data.annotations.len();
    Ok(BackupInfo {
        path: path.to_string_lossy().into_owned(),
        kind: if is_zip(path) { "archive" } else { "data" }.into(),
        created: manifest.created,
        subjects: data.subjects.len(),
        lectures: data.lectures.len(),
        files,
        notes,
    })
}

/// Points every file at this computer's library when its old path no longer exists
/// (restored on another computer / user, or the app data folder moved).
pub fn relink(data: &mut Data, library: &Path) -> usize {
    let mut fixed = 0;
    for f in all_items(data) {
        let old = PathBuf::from(&f.path);
        if old.is_file() {
            continue;
        }
        let parts: Vec<Component> = old.components().collect();
        // the last "library" folder that still has <subject>/<…>/<file> after it
        let Some(pos) = parts[..parts.len().saturating_sub(1)].iter().rposition(|c| c.as_os_str().eq_ignore_ascii_case("library")) else { continue };
        let candidate = parts[pos + 1..].iter().fold(library.to_path_buf(), |p, c| p.join(c));
        if candidate.is_file() {
            f.path = candidate.to_string_lossy().into_owned();
            fixed += 1;
        }
    }
    fixed
}

/// Reads a backup, puts its files into `library`, and returns the data to switch to.
pub fn restore(path: &Path, library: &Path, mut progress: impl FnMut(usize, usize)) -> Result<Data, String> {
    let (mut data, _) = read_data(path)?;
    if is_zip(path) {
        let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let total = zip.len();
        for i in 0..total {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            // enclosed_name rejects absolute paths and "..", so nothing escapes the library
            let Some(rel) = entry.enclosed_name() else { continue };
            let Ok(rel) = rel.strip_prefix("library") else { continue };
            if entry.is_dir() || rel.as_os_str().is_empty() {
                continue;
            }
            let dest = library.join(rel);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = fs::File::create(&dest).map_err(|e| format!("{}: {e}", dest.display()))?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            progress(i + 1, total);
        }
    }
    relink(&mut data, library);
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Lecture, Subject};

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("muthakir-bk-{name}-{}", now_ms()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn sample(lib: &Path) -> Data {
        let dir = lib.join("s1").join("l1");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("محاضرة ١.pdf");
        fs::write(&file, b"%PDF-1.4 fake").unwrap();
        let mut d = Data { version: 2, ..Default::default() };
        d.subjects.push(Subject { id: "s1".into(), name: "فيزياء".into(), ..Default::default() });
        let mut l = Lecture { id: "l1".into(), subject_id: "s1".into(), notes: "قانون نيوتن".into(), ..Default::default() };
        l.files.push(FileItem { id: "f1".into(), name: "محاضرة ١.pdf".into(), path: file.to_string_lossy().into_owned(), ..Default::default() });
        d.lectures.push(l);
        d
    }

    #[test]
    fn archive_restores_on_another_computer() {
        let a = tmp("a");
        let lib_a = a.join("library");
        let data = sample(&lib_a);
        let zip = a.join("backup.zip");
        assert_eq!(write_archive(&zip, &data, &lib_a, |_, _| {}).unwrap(), 1);

        let info = inspect(&zip).unwrap();
        assert_eq!((info.kind.as_str(), info.subjects, info.lectures, info.files, info.notes), ("archive", 1, 1, 1, 1));

        // "another computer": a different library folder, the old one gone
        let b = tmp("b");
        let lib_b = b.join("library");
        fs::remove_dir_all(&a.join("library")).unwrap();
        let restored = restore(&zip, &lib_b, |_, _| {}).unwrap();
        let p = PathBuf::from(&restored.lectures[0].files[0].path);
        assert!(p.starts_with(&lib_b), "{p:?}");
        assert_eq!(fs::read(&p).unwrap(), b"%PDF-1.4 fake");
        assert_eq!(restored.lectures[0].notes, "قانون نيوتن");
        let _ = fs::remove_dir_all(a);
        let _ = fs::remove_dir_all(b);
    }

    #[test]
    fn snapshots_are_daily_and_pruned() {
        let d = tmp("snap");
        let data = sample(&d.join("library"));
        assert!(daily_snapshot(&d, &data).unwrap());
        assert!(!daily_snapshot(&d, &data).unwrap(), "only one per day");
        for i in 0..20 {
            fs::write(snapshot_dir(&d).join(format!("auto-2020-01-{i:02}.json")), b"{}").unwrap();
        }
        prune(&snapshot_dir(&d), "auto-", ".json", KEEP_SNAPSHOTS);
        let autos = list(&d).into_iter().filter(|e| e.kind == "auto").count();
        assert_eq!(autos, KEEP_SNAPSHOTS);
        // today's real snapshot survives pruning (newest name); empty "{}" files are skipped as fallback
        assert_eq!(newest_valid(&d).unwrap().subjects.len(), 1);
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn rejects_foreign_files() {
        let d = tmp("bad");
        let f = d.join("x.json");
        fs::write(&f, br#"{"hello": 1}"#).unwrap();
        assert!(inspect(&f).is_err());
        let z = d.join("x.zip");
        fs::write(&z, b"not a zip").unwrap();
        assert!(inspect(&z).is_err());
        let _ = fs::remove_dir_all(d);
    }
}
