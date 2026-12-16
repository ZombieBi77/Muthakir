//! Sync between the student's computer and phone over the same Wi-Fi. No account, no cloud.
//!
//! The computer shows a QR code holding a random key; the phone scans it once. Later the phone
//! finds the computer by itself and both end up with the same subjects, notes and files.
//! * Everything on the wire is encrypted with that key (XChaCha20-Poly1305), and numbered, so
//!   nobody on the network can read, change or replay it.
//! * Changes are merged item by item against the last synced state, so edits made on both
//!   sides survive; a deletion only wins over an item the other side left untouched.

use chacha20poly1305::aead::{Aead, Payload};
use chacha20poly1305::{KeyInit, XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{SocketAddr, UdpSocket};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

type R<T> = Result<T, String>;
pub type Key = [u8; 32];

const PORT: u16 = 8766;
const FIND_PORT: u16 = 8767;
const CHUNK: u64 = 3 * 1024 * 1024;
const MAX_BODY: u64 = 64 * 1024 * 1024;

// ───────────────────────── the shared view of the data ─────────────────────────

/// Kept by each device for itself: what it already reminded about, its own plan and backups.
const OWN: [&str; 5] = ["reminded", "plan", "planSig", "lastFullBackup", "version"];
/// Preferences that belong to a device, not to the student.
const OWN_SETTINGS: [&str; 18] = [
    "readerMode", "readerZoom", "watchEnabled", "watchFolder", "closeToTray", "officeConvert", "backupFolder", "backupEvery", "sounds", "animations",
    "onboarded", "tourDone", "updateCheck", "alarmVolume", "reminders", "theme", "lang", "studyAlarm",
];

/// Turns the app's data into what travels: no per-device fields, and file paths written as
/// "@/library/…" because every device keeps its files somewhere else.
pub fn to_wire(data: &Value, dir: &Path) -> Value {
    let mut v = data.clone();
    if let Some(o) = v.as_object_mut() {
        OWN.iter().for_each(|k| drop(o.remove(*k)));
        if let Some(s) = o.get_mut("settings").and_then(Value::as_object_mut) {
            OWN_SETTINGS.iter().for_each(|k| drop(s.remove(*k)));
        }
    }
    // sets have no order of their own: give them one, so equal data looks equal
    if let Some(a) = v.get_mut("doneSessions").and_then(Value::as_array_mut) {
        a.sort_by(|x, y| x.as_str().cmp(&y.as_str()));
    }
    let root = dir.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_string() + "/";
    each_string(&mut v, &mut |s| {
        if s.len() > root.len() {
            let p = s.replace('\\', "/");
            if p.starts_with(&root) {
                *s = format!("@/{}", &p[root.len()..]);
            }
        }
    });
    v
}

/// The opposite: wire → this device's data, keeping this device's own fields from `mine`.
pub fn from_wire(wire: &Value, mine: &Value, dir: &Path) -> Value {
    let mut v = wire.clone();
    each_string(&mut v, &mut |s| {
        if let Some(p) = safe_rel(s).map(|rel| dir.join(rel)) {
            *s = p.to_string_lossy().into_owned();
        }
    });
    if let (Some(o), Some(m)) = (v.as_object_mut(), mine.as_object()) {
        for k in OWN {
            if let Some(x) = m.get(k) {
                o.insert(k.into(), x.clone());
            }
        }
        if let (Some(s), Some(ms)) = (o.get_mut("settings").and_then(Value::as_object_mut), m.get("settings").and_then(Value::as_object)) {
            for k in OWN_SETTINGS {
                if let Some(x) = ms.get(k) {
                    s.insert(k.into(), x.clone());
                }
            }
        }
    }
    v
}

fn each_string(v: &mut Value, f: &mut impl FnMut(&mut String)) {
    match v {
        Value::String(s) => f(s),
        Value::Array(a) => a.iter_mut().for_each(|x| each_string(x, f)),
        Value::Object(o) => o.values_mut().for_each(|x| each_string(x, f)),
        _ => {}
    }
}

/// "@/library/a/b.pdf" → a relative path that cannot leave the app's own folders.
fn safe_rel(s: &str) -> Option<PathBuf> {
    let raw = s.strip_prefix("@/")?;
    if raw.contains(['\\', ':', '\0']) || raw.split('/').any(|p| p.is_empty() || p == "." || p == "..") {
        return None;
    }
    let rel = PathBuf::from(raw);
    let ok = rel.components().all(|c| matches!(c, Component::Normal(_)));
    let first = raw.split('/').next()?;
    (ok && (first == "library" || first == "converted" || first.starts_with("timetable-"))).then_some(rel)
}

/// Every file the data refers to ("@/…").
fn refs(wire: &Value) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut v = wire.clone();
    each_string(&mut v, &mut |s| {
        if safe_rel(s).is_some() {
            out.insert(s.clone());
        }
    });
    out
}

/// Fingerprint of a shared view, independent of the order of object keys.
pub fn rev(wire: &Value) -> String {
    fn feed(v: &Value, h: &mut Sha256) {
        match v {
            Value::Object(o) => {
                let mut keys: Vec<_> = o.keys().collect();
                keys.sort();
                h.update(b"{");
                for k in keys {
                    h.update(json!(k).to_string());
                    feed(&o[k], h);
                }
                h.update(b"}");
            }
            Value::Array(a) => {
                h.update(b"[");
                a.iter().for_each(|x| feed(x, h));
                h.update(b"]");
            }
            x => {
                h.update(x.to_string());
                h.update(b",");
            }
        }
    }
    let mut h = Sha256::new();
    feed(wire, &mut h);
    hex(&h.finalize())
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

// ───────────────────────── merging ─────────────────────────

fn id_of(v: &Value) -> Option<&str> {
    v.get("id").and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// Three-way merge: `base` is what both sides had after the last sync (Null the first time).
pub fn merge(base: &Value, l: &Value, r: &Value, key: &str) -> Value {
    if l == r || r == base {
        return l.clone();
    }
    if l == base {
        return r.clone();
    }
    match (l, r) {
        (Value::Object(lo), Value::Object(ro)) => {
            // "where I stopped": the latest one counts, as a whole
            if let (Some(a), Some(b)) = (lo.get("updated").and_then(Value::as_i64), ro.get("updated").and_then(Value::as_i64)) {
                return if a >= b { l.clone() } else { r.clone() };
            }
            let mut out = Map::new();
            for k in lo.keys().chain(ro.keys().filter(|k| !lo.contains_key(*k))) {
                if let Some(x) = merge_opt(base.get(k), lo.get(k), ro.get(k), k) {
                    out.insert(k.clone(), x);
                }
            }
            Value::Object(out)
        }
        (Value::Array(la), Value::Array(ra)) => {
            let all = || la.iter().chain(ra);
            if all().all(|x| id_of(x).is_some()) {
                let find = |a: &Value, id: &str| a.as_array().and_then(|v| v.iter().find(|x| id_of(x) == Some(id))).cloned();
                let mut seen = HashSet::new();
                // the other side's order first, then what is new here
                let ids: Vec<&str> = ra.iter().chain(la).filter_map(id_of).filter(|i| seen.insert(i.to_string())).collect();
                Value::Array(ids.iter().filter_map(|id| merge_opt(find(base, id).as_ref(), find(l, id).as_ref(), find(r, id).as_ref(), key)).collect())
            } else if all().all(Value::is_string) {
                let has = |a: &Value, x: &Value| a.as_array().is_some_and(|v| v.contains(x));
                let mut out: Vec<Value> = vec![];
                for x in ra.iter().chain(la) {
                    let keep = if has(base, x) { has(l, x) && has(r, x) } else { true };
                    if keep && !out.contains(x) {
                        out.push(x.clone());
                    }
                }
                Value::Array(out)
            } else {
                l.clone()
            }
        }
        // the same note written on both sides: keep both texts
        (Value::String(a), Value::String(b)) if ["notes", "formulas", "text", "note", "answer"].contains(&key) => {
            if a.contains(b.as_str()) {
                l.clone()
            } else if b.contains(a.as_str()) {
                r.clone()
            } else {
                Value::String(format!("{a}\n\n———\n{b}"))
            }
        }
        // first sync, two different values: the computer's (the side that was asked) counts
        _ => {
            if base.is_null() {
                r.clone()
            } else {
                l.clone()
            }
        }
    }
}

fn merge_opt(base: Option<&Value>, l: Option<&Value>, r: Option<&Value>, key: &str) -> Option<Value> {
    match (l, r) {
        (Some(a), Some(b)) => Some(merge(base.unwrap_or(&Value::Null), a, b, key)),
        // gone on one side: really deleted only if the other side didn't change it since
        (Some(x), None) | (None, Some(x)) => (base != Some(x)).then(|| x.clone()),
        (None, None) => None,
    }
}

fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map_or(&[], |a| a)
}

/// Whole data. `l` is this device, `r` the other one.
pub fn merge_data(base: &Value, l: &Value, r: &Value) -> Value {
    let blank = |v: &Value| list(v, "subjects").is_empty() && list(v, "lectures").is_empty() && list(v, "skills").is_empty();
    // first sync of a device with nothing on it: simply take the other one
    if base.is_null() && blank(l) != blank(r) {
        return if blank(l) { r.clone() } else { l.clone() };
    }
    let mut out = merge(base, l, r, "");
    // a subject deleted on one side while something new was added to it on the other: bring it back
    let subjects: HashSet<String> = list(&out, "subjects").iter().filter_map(id_of).map(String::from).collect();
    let orphans: HashSet<String> =
        list(&out, "lectures").iter().filter_map(|x| x.get("subjectId")?.as_str()).filter(|s| !subjects.contains(*s)).map(String::from).collect();
    for id in orphans {
        let back = [base, l, r].iter().find_map(|v| list(v, "subjects").iter().find(|s| id_of(s) == Some(&id)).cloned());
        if let (Some(s), Some(a)) = (back, out.get_mut("subjects").and_then(Value::as_array_mut)) {
            a.push(s);
        }
    }
    out
}

// ───────────────────────── encryption ─────────────────────────

pub fn new_key() -> Key {
    let mut h = Sha256::new();
    for _ in 0..4 {
        h.update(uuid::Uuid::new_v4().as_bytes());
    }
    h.finalize().into()
}

/// Public name of a key: lets the phone recognise its computer without revealing anything.
fn key_id(k: &Key) -> String {
    hex(&Sha256::digest([b"muthakir-id".as_slice(), k].concat()))[..16].to_string()
}

fn seal(k: &Key, dir: &[u8], head: &Value, body: &[u8]) -> Vec<u8> {
    let nonce: Vec<u8> = [uuid::Uuid::new_v4().as_bytes().as_slice(), &uuid::Uuid::new_v4().as_bytes()[..8]].concat();
    let h = head.to_string().into_bytes();
    let mut plain = Vec::with_capacity(4 + h.len() + body.len());
    plain.extend((h.len() as u32).to_be_bytes());
    plain.extend(&h);
    plain.extend(body);
    let ct = XChaCha20Poly1305::new(k.into()).encrypt(XNonce::from_slice(&nonce), Payload { msg: &plain, aad: dir }).expect("encrypt");
    [nonce, ct].concat()
}

fn open(k: &Key, dir: &[u8], data: &[u8]) -> Option<(Value, Vec<u8>)> {
    let (nonce, ct) = data.split_at_checked(24)?;
    let mut plain = XChaCha20Poly1305::new(k.into()).decrypt(XNonce::from_slice(nonce), Payload { msg: ct, aad: dir }).ok()?;
    let n = u32::from_be_bytes(plain.get(..4)?.try_into().ok()?) as usize;
    let head = serde_json::from_slice(plain.get(4..4usize.checked_add(n)?)?).ok()?;
    Some((head, plain.split_off(4 + n)))
}

// ───────────────────────── the pairing ─────────────────────────

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    /// base64 key; empty = not paired
    pub key: String,
    /// the other device's name, once seen
    pub peer: String,
    /// last address of the computer ("ip:port"), phone side
    pub addr: String,
    /// when the last sync finished (ms)
    pub last: i64,
}

impl Config {
    pub fn load(dir: &Path) -> Config {
        fs::read(dir.join("sync.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    pub fn save(&self, dir: &Path) -> R<()> {
        fs::write(dir.join("sync.json"), serde_json::to_vec(self).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }
    pub fn key(&self) -> Option<Key> {
        use base64::Engine;
        base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(&self.key).ok()?.try_into().ok()
    }
    pub fn set_key(&mut self, k: &Key) {
        use base64::Engine;
        self.key = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(k);
    }
}

/// What the QR code says: "muthakir:1:<key>:<ip>:<port>".
pub fn pair_code(c: &Config, ip: &str, port: u16) -> String {
    format!("muthakir:1:{}:{ip}:{port}", c.key)
}

pub fn parse_pair(code: &str) -> Option<Config> {
    let p: Vec<&str> = code.trim().split(':').collect();
    let [app, ver, key, ip, port] = p[..] else { return None };
    if app != "muthakir" || ver != "1" {
        return None;
    }
    ip.parse::<std::net::IpAddr>().ok()?;
    port.parse::<u16>().ok()?;
    let c = Config { key: key.into(), addr: format!("{ip}:{port}"), ..Default::default() };
    c.key().map(|_| c)
}

// ───────────────────────── one side of a sync ─────────────────────────

/// What sync needs from the app on either side.
pub trait Side: Send + Sync {
    fn dir(&self) -> &Path;
    fn name(&self) -> String;
    /// Current shared view.
    fn wire(&self) -> Value;
    /// Replaces the data if it is still at `rev`. False = it changed meanwhile.
    fn apply(&self, rev: &str, wire: &Value) -> R<bool>;
}

/// "2.8" of "2.8.1": both sides must agree on it, or a newer field could get lost.
fn series() -> String {
    env!("CARGO_PKG_VERSION").rsplit_once('.').map(|x| x.0).unwrap_or_default().to_string()
}

/// Writes a piece of a file; the finished file appears under its real name only when complete.
fn write_piece(dir: &Path, rel: &str, off: u64, size: u64, body: &[u8]) -> R<bool> {
    let path = dir.join(safe_rel(rel).ok_or("bad path")?);
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let part = PathBuf::from(format!("{}.sync-part", path.display()));
    let mut f = fs::OpenOptions::new().create(true).write(true).truncate(off == 0).open(&part).map_err(|e| e.to_string())?;
    if f.metadata().map_err(|e| e.to_string())?.len() != off {
        return Err("piece out of order".into());
    }
    f.seek(SeekFrom::End(0)).map_err(|e| e.to_string())?;
    f.write_all(body).map_err(|e| e.to_string())?;
    let done = off + body.len() as u64 >= size;
    if done {
        f.sync_all().map_err(|e| e.to_string())?;
        drop(f);
        fs::rename(&part, &path).map_err(|e| e.to_string())?;
    }
    Ok(done)
}

fn read_piece(dir: &Path, rel: &str, off: u64) -> R<(u64, Vec<u8>)> {
    let path = dir.join(safe_rel(rel).ok_or("bad path")?);
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let size = f.metadata().map_err(|e| e.to_string())?.len();
    f.seek(SeekFrom::Start(off)).map_err(|e| e.to_string())?;
    let mut buf = vec![];
    f.take(CHUNK).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok((size, buf))
}

fn exists(dir: &Path, rel: &str) -> bool {
    safe_rel(rel).is_some_and(|p| dir.join(p).is_file())
}

/// Files that were in the old data and are in no item any more (removed after applying).
pub fn dropped(old: &Value, new: &Value) -> Vec<PathBuf> {
    let keep = refs(new);
    refs(old).into_iter().filter(|f| !keep.contains(f) && f.starts_with("@/library/")).filter_map(|f| safe_rel(&f)).collect()
}

// ───────────────────────── computer: waits for the phone ─────────────────────────

pub struct Server {
    stop: Arc<AtomicBool>,
    pub port: u16,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

pub type Seen = Arc<dyn Fn(&str, bool) + Send + Sync>;

/// `seen(name, finished)` tells the app that a phone connected / finished a sync.
pub fn serve(key: Key, side: Arc<dyn Side>, seen: Seen) -> R<Server> {
    let http = tiny_http::Server::http(("0.0.0.0", PORT)).or_else(|_| tiny_http::Server::http("0.0.0.0:0")).map_err(|e| e.to_string())?;
    let port = http.server_addr().to_ip().map(|a| a.port()).ok_or("no port")?;
    let stop = Arc::new(AtomicBool::new(false));
    // answers "is my computer here?" so a changed address doesn't matter
    if let Ok(udp) = UdpSocket::bind(("0.0.0.0", FIND_PORT)) {
        let (stop, id) = (stop.clone(), key_id(&key));
        let _ = udp.set_read_timeout(Some(Duration::from_millis(500)));
        std::thread::spawn(move || {
            let mut buf = [0u8; 64];
            while !stop.load(Ordering::Relaxed) {
                let Ok((n, from)) = udp.recv_from(&mut buf) else { continue };
                if buf[..n] == *format!("MUTHAKIR?{id}").as_bytes() {
                    let _ = udp.send_to(format!("MUTHAKIR!{port}").as_bytes(), from);
                }
            }
        });
    }
    let flag = stop.clone();
    std::thread::spawn(move || {
        let mut session: Session = Default::default();
        while !flag.load(Ordering::Relaxed) {
            let Ok(Some(mut req)) = http.recv_timeout(Duration::from_millis(400)) else { continue };
            let mut body = vec![];
            let read = req.as_reader().take(MAX_BODY).read_to_end(&mut body);
            let msg = if read.is_ok() && req.url() == "/sync" { open(&key, b"q", &body) } else { None };
            let Some((q, data)) = msg else {
                let _ = req.respond(tiny_http::Response::from_string("no").with_status_code(403));
                continue;
            };
            let (mut head, out) = answer(&q, &data, &mut session, &*side, &seen).unwrap_or_else(|e| (json!({ "err": e }), vec![]));
            head["c"] = q["c"].clone(); // ties the answer to this very question
            let _ = req.respond(tiny_http::Response::from_data(seal(&key, b"r", &head, &out)));
        }
        // tiny_http waits in accept() until someone connects; knock once so the port closes now
        drop(http);
        let _ = std::net::TcpStream::connect_timeout(&(std::net::Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(300));
    });
    Ok(Server { stop, port })
}

#[derive(Default)]
struct Session {
    id: String,
    last: u64,
    device: String,
}

fn answer(q: &Value, data: &[u8], session: &mut Session, side: &dyn Side, seen: &Seen) -> R<(Value, Vec<u8>)> {
    let op = q["op"].as_str().unwrap_or_default();
    if op == "hello" {
        if q["series"].as_str() != Some(&series()) {
            return Err("version".into());
        }
        *session = Session { id: uuid::Uuid::new_v4().to_string(), last: 0, device: q["name"].as_str().unwrap_or_default().chars().take(60).collect() };
        seen(&session.device, false);
        return Ok((json!({ "sid": session.id, "name": side.name() }), vec![]));
    }
    let n = q["n"].as_u64().unwrap_or(0);
    if session.id.is_empty() || q["sid"].as_str() != Some(&session.id) || n <= session.last {
        return Err("session".into());
    }
    session.last = n;
    let path = q["p"].as_str().unwrap_or_default();
    match op {
        "state" => {
            let w = side.wire();
            Ok((json!({ "rev": rev(&w) }), w.to_string().into_bytes()))
        }
        "missing" => {
            let files: Vec<String> = serde_json::from_slice(data).map_err(|e| e.to_string())?;
            let miss: Vec<_> = files.into_iter().filter(|f| safe_rel(f).is_some() && !exists(side.dir(), f)).collect();
            Ok((json!({}), json!(miss).to_string().into_bytes()))
        }
        "get" => read_piece(side.dir(), path, q["off"].as_u64().unwrap_or(0)).map(|(size, b)| (json!({ "size": size }), b)),
        "put" => {
            write_piece(side.dir(), path, q["off"].as_u64().unwrap_or(0), q["size"].as_u64().unwrap_or(0), data)?;
            Ok((json!({}), vec![]))
        }
        "apply" => {
            let wire: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
            let ok = side.apply(q["rev"].as_str().unwrap_or_default(), &wire)?;
            Ok((json!({ "ok": ok }), vec![]))
        }
        "done" => {
            seen(&session.device, true);
            Ok((json!({}), vec![]))
        }
        _ => Err("unknown".into()),
    }
}

// ───────────────────────── phone: starts the sync ─────────────────────────

struct Link {
    key: Key,
    url: String,
    sid: String,
    n: u64,
}

impl Link {
    fn ask(&mut self, mut q: Value, body: &[u8], wait: u64) -> R<(Value, Vec<u8>)> {
        self.n += 1;
        let c = uuid::Uuid::new_v4().to_string();
        q["c"] = json!(c);
        q["n"] = json!(self.n);
        q["sid"] = json!(self.sid);
        let r = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(3))
            .timeout(Duration::from_secs(wait))
            .build()
            .post(&self.url)
            .send_bytes(&seal(&self.key, b"q", &q, body))
            .map_err(|e| if matches!(e, ureq::Error::Status(..)) { "wrong key".to_string() } else { "offline".to_string() })?;
        let mut data = vec![];
        r.into_reader().take(MAX_BODY).read_to_end(&mut data).map_err(|_| "offline".to_string())?;
        let (head, out) = open(&self.key, b"r", &data).ok_or("wrong key")?;
        if head["c"].as_str() != Some(&c) {
            return Err("wrong key".into());
        }
        match head["err"].as_str() {
            Some(e) => Err(e.into()),
            None => Ok((head, out)),
        }
    }
}

/// Asks the whole network for the computer that holds this key.
fn discover(key: &Key) -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.set_broadcast(true).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(350))).ok()?;
    let ask = format!("MUTHAKIR?{}", key_id(key));
    let mut buf = [0u8; 64];
    for _ in 0..5 {
        let _ = s.send_to(ask.as_bytes(), ("255.255.255.255", FIND_PORT));
        if let Ok(std::net::IpAddr::V4(ip)) = crate::wifi::local_ip().parse() {
            let o = ip.octets();
            let _ = s.send_to(ask.as_bytes(), SocketAddr::from(([o[0], o[1], o[2], 255], FIND_PORT)));
        }
        if let Ok((n, from)) = s.recv_from(&mut buf) {
            if let Some(port) = std::str::from_utf8(&buf[..n]).ok().and_then(|t| t.strip_prefix("MUTHAKIR!")).and_then(|p| p.parse::<u16>().ok()) {
                return Some(format!("{}:{port}", from.ip()));
            }
        }
    }
    None
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub peer: String,
    pub addr: String,
    pub got: usize,
    pub sent: usize,
    pub changed: bool,
}

/// One full sync from the phone. `progress(done, total, sending)` counts files.
pub fn run(cfg: &Config, side: &dyn Side, mut progress: impl FnMut(usize, usize, bool)) -> R<Report> {
    let key = cfg.key().ok_or("not paired")?;
    let hello = |addr: &str| -> R<(Link, Value)> {
        let mut l = Link { key, url: format!("http://{addr}/sync"), sid: String::new(), n: 0 };
        let (h, _) = l.ask(json!({ "op": "hello", "name": side.name(), "series": series() }), &[], 6)?;
        l.sid = h["sid"].as_str().unwrap_or_default().into();
        Ok((l, h))
    };
    let mut addr = cfg.addr.clone();
    let (mut link, head) = match hello(&addr) {
        // not at its old address (or someone else is there now): look for it
        Err(e) if e == "offline" || e == "wrong key" => {
            addr = discover(&key).ok_or(e)?;
            hello(&addr)?
        }
        r => r?,
    };
    let mut rep = Report { peer: head["name"].as_str().unwrap_or_default().into(), addr, ..Default::default() };
    let base_file = side.dir().join("sync-base.json");
    let base: Value = fs::read(&base_file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);

    for _ in 0..5 {
        let (h, body) = link.ask(json!({ "op": "state" }), &[], 60)?;
        let theirs: Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
        let mine = side.wire();
        let merged = merge_data(&base, &mine, &theirs);
        let files = refs(&merged);

        let want: Vec<&String> = files.iter().filter(|f| !exists(side.dir(), f)).collect();
        for (i, f) in want.iter().enumerate() {
            progress(i, want.len(), false);
            let mut off = 0;
            loop {
                let (h, piece) = match link.ask(json!({ "op": "get", "p": f, "off": off }), &[], 90) {
                    Ok(x) => x,
                    Err(e) if ["offline", "session", "wrong key"].contains(&e.as_str()) => return Err(e),
                    Err(_) => break, // the other side lost this file; its entry stays
                };
                if write_piece(side.dir(), f, off, h["size"].as_u64().unwrap_or(0), &piece)? {
                    rep.got += 1;
                    break;
                }
                off += piece.len() as u64;
                if piece.is_empty() {
                    break;
                }
            }
        }
        let have: Vec<&String> = files.iter().filter(|f| exists(side.dir(), f)).collect();
        let (_, miss) = link.ask(json!({ "op": "missing" }), json!(have).to_string().as_bytes(), 60)?;
        let miss: Vec<String> = serde_json::from_slice(&miss).map_err(|e| e.to_string())?;
        for (i, f) in miss.iter().enumerate() {
            progress(i, miss.len(), true);
            let mut off = 0;
            loop {
                let (size, piece) = read_piece(side.dir(), f, off)?;
                link.ask(json!({ "op": "put", "p": f, "off": off, "size": size }), &piece, 90)?;
                off += piece.len() as u64;
                if off >= size || piece.is_empty() {
                    break;
                }
            }
            rep.sent += 1;
        }

        if merged != theirs {
            let (a, _) = link.ask(json!({ "op": "apply", "rev": h["rev"] }), merged.to_string().as_bytes(), 60)?;
            if a["ok"] != json!(true) {
                continue; // the computer's data changed meanwhile: look again
            }
            rep.changed = true;
        }
        if merged != mine {
            rep.changed = true;
            if !side.apply(&rev(&mine), &merged)? {
                continue;
            }
        }
        fs::write(&base_file, merged.to_string()).map_err(|e| e.to_string())?;
        let _ = link.ask(json!({ "op": "done" }), &[], 10);
        return Ok(rep);
    }
    Err("busy".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Dev {
        dir: PathBuf,
        data: Mutex<Value>,
    }

    impl Dev {
        fn new(n: &str, data: Value) -> Dev {
            let dir = std::env::temp_dir().join(format!("muthakir-sync-{}-{n}", std::process::id()));
            fs::create_dir_all(dir.join("library")).unwrap();
            Dev { dir, data: Mutex::new(data) }
        }
        fn file(&self, rel: &str, body: &[u8]) -> String {
            let p = self.dir.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, body).unwrap();
            p.to_string_lossy().into_owned()
        }
        fn get(&self) -> Value {
            self.data.lock().unwrap().clone()
        }
    }

    impl Side for Dev {
        fn dir(&self) -> &Path {
            &self.dir
        }
        fn name(&self) -> String {
            "dev".into()
        }
        fn wire(&self) -> Value {
            to_wire(&self.get(), &self.dir)
        }
        fn apply(&self, r: &str, w: &Value) -> R<bool> {
            let mut d = self.data.lock().unwrap();
            let old = to_wire(&d, &self.dir);
            if rev(&old) != r {
                return Ok(false);
            }
            *d = from_wire(w, &d, &self.dir);
            for p in dropped(&old, w) {
                let _ = fs::remove_file(self.dir.join(p));
            }
            Ok(true)
        }
    }

    #[test]
    fn edits_on_both_sides_survive() {
        let base = json!({ "lectures": [{ "id": "a", "title": "A", "notes": "x" }, { "id": "b", "title": "B", "notes": "" }, { "id": "c", "title": "C" }], "doneSessions": ["1", "2"], "attendance": { "d1": "present" } });
        let l = json!({ "lectures": [{ "id": "a", "title": "A2", "notes": "x" }, { "id": "c", "title": "C" }, { "id": "n", "title": "new here" }], "doneSessions": ["1", "2", "3"], "attendance": { "d1": "absent" } });
        let r = json!({ "lectures": [{ "id": "a", "title": "A", "notes": "x y" }, { "id": "b", "title": "B", "notes": "" }, { "id": "m", "title": "new there" }], "doneSessions": ["2"], "attendance": { "d1": "present", "d2": "present" } });
        let m = merge_data(&base, &l, &r);
        let ids: Vec<_> = list(&m, "lectures").iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["a", "m", "n"]); // b deleted here, c deleted there, both additions kept
        assert_eq!(m["lectures"][0], json!({ "id": "a", "title": "A2", "notes": "x y" }));
        assert_eq!(m["doneSessions"], json!(["2", "3"]));
        assert_eq!(m["attendance"], json!({ "d1": "absent", "d2": "present" }));
        // deleted on one side but edited on the other → the edit wins
        let r2 = json!({ "lectures": [{ "id": "a", "title": "A", "notes": "x" }, { "id": "b", "title": "B", "notes": "important" }, { "id": "c", "title": "C" }] });
        assert!(list(&merge_data(&base, &l, &r2), "lectures").iter().any(|x| x["notes"] == "important"));
        // the same note edited on both sides keeps both texts
        assert_eq!(merge(&json!("a"), &json!("a 1"), &json!("a 2"), "notes"), json!("a 1\n\n———\na 2"));
        // the newer reading position wins
        assert_eq!(merge(&Value::Null, &json!({ "pos": 9, "updated": 5 }), &json!({ "pos": 2, "updated": 8 }), "x")["pos"], 2);
    }

    #[test]
    fn a_subject_with_new_work_is_not_lost() {
        let base = json!({ "subjects": [{ "id": "s" }], "lectures": [] });
        let l = json!({ "subjects": [{ "id": "s" }], "lectures": [{ "id": "new", "subjectId": "s" }] });
        let r = json!({ "subjects": [], "lectures": [] });
        assert_eq!(merge_data(&base, &l, &r), l);
    }

    #[test]
    fn paths_cannot_escape() {
        for bad in ["@/../data.json", "@/library/../../x", "@/data.json", "@/C:/Windows/x", "@//etc/passwd", "library/a", "@/library/a\\..\\b", "@/sync.json", "@/library//x", "@/library/./x"] {
            assert!(safe_rel(bad).is_none(), "{bad}");
        }
        assert!(safe_rel("@/library/s1/l1/ملزمة 1.pdf").is_some() && safe_rel("@/timetable-5.jpg").is_some());
    }

    #[test]
    fn phone_and_computer_end_up_equal() {
        let pc = Arc::new(Dev::new("pc", json!({})));
        let big: Vec<u8> = (0..(CHUNK as usize + 12345)).map(|i| (i % 251) as u8).collect();
        let f1 = pc.file("library/s1/كتاب.pdf", &big);
        *pc.data.lock().unwrap() = json!({ "version": 2, "planSig": "pc", "settings": { "userName": "A", "theme": "nord" },
            "subjects": [{ "id": "s1", "name": "مادة", "files": [{ "id": "f1", "path": f1 }] }], "lectures": [], "videoNotes": [] });
        let phone = Dev::new("phone", json!({ "version": 2, "planSig": "ph", "settings": { "userName": "", "theme": "rose" }, "subjects": [], "lectures": [] }));
        let key = new_key();
        let done = Arc::new(AtomicBool::new(false));
        let d2 = done.clone();
        // a real copy of the app running on this machine holds the discovery port
        let discovery = UdpSocket::bind(("0.0.0.0", FIND_PORT)).is_ok();
        let srv = serve(key, pc.clone(), Arc::new(move |_, fin| if fin { d2.store(true, Ordering::Relaxed) })).unwrap();
        let mut cfg = Config { addr: format!("127.0.0.1:{}", srv.port), ..Default::default() };
        cfg.set_key(&key);
        let r = run(&cfg, &phone, |_, _, _| {}).unwrap();
        assert_eq!((r.got, r.sent, r.changed), (1, 0, true));
        assert!(fs::read(phone.dir.join("library/s1/كتاب.pdf")).unwrap() == big);
        assert!(Path::new(phone.get()["subjects"][0]["files"][0]["path"].as_str().unwrap()).starts_with(&phone.dir));
        assert_eq!((&phone.get()["settings"]["theme"], &phone.get()["settings"]["userName"], &phone.get()["planSig"]), (&json!("rose"), &json!("A"), &json!("ph")));
        assert!(done.load(Ordering::Relaxed));
        // nothing new → nothing moves
        let r = run(&cfg, &phone, |_, _, _| {}).unwrap();
        assert_eq!((r.got, r.sent, r.changed), (0, 0, false));
        // both change: a photo + lecture on the phone, a file removed on the computer
        let f2 = phone.file("library/s1/l1/سبورة.jpg", b"photo");
        phone.data.lock().unwrap()["lectures"] = json!([{ "id": "l1", "subjectId": "s1", "title": "T", "files": [{ "id": "f2", "path": f2 }] }]);
        pc.data.lock().unwrap()["subjects"][0]["files"] = json!([]);
        let r = run(&cfg, &phone, |_, _, _| {}).unwrap();
        assert_eq!((r.got, r.sent), (0, 1));
        assert_eq!(fs::read(pc.dir.join("library/s1/l1/سبورة.jpg")).unwrap(), b"photo");
        assert!(!phone.dir.join("library/s1/كتاب.pdf").exists());
        assert_eq!(rev(&pc.wire()), rev(&phone.wire()));
        // the computer moved to another address: found by asking the network
        let moved = Config { addr: "127.0.0.1:9".into(), ..cfg.clone() };
        if discovery {
            assert!(run(&moved, &phone, |_, _, _| {}).is_ok());
        }
        // a stranger with another key gets nothing
        let mut bad = cfg.clone();
        bad.set_key(&new_key());
        assert_eq!(run(&bad, &phone, |_, _, _| {}).unwrap_err(), "wrong key");
        // turning sync off closes the port, not only stops answering
        let port = srv.port;
        drop(srv);
        std::thread::sleep(Duration::from_millis(1500));
        assert!(std::net::TcpStream::connect_timeout(&(std::net::Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(300)).is_err());
    }

    /// By hand: a computer made of a copy of real data, for trying the phone against.
    /// MK_SYNC_DIR=<folder with data.json and library> MK_SYNC_SECS=600
    #[test]
    #[ignore]
    fn serve_a_folder() {
        let dir = PathBuf::from(std::env::var("MK_SYNC_DIR").unwrap());
        let data = serde_json::from_slice(&fs::read(dir.join("data.json")).unwrap()).unwrap();
        let dev = Arc::new(Dev { dir: dir.clone(), data: Mutex::new(data) });
        let key = new_key();
        let srv = serve(key, dev.clone(), Arc::new(|n, done| println!("phone {n:?} done={done}"))).unwrap();
        let mut c = Config::default();
        c.set_key(&key);
        fs::write(dir.join("code.txt"), pair_code(&c, "10.0.2.2", srv.port)).unwrap();
        for _ in 0..std::env::var("MK_SYNC_SECS").unwrap().parse::<u32>().unwrap() {
            std::thread::sleep(Duration::from_secs(1));
            fs::write(dir.join("data.json"), dev.get().to_string()).unwrap();
        }
    }

    #[test]
    fn pairing_code_round_trip() {
        let mut c = Config::default();
        c.set_key(&new_key());
        let p = parse_pair(&pair_code(&c, "192.168.0.7", 8766)).unwrap();
        assert_eq!((p.key.as_str(), p.addr.as_str()), (c.key.as_str(), "192.168.0.7:8766"));
        assert!(parse_pair("https://example.com").is_none() && parse_pair("muthakir:1:abc:1.1.1.1:1").is_none());
    }
}
