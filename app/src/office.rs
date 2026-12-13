//! Word and PowerPoint files, read inside the app.
//!
//! Two ways, best first:
//! 1. `to_pdf`: when Microsoft Office is installed, it converts the file to an exact PDF
//!    (then the normal PDF reader shows it).
//! 2. `docx_html` / `pptx_deck`: our own readers, used when Office isn't there. Word becomes
//!    HTML; PowerPoint becomes positioned text, pictures and tables per slide. Close to the
//!    original for ordinary lecture slides; charts, SmartArt and animations are not drawn
//!    (the slide is flagged so the UI can say so).

use roxmltree::{Document, Node};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

type R<T> = Result<T, String>;
type Zip = zip::ZipArchive<fs::File>;

fn open(path: &Path) -> R<Zip> {
    zip::ZipArchive::new(fs::File::open(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
fn text(z: &mut Zip, name: &str) -> Option<String> {
    let mut s = String::new();
    z.by_name(name).ok()?.read_to_string(&mut s).ok()?;
    Some(s)
}
fn attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}
fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.tag_name().name() == name)
}
fn desc<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.descendants().find(|c| c.tag_name().name() == name)
}
fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
/// "rId3" → target path, resolved against the part's folder.
fn rels(z: &mut Zip, part: &str) -> HashMap<String, String> {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    let mut out = HashMap::new();
    let Some(xml) = text(z, &format!("{dir}/_rels/{file}.rels")) else { return out };
    let Ok(doc) = Document::parse(&xml) else { return out };
    for r in doc.descendants().filter(|n| n.tag_name().name() == "Relationship") {
        if let (Some(id), Some(target)) = (attr(r, "Id"), attr(r, "Target")) {
            if attr(r, "TargetMode") == Some("External") {
                continue;
            }
            out.insert(id.to_string(), resolve(dir, target));
        }
    }
    out
}
fn resolve(dir: &str, target: &str) -> String {
    if let Some(abs) = target.strip_prefix('/') {
        return abs.to_string();
    }
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for seg in target.split('/') {
        match seg {
            ".." => {
                parts.pop();
            }
            "." | "" => {}
            s => parts.push(s),
        }
    }
    parts.join("/")
}
/// Copies a picture out of the file so the page can show it. Returns its path
/// ("" for formats a browser can't draw, such as EMF / WMF).
fn media(z: &mut Zip, part: &str, dir: &Path) -> String {
    let name = part.rsplit('/').next().unwrap_or(part);
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg"].contains(&ext.as_str()) {
        return String::new();
    }
    let dest = dir.join(name);
    if !dest.exists() {
        let mut buf = Vec::new();
        if z.by_name(part).ok().and_then(|mut f| f.read_to_end(&mut buf).ok()).is_none() || fs::create_dir_all(dir).is_err() || fs::write(&dest, buf).is_err() {
            return String::new();
        }
    }
    dest.to_string_lossy().into_owned()
}

// ───────────────────────── Office → PDF ─────────────────────────

/// Exact PDF through the installed Word / PowerPoint. Fails (so the caller falls back to
/// the built-in readers) when Office isn't installed or the conversion takes too long.
#[cfg(not(windows))]
pub fn to_pdf(_src: &Path, _out: &Path) -> R<()> {
    Err("no Office here".into())
}

#[cfg(windows)]
pub fn to_pdf(src: &Path, out: &Path) -> R<()> {
    use base64::Engine;
    use std::os::windows::process::CommandExt;
    if let Some(p) = out.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let q = |p: &Path| format!("'{}'", p.to_string_lossy().replace('\'', "''"));
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    // An Office app the user already has open is left running: we only quit what we started.
    let body = if ["ppt", "pptx", "pps", "ppsx"].contains(&ext.as_str()) {
        "$was = Get-Process POWERPNT -ErrorAction SilentlyContinue; $a = New-Object -ComObject PowerPoint.Application; \
         try { $p = $a.Presentations.Open($src, -1, 0, 0); $p.SaveAs($out, 32); $p.Close() } finally { if (-not $was) { $a.Quit() } }"
    } else {
        "$a = New-Object -ComObject Word.Application; $a.Visible = $false; $a.DisplayAlerts = 0; \
         try { $d = $a.Documents.Open($src, $false, $true); $d.ExportAsFixedFormat($out, 17); $d.Close($false) } finally { $a.Quit() }"
    };
    let script = format!("$ErrorActionPreference = 'Stop'; $src = {}; $out = {}; {body}", q(src), q(out));
    let utf16: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    let enc = base64::engine::general_purpose::STANDARD.encode(utf16);
    let mut child = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &enc])
        .creation_flags(0x0800_0000)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    for _ in 0..360 {
        // up to 90 s: a dialog inside Office must never hang the app
        if let Some(st) = child.try_wait().map_err(|e| e.to_string())? {
            return if st.success() && out.is_file() { Ok(()) } else { Err("office conversion failed".into()) };
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    let _ = child.kill();
    Err("office conversion timed out".into())
}

// ───────────────────────── Word → HTML ─────────────────────────

fn run_html(r: Node, rel: &HashMap<String, String>, z: &mut Zip, dir: &Path) -> String {
    let mut style = String::new();
    let (mut b, mut i, mut u) = (false, false, false);
    if let Some(pr) = child(r, "rPr") {
        let on = |n: &str| child(pr, n).is_some_and(|x| !matches!(attr(x, "val"), Some("0") | Some("false")));
        b = on("b");
        i = on("i");
        u = child(pr, "u").is_some_and(|x| attr(x, "val") != Some("none"));
        if let Some(c) = child(pr, "color").and_then(|x| attr(x, "val")).filter(|c| *c != "auto" && c.len() == 6) {
            style += &format!("color:#{c};");
        }
        if let Some(sz) = child(pr, "sz").and_then(|x| attr(x, "val")).and_then(|v| v.parse::<f32>().ok()) {
            style += &format!("font-size:{}pt;", sz / 2.0);
        }
        if child(pr, "highlight").is_some() {
            style += "background:rgba(255,220,0,.35);";
        }
    }
    let mut out = String::new();
    for c in r.children() {
        match c.tag_name().name() {
            "t" => out += &esc(c.text().unwrap_or("")),
            "tab" => out += "&emsp;",
            "br" | "cr" => out += "<br>",
            "drawing" | "pict" => {
                for blip in c.descendants().filter(|n| n.tag_name().name() == "blip" || n.tag_name().name() == "imagedata") {
                    if let Some(part) = attr(blip, "embed").or(attr(blip, "id")).and_then(|id| rel.get(id)) {
                        let p = media(z, part, dir);
                        if !p.is_empty() {
                            out += &format!("<img data-src=\"{}\" alt=\"\">", esc(&p));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    if out.is_empty() {
        return out;
    }
    if u {
        out = format!("<u>{out}</u>");
    }
    if i {
        out = format!("<i>{out}</i>");
    }
    if b {
        out = format!("<b>{out}</b>");
    }
    if style.is_empty() { out } else { format!("<span style=\"{style}\">{out}</span>") }
}

fn para_html(p: Node, rel: &HashMap<String, String>, z: &mut Zip, dir: &Path) -> String {
    let ppr = child(p, "pPr");
    let style_id = ppr.and_then(|x| child(x, "pStyle")).and_then(|x| attr(x, "val")).unwrap_or("").to_ascii_lowercase();
    let tag = if style_id.contains("title") {
        "h1"
    } else if let Some(n) = style_id.strip_prefix("heading").and_then(|n| n.trim().parse::<u8>().ok()) {
        ["h1", "h2", "h3", "h4"][(n.clamp(1, 4) - 1) as usize]
    } else {
        "p"
    };
    let mut css = String::new();
    match ppr.and_then(|x| child(x, "jc")).and_then(|x| attr(x, "val")) {
        Some("center") => css += "text-align:center;",
        Some("right") | Some("end") => css += "text-align:end;",
        Some("both") => css += "text-align:justify;",
        _ => {}
    }
    let rtl = ppr.is_some_and(|x| child(x, "bidi").is_some());
    let list = ppr.and_then(|x| child(x, "numPr"));
    let lvl = list.and_then(|n| child(n, "ilvl")).and_then(|x| attr(x, "val")).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
    let mut inner = String::new();
    for c in p.children() {
        match c.tag_name().name() {
            "r" => inner += &run_html(c, rel, z, dir),
            "hyperlink" | "smartTag" | "ins" => {
                for r in c.descendants().filter(|n| n.tag_name().name() == "r") {
                    inner += &run_html(r, rel, z, dir);
                }
            }
            _ => {}
        }
    }
    if inner.is_empty() {
        return "<p class=\"gap\"></p>".into();
    }
    if list.is_some() {
        css += &format!("margin-inline-start:{}em;", 1.4 + lvl as f32 * 1.4);
        inner = format!("<span class=\"bul\">•</span>{inner}");
    }
    format!("<{tag}{}{}>{inner}</{tag}>", if rtl { " dir=\"rtl\"" } else { " dir=\"auto\"" }, if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") })
}

fn block_html(n: Node, rel: &HashMap<String, String>, z: &mut Zip, dir: &Path, out: &mut String) {
    for c in n.children() {
        match c.tag_name().name() {
            "p" => *out += &para_html(c, rel, z, dir),
            "tbl" => {
                *out += "<table>";
                for tr in c.children().filter(|x| x.tag_name().name() == "tr") {
                    *out += "<tr>";
                    for tc in tr.children().filter(|x| x.tag_name().name() == "tc") {
                        let span = desc(tc, "gridSpan").and_then(|x| attr(x, "val")).unwrap_or("1");
                        *out += &format!("<td colspan=\"{}\">", esc(span));
                        block_html(tc, rel, z, dir, out);
                        *out += "</td>";
                    }
                    *out += "</tr>";
                }
                *out += "</table>";
            }
            "sdt" => {
                if let Some(content) = child(c, "sdtContent") {
                    block_html(content, rel, z, dir, out);
                }
            }
            _ => {}
        }
    }
}

/// A .docx as simple HTML (headings, paragraphs, lists, tables, pictures).
pub fn docx_html(path: &Path, media_dir: &Path) -> R<String> {
    let mut z = open(path)?;
    let xml = text(&mut z, "word/document.xml").ok_or("not a Word document")?;
    let rel = rels(&mut z, "word/document.xml");
    let doc = Document::parse(&xml).map_err(|e| e.to_string())?;
    let body = desc(doc.root(), "body").ok_or("empty document")?;
    let mut out = String::new();
    block_html(body, &rel, &mut z, media_dir, &mut out);
    Ok(out)
}

// ───────────────────────── PowerPoint → slides ─────────────────────────

#[derive(Serialize, Default, Clone, Debug)]
pub struct Run {
    pub t: String,
    pub b: bool,
    pub i: bool,
    /// points; 0 = use the box default
    pub sz: f32,
    pub color: String,
    pub br: bool,
}
#[derive(Serialize, Default, Clone, Debug)]
pub struct Para {
    pub lvl: u32,
    pub align: String,
    pub rtl: bool,
    pub bullet: bool,
    pub runs: Vec<Run>,
}
#[derive(Serialize, Default, Clone, Debug)]
pub struct Item {
    /// "text" | "image" | "table"
    pub kind: String,
    /// position and size in % of the slide
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub fill: String,
    /// "t" | "ctr" | "b"
    pub anchor: String,
    /// default font size (points) for this box
    pub sz: f32,
    pub title: bool,
    pub paras: Vec<Para>,
    pub src: String,
    pub rows: Vec<Vec<String>>,
    /// outline colour of a shape ("" = none)
    pub line: String,
    /// "ellipse" | "roundRect" | "line" | "" (rectangle)
    pub geom: String,
}
#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Slide {
    pub bg: String,
    pub bg_image: String,
    pub title: String,
    /// charts / SmartArt / unsupported pictures that could not be drawn
    pub skipped: u32,
    pub items: Vec<Item>,
}
#[derive(Serialize, Default, Clone, Debug)]
pub struct Deck {
    /// slide size in points
    pub w: f32,
    pub h: f32,
    pub slides: Vec<Slide>,
}

struct Theme(HashMap<String, String>);
impl Theme {
    fn load(z: &mut Zip) -> Self {
        let mut m = HashMap::new();
        if let Some(xml) = text(z, "ppt/theme/theme1.xml") {
            if let Ok(doc) = Document::parse(&xml) {
                if let Some(cs) = desc(doc.root(), "clrScheme") {
                    for c in cs.children().filter(|c| c.is_element()) {
                        let v = c.children().find(|x| x.is_element()).and_then(|x| attr(x, "val").filter(|v| v.len() == 6).or(attr(x, "lastClr")));
                        if let Some(v) = v {
                            m.insert(c.tag_name().name().to_string(), format!("#{v}"));
                        }
                    }
                }
            }
        }
        Theme(m)
    }
    fn get(&self, name: &str) -> String {
        let key = match name {
            "tx1" => "dk1",
            "bg1" => "lt1",
            "tx2" => "dk2",
            "bg2" => "lt2",
            k => k,
        };
        self.0.get(key).cloned().unwrap_or_default()
    }
}
/// First colour inside a fill element (<a:solidFill> …).
fn color(n: Node, theme: &Theme) -> String {
    for c in n.children().filter(|c| c.is_element()) {
        match c.tag_name().name() {
            "srgbClr" => return attr(c, "val").map(|v| format!("#{v}")).unwrap_or_default(),
            "schemeClr" => return attr(c, "val").map(|v| theme.get(v)).unwrap_or_default(),
            "sysClr" => return attr(c, "lastClr").map(|v| format!("#{v}")).unwrap_or_default(),
            _ => {}
        }
    }
    String::new()
}
fn emu(n: Node, a: &str) -> Option<f32> {
    attr(n, a)?.parse::<f32>().ok()
}
/// (x, y, w, h) in EMU from an <a:xfrm>.
fn xfrm(n: Node) -> Option<(f32, f32, f32, f32)> {
    let x = n.descendants().find(|c| c.tag_name().name() == "xfrm")?;
    let (off, ext) = (child(x, "off")?, child(x, "ext")?);
    Some((emu(off, "x")?, emu(off, "y")?, emu(ext, "cx")?, emu(ext, "cy")?))
}
/// Placeholder positions of a layout / master: (type, idx) → box.
fn placeholders(xml: &str) -> Vec<(String, String, (f32, f32, f32, f32))> {
    let mut out = Vec::new();
    if let Ok(doc) = Document::parse(xml) {
        for sp in doc.descendants().filter(|n| n.tag_name().name() == "sp") {
            if let (Some(ph), Some(b)) = (desc(sp, "ph"), child(sp, "spPr").and_then(xfrm)) {
                out.push((attr(ph, "type").unwrap_or("body").to_string(), attr(ph, "idx").unwrap_or("").to_string(), b));
            }
        }
    }
    out
}
fn background(xml: &str, theme: &Theme, rel: &HashMap<String, String>, z: &mut Zip, dir: &Path) -> (String, String) {
    let Ok(doc) = Document::parse(xml) else { return Default::default() };
    let Some(bg) = desc(doc.root(), "bg") else { return Default::default() };
    if let Some(blip) = desc(bg, "blip").and_then(|b| attr(b, "embed")).and_then(|id| rel.get(id)) {
        return (String::new(), media(z, blip, dir));
    }
    if let Some(fill) = desc(bg, "solidFill") {
        return (color(fill, theme), String::new());
    }
    if let Some(r) = desc(bg, "bgRef") {
        return (color(r, theme), String::new());
    }
    Default::default()
}

fn paragraphs(body: Node, theme: &Theme, bullets: bool) -> Vec<Para> {
    let mut out = Vec::new();
    for p in body.children().filter(|c| c.tag_name().name() == "p") {
        let ppr = child(p, "pPr");
        let mut para = Para {
            lvl: ppr.and_then(|x| attr(x, "lvl")).and_then(|v| v.parse().ok()).unwrap_or(0),
            align: ppr.and_then(|x| attr(x, "algn")).unwrap_or("").to_string(),
            rtl: ppr.and_then(|x| attr(x, "rtl")) == Some("1"),
            bullet: bullets && !ppr.is_some_and(|x| child(x, "buNone").is_some()) || ppr.is_some_and(|x| child(x, "buChar").is_some() || child(x, "buAutoNum").is_some()),
            runs: vec![],
        };
        for r in p.children() {
            match r.tag_name().name() {
                "r" | "fld" => {
                    let pr = child(r, "rPr");
                    para.runs.push(Run {
                        t: child(r, "t").and_then(|t| t.text()).unwrap_or("").to_string(),
                        b: pr.and_then(|x| attr(x, "b")) == Some("1"),
                        i: pr.and_then(|x| attr(x, "i")) == Some("1"),
                        sz: pr.and_then(|x| attr(x, "sz")).and_then(|v| v.parse::<f32>().ok()).map(|v| v / 100.0).unwrap_or(0.0),
                        color: pr.and_then(|x| child(x, "solidFill")).map(|f| color(f, theme)).unwrap_or_default(),
                        br: false,
                    });
                }
                "br" => para.runs.push(Run { br: true, ..Default::default() }),
                _ => {}
            }
        }
        if para.runs.iter().all(|r| r.t.trim().is_empty()) {
            para.bullet = false; // empty lines are spacing, not bullet points
        }
        out.push(para);
    }
    out
}

/// A .pptx as positioned text, pictures and tables per slide.
pub fn pptx_deck(path: &Path, media_dir: &Path) -> R<Deck> {
    let mut z = open(path)?;
    let pres = text(&mut z, "ppt/presentation.xml").ok_or("not a PowerPoint file")?;
    let pres_rel = rels(&mut z, "ppt/presentation.xml");
    let theme = Theme::load(&mut z);
    let (mut cw, mut ch) = (9_144_000.0f32, 6_858_000.0f32);
    let mut parts = Vec::new();
    {
        let doc = Document::parse(&pres).map_err(|e| e.to_string())?;
        if let Some(sz) = desc(doc.root(), "sldSz") {
            cw = emu(sz, "cx").unwrap_or(cw);
            ch = emu(sz, "cy").unwrap_or(ch);
        }
        for s in doc.descendants().filter(|n| n.tag_name().name() == "sldId") {
            if let Some(p) = attr(s, "id").and(s.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map(|a| a.value())).and_then(|id| pres_rel.get(id)) {
                parts.push(p.clone());
            }
        }
    }
    let mut deck = Deck { w: cw / 12700.0, h: ch / 12700.0, slides: vec![] };
    for part in parts {
        let Some(xml) = text(&mut z, &part) else { continue };
        let rel = rels(&mut z, &part);
        let layout_part = rel.values().find(|v| v.contains("slideLayout")).cloned();
        let layout_xml = layout_part.as_ref().and_then(|p| text(&mut z, p)).unwrap_or_default();
        let layout_rel = layout_part.as_ref().map(|p| rels(&mut z, p)).unwrap_or_default();
        let master_part = layout_rel.values().find(|v| v.contains("slideMaster")).cloned();
        let master_xml = master_part.as_ref().and_then(|p| text(&mut z, p)).unwrap_or_default();
        let master_rel = master_part.as_ref().map(|p| rels(&mut z, p)).unwrap_or_default();
        let (lay_ph, mas_ph) = (placeholders(&layout_xml), placeholders(&master_xml));

        let mut slide = Slide::default();
        for (x, r) in [(&xml, &rel), (&layout_xml, &layout_rel), (&master_xml, &master_rel)] {
            let (c, img) = background(x, &theme, r, &mut z, media_dir);
            if !c.is_empty() || !img.is_empty() {
                slide.bg = c;
                slide.bg_image = img;
                break;
            }
        }
        if slide.bg.is_empty() && slide.bg_image.is_empty() {
            slide.bg = "#FFFFFF".into();
        }
        let Ok(doc) = Document::parse(&xml) else { continue };
        let Some(tree) = desc(doc.root(), "spTree") else { continue };
        let pct = |b: (f32, f32, f32, f32)| (b.0 / cw * 100.0, b.1 / ch * 100.0, b.2 / cw * 100.0, b.3 / ch * 100.0);
        // groups are flattened: their children keep their own coordinates
        // (the "Fallback" copy of newer content would draw everything twice, so it is skipped)
        let shapes: Vec<Node> = tree.descendants().filter(|n| matches!(n.tag_name().name(), "sp" | "cxnSp" | "pic" | "graphicFrame") && n.ancestors().all(|a| a.tag_name().name() != "Fallback")).collect();
        for n in shapes {
            match n.tag_name().name() {
                "cxnSp" => {
                    // straight connector: drawn when it is horizontal or vertical (charts made of lines)
                    let Some(b) = child(n, "spPr").and_then(xfrm) else { continue };
                    let col = child(n, "spPr").and_then(|s| child(s, "ln")).and_then(|l| child(l, "solidFill")).map(|f| color(f, &theme)).unwrap_or_default();
                    if col.is_empty() || (b.2 > cw * 0.004 && b.3 > ch * 0.004) {
                        continue; // diagonal or invisible
                    }
                    let (x, y, w, h) = pct(b);
                    slide.items.push(Item { kind: "shape".into(), x, y, w, h, fill: col, geom: "line".into(), ..Default::default() });
                }
                "sp" => {
                    let ph = desc(n, "ph");
                    let ty = ph.map(|p| attr(p, "type").unwrap_or("body"));
                    let idx = ph.and_then(|p| attr(p, "idx")).unwrap_or("");
                    let boxed = child(n, "spPr").and_then(xfrm).or_else(|| {
                        let ty = ty?;
                        let find = |list: &Vec<(String, String, (f32, f32, f32, f32))>| list.iter().find(|(_, i, _)| !idx.is_empty() && i == idx).or_else(|| list.iter().find(|(t, _, _)| t == ty || (ty == "ctrTitle" && t == "title") || (ty == "subTitle" && t == "body"))).map(|x| x.2);
                        find(&lay_ph).or_else(|| find(&mas_ph))
                    });
                    let Some(b) = boxed else { continue };
                    let sp_pr = child(n, "spPr");
                    let no_fill = sp_pr.is_some_and(|s| child(s, "noFill").is_some());
                    let fill = sp_pr.and_then(|s| child(s, "solidFill")).map(|f| color(f, &theme)).filter(|c| !c.is_empty()).or_else(|| if no_fill || ph.is_some() { None } else { desc(n, "fillRef").filter(|r| attr(*r, "idx") != Some("0")).map(|r| color(r, &theme)).filter(|c| !c.is_empty()) }).unwrap_or_default();
                    let line = sp_pr.and_then(|s| child(s, "ln")).filter(|l| child(*l, "noFill").is_none()).and_then(|l| child(l, "solidFill")).map(|f| color(f, &theme)).unwrap_or_default();
                    let geom = match sp_pr.and_then(|s| child(s, "prstGeom")).and_then(|g| attr(g, "prst")) {
                        Some("ellipse") => "ellipse",
                        Some("roundRect") | Some("round2SameRect") | Some("flowChartAlternateProcess") => "roundRect",
                        Some("line") => "line",
                        _ => "",
                    };
                    let has_text = child(n, "txBody").is_some_and(|b| b.descendants().any(|t| t.tag_name().name() == "t" && !t.text().unwrap_or("").trim().is_empty()));
                    if !has_text {
                        if !fill.is_empty() || !line.is_empty() {
                            let (x, y, w, h) = pct(b);
                            let shape_fill = if geom == "line" { line.clone() } else { fill.clone() };
                            slide.items.push(Item { kind: "shape".into(), x, y, w, h, fill: shape_fill, line: if geom == "line" { String::new() } else { line }, geom: geom.into(), ..Default::default() });
                        }
                        continue;
                    }
                    let Some(body) = child(n, "txBody") else { continue };
                    let is_title = matches!(ty, Some("title") | Some("ctrTitle"));
                    let paras = paragraphs(body, &theme, matches!(ty, Some("body") | Some("obj")) || (ph.is_some() && ty == Some("body")));
                    if paras.iter().all(|p| p.runs.iter().all(|r| r.t.trim().is_empty())) {
                        continue;
                    }
                    let body_pr = child(body, "bodyPr");
                    let scale = body_pr.and_then(|p| child(p, "normAutofit")).and_then(|a| attr(a, "fontScale")).and_then(|v| v.parse::<f32>().ok()).map(|v| v / 100_000.0).unwrap_or(1.0);
                    let base = match ty {
                        Some("title") | Some("ctrTitle") => 40.0,
                        Some("subTitle") => 24.0,
                        Some(_) => 24.0,
                        None => 18.0,
                    };
                    let (x, y, w, h) = pct(b);
                    if is_title && slide.title.is_empty() {
                        slide.title = paras.iter().flat_map(|p| p.runs.iter().map(|r| r.t.as_str())).collect::<Vec<_>>().join("").trim().to_string();
                    }
                    slide.items.push(Item {
                        kind: "text".into(),
                        x,
                        y,
                        w,
                        h,
                        fill,
                        line,
                        geom: geom.into(),
                        anchor: body_pr.and_then(|p| attr(p, "anchor")).unwrap_or(if is_title { "ctr" } else { "t" }).to_string(),
                        sz: base * scale,
                        title: is_title,
                        paras: paras.into_iter().map(|mut p| { p.runs.iter_mut().for_each(|r| r.sz *= scale); p }).collect(),
                        ..Default::default()
                    });
                }
                "pic" => {
                    let Some(b) = child(n, "spPr").and_then(xfrm) else { continue };
                    let src = desc(n, "blip").and_then(|bl| attr(bl, "embed")).and_then(|id| rel.get(id)).map(|p| media(&mut z, p, media_dir)).unwrap_or_default();
                    if src.is_empty() {
                        slide.skipped += 1;
                        continue;
                    }
                    let (x, y, w, h) = pct(b);
                    slide.items.push(Item { kind: "image".into(), x, y, w, h, src, ..Default::default() });
                }
                _ => {
                    let Some(tbl) = desc(n, "tbl") else {
                        slide.skipped += 1; // chart, SmartArt, embedded object
                        continue;
                    };
                    let b = xfrm(n).unwrap_or((cw * 0.05, ch * 0.25, cw * 0.9, ch * 0.6));
                    let (x, y, w, h) = pct(b);
                    let rows = tbl.children().filter(|r| r.tag_name().name() == "tr").map(|r| r.children().filter(|c| c.tag_name().name() == "tc").map(|c| c.descendants().filter(|t| t.tag_name().name() == "t").filter_map(|t| t.text()).collect::<Vec<_>>().join("")).collect()).collect();
                    slide.items.push(Item { kind: "table".into(), x, y, w, h, rows, ..Default::default() });
                }
            }
        }
        if slide.title.is_empty() {
            slide.title = slide.items.iter().find(|i| i.kind == "text").map(|i| i.paras.iter().flat_map(|p| p.runs.iter().map(|r| r.t.as_str())).collect::<Vec<_>>().join("").chars().take(60).collect()).unwrap_or_default();
        }
        deck.slides.push(slide);
    }
    if deck.slides.is_empty() {
        return Err("no slides found".into());
    }
    Ok(deck)
}

/// Where a file's extracted pictures / converted PDF live.
pub fn cache_dir(data_dir: &Path, file_id: &str) -> PathBuf {
    data_dir.join("converted").join(file_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_with(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let p = std::env::temp_dir().join(format!("muthakir-office-{}-{}", std::process::id(), name));
        let mut z = zip::ZipWriter::new(fs::File::create(&p).unwrap());
        for (n, body) in files {
            z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(body.as_bytes()).unwrap();
        }
        z.finish().unwrap();
        p
    }

    #[test]
    fn word_becomes_html() {
        let doc = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Sampling</w:t></w:r></w:p>
            <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>نظرية العينات</w:t></w:r><w:r><w:t> &lt;مهم&gt;</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>fs</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>8 kHz</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            </w:body></w:document>"#;
        let p = zip_with("a.docx", &[("word/document.xml", doc)]);
        let html = docx_html(&p, &std::env::temp_dir()).unwrap();
        assert!(html.contains("<h1 dir=\"auto\">Sampling</h1>"), "{html}");
        assert!(html.contains("<p dir=\"rtl\"><b>نظرية العينات</b> &lt;مهم&gt;</p>"), "{html}");
        assert!(html.contains("<td colspan=\"1\"><p dir=\"auto\">8 kHz</p></td>"), "{html}");
        let _ = fs::remove_file(p);
    }

    #[test]
    fn slides_keep_order_position_and_inherit_from_layout() {
        let ns = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships""#;
        let pres = format!(r#"<p:presentation {ns}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>"#);
        let pres_rel = r#"<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>"#;
        // slide1: a title with no position of its own (comes from the layout) + a text box + a chart
        let s1 = format!(r#"<p:sld {ns}><p:cSld><p:spTree>
            <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr b="1"/><a:t>PCM</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="6096000" y="3429000"/><a:ext cx="3048000" cy="1714500"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:pPr rtl="1"/><a:r><a:rPr sz="2000"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>تضمين</a:t></a:r></a:p></p:txBody></p:sp>
            <p:graphicFrame><a:graphic><a:graphicData/></a:graphic></p:graphicFrame>
            <p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1219200" cy="685800"/></a:xfrm><a:prstGeom prst="ellipse"/><a:solidFill><a:srgbClr val="00AA88"/></a:solidFill></p:spPr></p:sp>
            <p:cxnSp><p:spPr><a:xfrm><a:off x="0" y="3429000"/><a:ext cx="12192000" cy="0"/></a:xfrm><a:ln><a:solidFill><a:srgbClr val="333333"/></a:solidFill></a:ln></p:spPr></p:cxnSp>
            </p:spTree></p:cSld></p:sld>"#);
        let s2 = format!(r#"<p:sld {ns}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="102030"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>First</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#);
        let s1_rel = r#"<Relationships><Relationship Id="rId1" Target="../slideLayouts/slideLayout1.xml"/></Relationships>"#;
        let layout = format!(r#"<p:sldLayout {ns}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="1219200" y="685800"/><a:ext cx="9753600" cy="1371600"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld></p:sldLayout>"#);
        let p = zip_with("a.pptx", &[
            ("ppt/presentation.xml", &pres), ("ppt/_rels/presentation.xml.rels", pres_rel),
            ("ppt/slides/slide1.xml", &s1), ("ppt/slides/_rels/slide1.xml.rels", s1_rel),
            ("ppt/slides/slide2.xml", &s2), ("ppt/slideLayouts/slideLayout1.xml", &layout),
        ]);
        let d = pptx_deck(&p, &std::env::temp_dir()).unwrap();
        assert_eq!((d.w, d.h, d.slides.len()), (960.0, 540.0, 2));
        // order follows the presentation's list, not the file names
        assert_eq!((d.slides[0].title.as_str(), d.slides[0].bg.as_str()), ("First", "#102030"));
        let s = &d.slides[1];
        assert_eq!((s.title.as_str(), s.skipped, s.items.len()), ("PCM", 1, 4));
        assert_eq!((s.items[2].kind.as_str(), s.items[2].geom.as_str(), s.items[2].fill.as_str()), ("shape", "ellipse", "#00AA88"));
        assert_eq!((s.items[3].geom.as_str(), s.items[3].fill.as_str(), s.items[3].w), ("line", "#333333", 100.0));
        let title = &s.items[0];
        assert!(title.title && (title.x - 10.0).abs() < 0.01 && (title.y - 10.0).abs() < 0.01 && (title.w - 80.0).abs() < 0.01, "{title:?}");
        assert!(title.paras[0].runs[0].b);
        let tb = &s.items[1];
        assert!((tb.x - 50.0).abs() < 0.01 && (tb.y - 50.0).abs() < 0.01 && (tb.w - 25.0).abs() < 0.01 && (tb.h - 25.0).abs() < 0.01, "{tb:?}");
        assert_eq!((tb.paras[0].rtl, tb.paras[0].runs[0].sz, tb.paras[0].runs[0].color.as_str(), tb.paras[0].runs[0].t.as_str()), (true, 20.0, "#FF0000", "تضمين"));
        let _ = fs::remove_file(p);
    }

    #[test]
    fn relationship_targets_resolve() {
        assert_eq!(resolve("ppt/slides", "../media/image1.png"), "ppt/media/image1.png");
        assert_eq!(resolve("word", "media/image1.png"), "word/media/image1.png");
        assert_eq!(resolve("ppt/slides", "/ppt/media/x.png"), "ppt/media/x.png");
    }
}
