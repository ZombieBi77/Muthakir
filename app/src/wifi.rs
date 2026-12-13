//! "Wi-Fi drop": a tiny local web server. The phone scans a QR code, opens an
//! upload page and sends photos / files straight into a lecture folder.
//! It only runs while the window is open, only answers a random token, and
//! stops by itself after 20 minutes.

use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::net::UdpSocket;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tiny_http::{Header, Method, Response, Server};

const PAGE: &str = include_str!("drop.html");
const MAX_BYTES: u64 = 400 * 1024 * 1024;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DropInfo {
    pub url: String,
    pub qr: String,
    pub ip: String,
    pub port: u16,
}

pub type OnSaved = Arc<dyn Fn(PathBuf, String, u64) + Send + Sync>;

#[derive(Default)]
pub struct WifiState {
    stop: Mutex<Option<Arc<AtomicBool>>>,
}

/// LAN address of this PC (the UDP "connect" sends no packet; it just picks the route).
pub fn local_ip() -> String {
    UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("8.8.8.8:80").map(|_| s))
        .and_then(|s| s.local_addr())
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".into())
}

pub fn qr_svg(text: &str) -> Result<String, String> {
    Ok(qrcode::QrCode::new(text.as_bytes())
        .map_err(|e| e.to_string())?
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(240, 240)
        .quiet_zone(true)
        .dark_color(qrcode::render::svg::Color("#111827"))
        .light_color(qrcode::render::svg::Color("#ffffff"))
        .build())
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn sanitize(name: &str) -> String {
    let n: String = name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) || c.is_control() { '-' } else { c }).collect();
    let n = n.trim().trim_start_matches('.').to_string();
    if n.is_empty() { "file".into() } else { n.chars().take(150).collect() }
}

fn token() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..16].to_string()
}

impl WifiState {
    pub fn stop(&self) {
        if let Some(f) = self.stop.lock().unwrap().take() {
            f.store(true, Ordering::Relaxed);
        }
    }

    pub fn start(&self, dir: PathBuf, target_label: String, on_saved: OnSaved) -> Result<DropInfo, String> {
        self.stop();
        let server = Server::http("0.0.0.0:8765").or_else(|_| Server::http("0.0.0.0:0")).map_err(|e| e.to_string())?;
        let port = server.server_addr().to_ip().map(|a| a.port()).ok_or("no port")?;
        let ip = local_ip();
        let tok = token();
        let url = format!("http://{ip}:{port}/d/{tok}");
        let qr = qr_svg(&url)?;
        let flag = Arc::new(AtomicBool::new(false));
        *self.stop.lock().unwrap() = Some(flag.clone());
        let page = PAGE.replace("{{TARGET}}", &target_label.replace('<', "&lt;")).replace("{{TOKEN}}", &tok);
        std::thread::spawn(move || {
            let started = Instant::now();
            let html = Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap();
            let json = Header::from_bytes("Content-Type", "application/json").unwrap();
            while !flag.load(Ordering::Relaxed) && started.elapsed() < Duration::from_secs(20 * 60) {
                let Ok(Some(mut req)) = server.recv_timeout(Duration::from_millis(400)) else { continue };
                let path = req.url().split('?').next().unwrap_or("").to_string();
                let page_path = format!("/d/{tok}");
                let up_path = format!("/d/{tok}/up");
                if *req.method() == Method::Get && path == page_path {
                    let _ = req.respond(Response::from_string(page.clone()).with_header(html.clone()));
                } else if *req.method() == Method::Post && path == up_path {
                    let name = req.headers().iter().find(|h| h.field.equiv("X-Name")).map(|h| pct_decode(h.value.as_str())).unwrap_or_else(|| "file".into());
                    let name = sanitize(&name);
                    let _ = fs::create_dir_all(&dir);
                    let mut dest = dir.join(&name);
                    if dest.exists() {
                        dest = dir.join(format!("{}_{name}", &token()[..6]));
                    }
                    let result = (|| -> std::io::Result<u64> {
                        let mut f = fs::File::create(&dest)?;
                        let mut reader = req.as_reader().take(MAX_BYTES + 1);
                        let mut buf = vec![0u8; 256 * 1024];
                        let mut total = 0u64;
                        loop {
                            let n = reader.read(&mut buf)?;
                            if n == 0 {
                                break;
                            }
                            total += n as u64;
                            if total > MAX_BYTES {
                                return Err(std::io::Error::other("too large"));
                            }
                            f.write_all(&buf[..n])?;
                        }
                        Ok(total)
                    })();
                    match result {
                        Ok(size) if size > 0 => {
                            on_saved(dest.clone(), name, size);
                            let _ = req.respond(Response::from_string(r#"{"ok":true}"#).with_header(json.clone()));
                        }
                        _ => {
                            let _ = fs::remove_file(&dest);
                            let _ = req.respond(Response::from_string(r#"{"ok":false}"#).with_status_code(400).with_header(json.clone()));
                        }
                    }
                } else if path.starts_with("/d/") {
                    let _ = req.respond(Response::from_string("expired").with_status_code(403));
                } else {
                    let _ = req.respond(Response::from_string("not found").with_status_code(404));
                }
            }
        });
        Ok(DropInfo { url, qr, ip, port })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_arabic_names() {
        let enc = "%D8%B5%D9%88%D8%B1%D8%A9%20%D8%A7%D9%84%D8%B3%D8%A8%D9%88%D8%B1%D8%A9.jpg";
        assert_eq!(pct_decode(enc), "صورة السبورة.jpg");
        assert_eq!(sanitize("../a:b?.png"), "-a-b-.png".trim_start_matches('.'));
    }

    #[test]
    fn upload_lands_in_folder() {
        let dir = std::env::temp_dir().join(format!("muthakir-drop-{}", std::process::id()));
        let got = Arc::new(Mutex::new(vec![]));
        let g = got.clone();
        let st = WifiState::default();
        let info = st.start(dir.clone(), "Test".into(), Arc::new(move |p, n, s| g.lock().unwrap().push((p, n, s)))).unwrap();
        let path = info.url.split_once(&format!(":{}", info.port)).unwrap().1.to_string();
        let local = format!("http://127.0.0.1:{}{}", info.port, path);
        let page = ureq::get(&local).call().unwrap().into_string().unwrap();
        assert!(page.contains("Test"));
        let r = ureq::post(&format!("{local}/up")).set("X-Name", "%D8%B3%D8%A4%D8%A7%D9%84.jpg").send_bytes(b"hello-image").unwrap();
        assert_eq!(r.status(), 200);
        std::thread::sleep(Duration::from_millis(100));
        let g = got.lock().unwrap();
        assert_eq!(g[0].1, "سؤال.jpg");
        assert_eq!(fs::read(&g[0].0).unwrap(), b"hello-image");
        // wrong token is refused
        let bad = ureq::get(&format!("http://127.0.0.1:{}/d/nope", info.port)).call();
        assert!(bad.is_err());
        st.stop();
    }
}
