//! In-app updates from the project's GitHub releases: find a newer version, download its
//! installer, check it against the checksum GitHub publishes, then run it in update mode.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const REPO: &str = "ZombieBi77/Muthakir";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const ASSET: &str = if cfg!(target_os = "android") { "Muthakir.apk" } else { "Muthakir-Setup.exe" };

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    pub current: String,
    /// Empty when this copy is already the newest one.
    pub version: String,
    pub notes: String,
    pub size: u64,
    pub page: String,
    /// False for the portable copy: it has nothing to update in place, so the page opens instead.
    pub can_install: bool,
    #[serde(skip)]
    url: String,
    #[serde(skip)]
    sha256: String,
}

fn parse_version(v: &str) -> Option<[u32; 3]> {
    let mut out = [0; 3];
    let mut parts = v.trim().trim_start_matches(['v', 'V']).split('.');
    for o in &mut out {
        match parts.next() {
            Some(p) => *o = p.parse().ok()?,
            None => break,
        }
    }
    parts.next().is_none().then_some(out)
}

fn newer(latest: &str, current: &str) -> bool {
    matches!((parse_version(latest), parse_version(current)), (Some(a), Some(b)) if a > b)
}

fn from_release(v: &serde_json::Value, current: &str) -> Update {
    let s = |v: &serde_json::Value, k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or_default().to_string();
    let mut u = Update { current: current.into(), ..Default::default() };
    let tag = s(v, "tag_name");
    if !newer(&tag, current) {
        return u;
    }
    let assets = v.get("assets").and_then(|a| a.as_array()).cloned().unwrap_or_default();
    let Some(a) = assets.iter().find(|a| s(a, "name") == ASSET) else { return u }; // installer not uploaded yet
    u.version = tag.trim_start_matches(['v', 'V']).into();
    u.notes = s(v, "body");
    u.page = s(v, "html_url");
    u.url = s(a, "browser_download_url");
    u.size = a.get("size").and_then(|x| x.as_u64()).unwrap_or(0);
    u.sha256 = s(a, "digest").strip_prefix("sha256:").unwrap_or_default().to_ascii_lowercase();
    u
}

/// Android always asks the student before replacing the app, so it can always be offered.
#[cfg(not(windows))]
fn is_installed() -> bool {
    true
}

/// The installed copy is the one the installer registered with Windows.
#[cfg(windows)]
fn is_installed() -> bool {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let dir = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Muthakir")
        .and_then(|k| k.get_value::<String, _>("InstallLocation"));
    let me = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    match (dir.ok().and_then(|d| std::fs::canonicalize(d).ok()), me.and_then(|d| std::fs::canonicalize(d).ok())) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

pub fn check() -> Result<Update, String> {
    let r = ureq::get(&format!("https://api.github.com/repos/{REPO}/releases/latest"))
        .set("User-Agent", "Muthakir-Updater")
        .set("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(12))
        .call();
    let v: serde_json::Value = match r {
        Ok(r) => r.into_json().map_err(|e| e.to_string())?,
        Err(ureq::Error::Status(404, _)) => return Ok(Update { current: VERSION.into(), ..Default::default() }), // nothing released
        Err(e) => return Err(e.to_string()),
    };
    let mut u = from_release(&v, VERSION);
    u.can_install = !u.version.is_empty() && is_installed();
    Ok(u)
}

/// Copies the download to `out`, refusing it unless size and checksum are the published ones.
fn save_verified(mut from: impl Read, out: &Path, size: u64, sha256: &str, mut progress: impl FnMut(u64)) -> Result<(), String> {
    if sha256.len() != 64 {
        return Err("the release has no checksum".into());
    }
    let mut f = std::fs::File::create(out).map_err(|e| e.to_string())?;
    let (mut hash, mut done, mut buf) = (Sha256::new(), 0u64, vec![0u8; 64 * 1024]);
    let copied = loop {
        match from.read(&mut buf) {
            Ok(0) => break Ok(()),
            Ok(n) => {
                done += n as u64;
                if done > size {
                    break Err("bigger than expected".to_string());
                }
                hash.update(&buf[..n]);
                if let Err(e) = f.write_all(&buf[..n]) {
                    break Err(e.to_string());
                }
                progress(done);
            }
            Err(e) => break Err(e.to_string()),
        }
    };
    let flushed = f.sync_all().map_err(|e| e.to_string());
    drop(f);
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let r = copied.and(flushed).and_then(|_| if done == size && got == sha256 { Ok(()) } else { Err("the download is damaged".into()) });
    if r.is_err() {
        let _ = std::fs::remove_file(out);
    }
    r
}

/// Downloads and verifies the newest installer. Returns its path.
pub fn download(dir: &Path, progress: impl FnMut(u64)) -> Result<PathBuf, String> {
    let u = check()?;
    if u.version.is_empty() {
        return Err("already up to date".into());
    }
    if !u.url.starts_with(&format!("https://github.com/{REPO}/releases/download/")) {
        return Err("unexpected download address".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let out = dir.join(ASSET);
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(40)).https_only(true).build();
    let r = agent.get(&u.url).set("User-Agent", "Muthakir-Updater").call().map_err(|e| e.to_string())?;
    save_verified(r.into_reader(), &out, u.size, &u.sha256, progress)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_numbers() {
        assert!(newer("v2.10.0", "2.9.3") && newer("3", "2.9") && newer("2.6.1", "2.6.0"));
        assert!(!newer("v2.6.0", "2.6.0") && !newer("2.5.9", "2.6.0") && !newer("beta", "2.6.0") && !newer("", "2.6.0"));
    }

    #[test]
    fn release_is_offered_only_when_newer_and_complete() {
        let mut v = serde_json::json!({ "tag_name": "v9.1.0", "body": "جديد", "html_url": "https://x", "assets": [
            { "name": ASSET, "size": 5, "browser_download_url": "https://d", "digest": "sha256:AB" } ] });
        let u = from_release(&v, "2.6.0");
        assert_eq!((u.version.as_str(), u.size, u.sha256.as_str()), ("9.1.0", 5, "ab"));
        assert!(from_release(&v, "9.1.0").version.is_empty());
        v["assets"] = serde_json::json!([]);
        assert!(from_release(&v, "2.6.0").version.is_empty());
    }

    #[test]
    fn damaged_download_is_refused() {
        let out = std::env::temp_dir().join(format!("muthakir-upd-{}", std::process::id()));
        let good = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"; // "hello"
        save_verified(&b"hello"[..], &out, 5, good, |_| {}).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), b"hello");
        assert!(save_verified(&b"hellO"[..], &out, 5, good, |_| {}).is_err());
        assert!(!out.exists());
        assert!(save_verified(&b"hell"[..], &out, 5, good, |_| {}).is_err());
        assert!(save_verified(&b"hello"[..], &out, 5, "", |_| {}).is_err());
    }
}
