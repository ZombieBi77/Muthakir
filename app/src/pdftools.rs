//! Offline PDF tools: merge several PDFs, keep only chosen pages, and turn
//! photos (notebook / whiteboard) into a clean PDF.

use image::{DynamicImage, GenericImageView, ImageDecoder, ImageReader};
use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};

type R<T> = Result<T, String>;

/// Opens a PDF; when its cross-reference table is damaged (some scanner apps write garbage
/// there) the table is rebuilt from the objects themselves, as PDF readers do.
fn load(path: &Path) -> R<Document> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    Document::load_mem(&bytes).or_else(|e| {
        let fixed = rebuild_xref(&bytes).ok_or_else(|| e.to_string())?;
        Document::load_mem(&fixed).map_err(|_| e.to_string())
    })
}

fn find(b: &[u8], from: usize, what: &[u8]) -> Option<usize> {
    b.get(from..)?.windows(what.len()).position(|w| w == what).map(|i| i + from)
}

fn rebuild_xref(b: &[u8]) -> Option<Vec<u8>> {
    let mut at: BTreeMap<u32, (usize, u16)> = BTreeMap::new();
    let mut pos = 0;
    while let Some(p) = find(b, pos, b" obj") {
        pos = p + 4;
        // walk back over "<number> <generation>"
        let digits = |end: usize| (0..end).rev().take_while(|i| b[*i].is_ascii_digit()).last();
        let Some(g) = digits(p) else { continue };
        if g == 0 || b[g - 1] != b' ' {
            continue;
        }
        let Some(n) = digits(g - 1) else { continue };
        if n > 0 && !b[n - 1].is_ascii_whitespace() {
            continue;
        }
        let num = |r: &[u8]| std::str::from_utf8(r).ok()?.parse::<u32>().ok();
        let (Some(id), Some(gen)) = (num(&b[n..g - 1]), num(&b[g..p])) else { continue };
        at.insert(id, (n, gen as u16)); // a later definition replaces an earlier one
        // don't look for objects inside binary data
        let end = find(b, pos, b"endobj").unwrap_or(b.len());
        if let Some(s) = find(&b[..end], pos, b"stream") {
            pos = find(b, s, b"endstream").unwrap_or(s);
        }
    }
    let t = b.windows(7).rposition(|w| w == b"trailer")?;
    let dict = &b[t + 7..find(b, t, b"startxref").unwrap_or(b.len())];
    find(dict, 0, b"/Root")?;
    let dict = String::from_utf8_lossy(dict).contains("/Prev").then(|| {
        let mut d = dict.to_vec();
        let i = find(&d, 0, b"/Prev").unwrap_or(0);
        d[i + 1..i + 5].copy_from_slice(b"Was_"); // older tables are no longer needed
        d
    }).unwrap_or_else(|| dict.to_vec());

    let mut out = b.to_vec();
    out.push(b'\n');
    let start = out.len();
    out.extend(b"xref\n0 1\n0000000000 65535 f \n");
    for (id, (o, g)) in &at {
        out.extend(format!("{id} 1\n{o:010} {g:05} n \n").bytes());
    }
    out.extend(b"trailer");
    out.extend(dict);
    out.extend(format!("\nstartxref\n{start}\n%%EOF\n").bytes());
    Some(out)
}

/// Page attributes a page may inherit from its parents in the page tree.
const INHERITED: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];

/// Copies inherited attributes onto the page itself so it survives being re-parented.
fn flatten_inherited(doc: &mut Document, page: ObjectId) {
    let mut missing: Vec<&[u8]> = INHERITED.to_vec();
    let mut found: Vec<(Vec<u8>, Object)> = vec![];
    if let Ok(d) = doc.get_dictionary(page) {
        missing.retain(|k| !d.has(k));
    }
    let mut parent = doc.get_dictionary(page).ok().and_then(|d| d.get(b"Parent").ok()).and_then(|o| o.as_reference().ok());
    let mut guard = 0;
    while let (Some(pid), false) = (parent, missing.is_empty()) {
        let Ok(pd) = doc.get_dictionary(pid) else { break };
        missing.retain(|k| match pd.get(k) {
            Ok(v) => {
                found.push((k.to_vec(), v.clone()));
                false
            }
            Err(_) => true,
        });
        parent = pd.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
        guard += 1;
        if guard > 64 {
            break;
        }
    }
    if let Ok(d) = doc.get_dictionary_mut(page) {
        for (k, v) in found {
            d.set(k, v);
        }
    }
}

/// Merges PDFs in the given order. Returns the number of pages.
pub fn merge(paths: &[PathBuf], out: &Path) -> R<u32> {
    if paths.is_empty() {
        return Err("no files".into());
    }
    let mut max_id = 1;
    let mut pages: Vec<(ObjectId, Object)> = vec![];
    let mut objects: BTreeMap<ObjectId, Object> = BTreeMap::new();
    for p in paths {
        let mut doc = load(p).map_err(|e| format!("{}: {e}", p.display()))?;
        if doc.is_encrypted() {
            return Err(format!("{}: encrypted", p.file_name().unwrap_or_default().to_string_lossy()));
        }
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;
        let ids: Vec<ObjectId> = doc.get_pages().into_values().collect(); // page order
        for id in &ids {
            flatten_inherited(&mut doc, *id);
        }
        for id in ids {
            if let Ok(o) = doc.get_object(id) {
                pages.push((id, o.clone()));
            }
        }
        objects.extend(doc.objects);
    }

    let mut out_doc = Document::with_version("1.5");
    let mut catalog: Option<(ObjectId, Object)> = None;
    let mut pages_root: Option<ObjectId> = None;
    for (id, obj) in &objects {
        match obj.type_name().unwrap_or(b"") {
            b"Catalog" => {
                if catalog.is_none() {
                    catalog = Some((*id, obj.clone()));
                }
            }
            b"Pages" => {
                if pages_root.is_none() {
                    pages_root = Some(*id);
                }
            }
            b"Page" | b"Outlines" | b"Outline" => {}
            _ => {
                out_doc.objects.insert(*id, obj.clone());
            }
        }
    }
    let pages_id = pages_root.ok_or("no page tree")?;
    let (catalog_id, catalog_obj) = catalog.ok_or("no catalog")?;
    for (id, obj) in &pages {
        if let Ok(d) = obj.as_dict() {
            let mut d = d.clone();
            d.set("Parent", pages_id);
            out_doc.objects.insert(*id, Object::Dictionary(d));
        }
    }
    out_doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Count" => pages.len() as u32,
            "Kids" => pages.iter().map(|(id, _)| Object::Reference(*id)).collect::<Vec<_>>(),
        }),
    );
    let mut cat = catalog_obj.as_dict().map_err(|e| e.to_string())?.clone();
    cat.set("Pages", pages_id);
    cat.remove(b"Outlines");
    cat.remove(b"PageLabels");
    cat.remove(b"StructTreeRoot");
    out_doc.objects.insert(catalog_id, Object::Dictionary(cat));
    out_doc.trailer.set("Root", catalog_id);
    out_doc.max_id = out_doc.objects.keys().map(|k| k.0).max().unwrap_or(1);
    out_doc.prune_objects();
    out_doc.renumber_objects();
    out_doc.compress();
    out_doc.save(out).map_err(|e| e.to_string())?;
    Ok(pages.len() as u32)
}

/// Keeps only `keep` (1-based page numbers), in the original order.
pub fn extract(path: &Path, keep: &[u32], out: &Path) -> R<u32> {
    let mut doc = load(path)?;
    let total = doc.get_pages().len() as u32;
    let keep: Vec<u32> = keep.iter().copied().filter(|p| *p >= 1 && *p <= total).collect();
    if keep.is_empty() {
        return Err("no pages selected".into());
    }
    let drop: Vec<u32> = (1..=total).filter(|p| !keep.contains(p)).collect();
    doc.delete_pages(&drop);
    doc.prune_objects();
    doc.compress();
    doc.save(out).map_err(|e| e.to_string())?;
    Ok(keep.len() as u32)
}

/// What to draw on one page. Positions are fractions of the visible page, y downwards.
#[derive(serde::Deserialize)]
pub struct PageInk {
    pub page: u32,
    /// Unit square (y up) → PDF user space; already accounts for crop and rotation.
    pub matrix: [f64; 6],
    pub rects: Vec<Mark>,
    pub notes: Vec<Note>,
    /// Transparent PNG (base64) covering the whole page, or empty.
    pub overlay: String,
}
#[derive(serde::Deserialize)]
pub struct Mark {
    pub rect: [f64; 4],
    pub color: String,
}
#[derive(serde::Deserialize)]
pub struct Note {
    pub x: f64,
    pub y: f64,
    pub text: String,
}

fn rgb(hex: &str) -> [f64; 3] {
    let v = u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(0xfacc15);
    [(v >> 16 & 255) as f64 / 255.0, (v >> 8 & 255) as f64 / 255.0, (v & 255) as f64 / 255.0]
}

/// The dictionary under `key`, following a reference, copied so the page owns it.
fn sub_dict(doc: &Document, d: &Dictionary, key: &[u8]) -> Dictionary {
    d.get(key).ok().and_then(|o| doc.dereference(o).ok()).and_then(|(_, o)| o.as_dict().ok()).cloned().unwrap_or_default()
}

/// Writes a copy of `path` with highlights, the ink/text overlay and side notes on its pages.
pub fn annotate(path: &Path, pages: &[PageInk], out: &Path) -> R<()> {
    use base64::Engine;
    let mut doc = load(path)?;
    if doc.is_encrypted() {
        return Err("encrypted".into());
    }
    let ids = doc.get_pages();
    for p in pages {
        let Some(&id) = ids.get(&p.page) else { continue };
        flatten_inherited(&mut doc, id);
        let page = doc.get_dictionary(id).map_err(|e| e.to_string())?.clone();
        let mut res = sub_dict(&doc, &page, b"Resources");
        let [a, b, c, d, e, f] = p.matrix;
        let mut ops = format!("\nQ q {a:.4} {b:.4} {c:.4} {d:.4} {e:.4} {f:.4} cm\n");
        if !p.rects.is_empty() {
            let mut gs = sub_dict(&doc, &res, b"ExtGState");
            gs.set("MkHl", dictionary! { "Type" => "ExtGState", "BM" => "Multiply", "ca" => 0.45 });
            res.set("ExtGState", gs);
            ops += "q /MkHl gs\n";
            for m in &p.rects {
                let ([x, y, w, h], [r, g, bl]) = (m.rect, rgb(&m.color));
                ops += &format!("{r:.3} {g:.3} {bl:.3} rg {x:.5} {:.5} {w:.5} {h:.5} re f\n", 1.0 - y - h);
            }
            ops += "Q\n";
        }
        if !p.overlay.is_empty() {
            let png = base64::engine::general_purpose::STANDARD.decode(&p.overlay).map_err(|e| e.to_string())?;
            let img = image::load_from_memory(&png).map_err(|e| e.to_string())?.to_rgba8();
            let (w, h) = (img.width() as i64, img.height() as i64);
            let (mut color, mut alpha) = (Vec::with_capacity((w * h * 3) as usize), Vec::with_capacity((w * h) as usize));
            for px in img.pixels() {
                color.extend_from_slice(&px.0[..3]);
                alpha.push(px.0[3]);
            }
            let dict = |cs: &str| dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => w, "Height" => h, "ColorSpace" => cs, "BitsPerComponent" => 8 };
            let mask = doc.add_object(Stream::new(dict("DeviceGray"), alpha));
            let mut cd = dict("DeviceRGB");
            cd.set("SMask", mask);
            let im = doc.add_object(Stream::new(cd, color));
            let mut xo = sub_dict(&doc, &res, b"XObject");
            xo.set("MkInk", im);
            res.set("XObject", xo);
            ops += "/MkInk Do\n";
        }
        ops += "Q\n";

        let mut contents = vec![Object::Reference(doc.add_object(Stream::new(dictionary! {}, b"q\n".to_vec())))];
        match page.get(b"Contents") {
            Ok(Object::Array(v)) => contents.extend(v.iter().cloned()),
            Ok(o @ Object::Reference(_)) => match doc.dereference(o) {
                Ok((_, Object::Array(v))) => contents.extend(v.iter().cloned()),
                _ => contents.push(o.clone()),
            },
            _ => {}
        }
        contents.push(Object::Reference(doc.add_object(Stream::new(dictionary! {}, ops.into_bytes()))));

        let mut annots = page.get(b"Annots").ok().and_then(|o| doc.dereference(o).ok()).and_then(|(_, o)| o.as_array().ok()).cloned().unwrap_or_default();
        for n in &p.notes {
            let (x, y) = (n.x, 1.0 - n.y);
            let (px, py) = (a * x + c * y + e, b * x + d * y + f);
            let text: Vec<u8> = [0xfe, 0xff].into_iter().chain(n.text.encode_utf16().flat_map(|u| u.to_be_bytes())).collect();
            let note = doc.add_object(dictionary! {
                "Type" => "Annot", "Subtype" => "Text", "Name" => "Note", "F" => 4,
                "Rect" => vec![px.into(), (py - 20.0).into(), (px + 20.0).into(), py.into()],
                "C" => vec![1.0.into(), 0.8.into(), 0.1.into()],
                "Contents" => Object::String(text, lopdf::StringFormat::Hexadecimal),
            });
            annots.push(note.into());
        }
        let pd = doc.get_dictionary_mut(id).map_err(|e| e.to_string())?;
        pd.set("Resources", res);
        pd.set("Contents", contents);
        if !annots.is_empty() {
            pd.set("Annots", annots);
        }
    }
    doc.compress();
    doc.save(out).map_err(|e| e.to_string())?;
    Ok(())
}

/// Turns notebook / board photos into a "scanned" page: grey, white paper, dark ink.
fn scan_look(img: DynamicImage) -> DynamicImage {
    let mut g = img.to_luma8();
    let mut hist = [0u32; 256];
    for p in g.pixels() {
        hist[p.0[0] as usize] += 1;
    }
    let n = g.pixels().len() as u32;
    let pct = |q: f64| {
        let target = (n as f64 * q) as u32;
        let mut acc = 0;
        for (i, h) in hist.iter().enumerate() {
            acc += h;
            if acc >= target {
                return i as f64;
            }
        }
        255.0
    };
    let (lo, hi) = (pct(0.02), pct(0.80)); // most of a page is paper: stretch it to white
    let span = (hi - lo).max(20.0);
    for p in g.pixels_mut() {
        let v = ((p.0[0] as f64 - lo) / span * 255.0).clamp(0.0, 255.0);
        p.0[0] = (255.0 * (v / 255.0).powf(1.6)) as u8; // deepen the ink
    }
    DynamicImage::ImageLuma8(g)
}

/// Images → PDF. `a4`: fit each image on an A4 page (landscape for wide images),
/// otherwise the page takes the image's own proportions. Phone EXIF rotation is applied.
pub fn images_to_pdf(paths: &[PathBuf], out: &Path, a4: bool, enhance: bool) -> R<u32> {
    if paths.is_empty() {
        return Err("no images".into());
    }
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut kids = vec![];
    for p in paths {
        let mut dec = ImageReader::open(p).map_err(|e| e.to_string())?.with_guessed_format().map_err(|e| e.to_string())?.into_decoder().map_err(|e| format!("{}: {e}", p.display()))?;
        let orient = dec.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
        let mut img = DynamicImage::from_decoder(dec).map_err(|e| e.to_string())?;
        img.apply_orientation(orient);
        // keep files small: phone photos are huge
        let (w0, h0) = img.dimensions();
        if w0.max(h0) > 2400 {
            img = img.resize(2400, 2400, image::imageops::FilterType::Lanczos3);
        }
        if enhance {
            img = scan_look(img);
        }
        let gray = matches!(img, DynamicImage::ImageLuma8(_));
        let (w, h) = img.dimensions();
        let mut jpg = vec![];
        let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut jpg), 86);
        if gray {
            img.to_luma8().write_with_encoder(enc).map_err(|e| e.to_string())?;
        } else {
            img.to_rgb8().write_with_encoder(enc).map_err(|e| e.to_string())?;
        }
        let img_id = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image", "Width" => w as i64, "Height" => h as i64,
                "ColorSpace" => if gray { "DeviceGray" } else { "DeviceRGB" }, "BitsPerComponent" => 8, "Filter" => "DCTDecode",
            },
            jpg,
        ).with_compression(false));

        let (pw, ph) = if a4 { if w > h { (842.0, 595.0) } else { (595.0, 842.0) } } else { (w as f64 * 72.0 / 150.0, h as f64 * 72.0 / 150.0) };
        let margin = if a4 { 18.0 } else { 0.0 };
        let s = ((pw - 2.0 * margin) / w as f64).min((ph - 2.0 * margin) / h as f64);
        let (dw, dh) = (w as f64 * s, h as f64 * s);
        let (x, y) = ((pw - dw) / 2.0, (ph - dh) / 2.0);
        let content = format!("q {dw:.2} 0 0 {dh:.2} {x:.2} {y:.2} cm /Im0 Do Q");
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.into_bytes()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), pw.into(), ph.into()],
            "Contents" => content_id, "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => img_id } },
        });
        kids.push(Object::Reference(page_id));
    }
    let count = kids.len() as u32;
    doc.objects.insert(pages_id, Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }));
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    doc.trailer.set("Root", catalog);
    doc.compress();
    doc.save(out).map_err(|e| e.to_string())?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("muthakir-pdf-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d.join(n)
    }

    fn photo(path: &Path, w: u32, h: u32) {
        let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 255) as u8, (y % 255) as u8, 200]));
        img.save(path).unwrap();
    }

    #[test]
    fn damaged_cross_reference_is_rebuilt() {
        // what the scanner app does: digits of the table written as 0x60 + digit
        let page = |c: u32| format!("<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents {c} 0 R>>");
        let body = [
            "<</Type/Catalog/Pages 2 0 R>>".to_string(),
            "<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>".into(),
            page(5),
            page(5),
            "<</Length 27>>stream\n q 9 0 obj 1 0 0 rg f Q    \nendstream".into(), // looks like an object inside a stream
        ];
        let mut b = String::from("%PDF-1.4\n");
        for (i, o) in body.iter().enumerate() {
            b += &format!("{} 0 obj\n{o}\nendobj\n", i + 1);
        }
        let at = b.len();
        b += "xref\n0 2\n`````````` feece f \n````````c` ````` n \n";
        b += &format!("trailer\n<</Root 1 0 R/Size 6>>\nstartxref\n{at}\n%%EOF\n");
        let bad = tmp("damaged.pdf");
        std::fs::write(&bad, &b).unwrap();
        assert!(Document::load(&bad).is_err());
        assert_eq!(load(&bad).unwrap().get_pages().len(), 2);
        assert_eq!(extract(&bad, &[2], &tmp("from-damaged.pdf")).unwrap(), 1);
    }

    #[test]
    #[ignore] // run by hand against a folder of real PDFs: MK_PDFS=<dir>
    fn annotate_real_files() {
        fn walk(d: &Path, out: &mut Vec<PathBuf>) {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("pdf")) { out.push(p) }
            }
        }
        let mut v = vec![];
        walk(Path::new(&std::env::var("MK_PDFS").unwrap()), &mut v);
        for (i, p) in v.iter().enumerate() {
            let ink = PageInk { page: 1, matrix: [595.0, 0.0, 0.0, 842.0, 0.0, 0.0], rects: vec![Mark { rect: [0.1, 0.1, 0.5, 0.05], color: "#60a5fa".into() }], notes: vec![], overlay: String::new() };
            let out = tmp(&format!("real-{i}.pdf"));
            let r = annotate(p, &[ink], &out).and_then(|_| Document::load(&out).map(|d| d.get_pages().len()).map_err(|e| format!("reload: {e}")));
            println!("{:?} {}", r, p.file_name().unwrap().to_string_lossy());
        }
    }

    #[test]
    fn annotated_copy_keeps_original_and_adds_layers() {
        use base64::Engine;
        let a = tmp("ink.jpg");
        photo(&a, 700, 1000);
        let src = tmp("ink-src.pdf");
        images_to_pdf(&[a.clone(), a], &src, true, false).unwrap();
        let before = std::fs::read(&src).unwrap();
        let mut png = vec![];
        image::RgbaImage::from_fn(60, 80, |x, _| image::Rgba([200, 0, 0, if x < 30 { 255 } else { 0 }])).write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let ink = PageInk {
            page: 2,
            matrix: [595.0, 0.0, 0.0, 842.0, 0.0, 0.0],
            rects: vec![Mark { rect: [0.1, 0.1, 0.5, 0.05], color: "#60a5fa".into() }],
            notes: vec![Note { x: 0.1, y: 0.1, text: "قانون مهم".into() }],
            overlay: base64::engine::general_purpose::STANDARD.encode(png),
        };
        let out = tmp("ink-out.pdf");
        annotate(&src, &[ink], &out).unwrap();
        assert_eq!(std::fs::read(&src).unwrap(), before);
        let doc = Document::load(&out).unwrap();
        let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
        assert_eq!(pages.len(), 2);
        assert!(!doc.get_dictionary(pages[0]).unwrap().has(b"Annots"));
        let pd = doc.get_dictionary(pages[1]).unwrap();
        let xo = sub_dict(&doc, &sub_dict(&doc, pd, b"Resources"), b"XObject");
        assert!(xo.has(b"Im0") && xo.has(b"MkInk")); // old picture kept, new layer added
        let body = String::from_utf8_lossy(&doc.get_page_content(pages[1]).unwrap()).into_owned();
        assert!(body.contains("/Im0 Do") && body.contains("/MkHl gs") && body.contains("/MkInk Do"));
        assert_eq!(pd.get(b"Annots").unwrap().as_array().unwrap().len(), 1);
    }

    #[test]
    fn images_merge_and_extract_round_trip() {
        let (a, b) = (tmp("a.jpg"), tmp("b.png"));
        photo(&a, 800, 1100);
        photo(&b, 1200, 700);
        // images → PDF (2 pages), with and without the scan look
        let p1 = tmp("notes.pdf");
        assert_eq!(images_to_pdf(&[a.clone(), b.clone()], &p1, true, false).unwrap(), 2);
        let p2 = tmp("scan.pdf");
        assert_eq!(images_to_pdf(&[a], &p2, false, true).unwrap(), 1);
        // merge 2 + 1 = 3 pages, in order
        let m = tmp("merged.pdf");
        assert_eq!(merge(&[p1.clone(), p2.clone()], &m).unwrap(), 3);
        let doc = Document::load(&m).unwrap();
        assert_eq!(doc.get_pages().len(), 3);
        // second page of the merge is landscape (from b.png)
        let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
        let mb = doc.get_dictionary(pages[1]).unwrap().get(b"MediaBox").unwrap().as_array().unwrap().clone();
        assert!(mb[2].as_float().unwrap() > mb[3].as_float().unwrap());
        // keep pages 1 and 3
        let e = tmp("exam.pdf");
        assert_eq!(extract(&m, &[1, 3], &e).unwrap(), 2);
        assert_eq!(Document::load(&e).unwrap().get_pages().len(), 2);
        // and the result is readable by the text extractor used for search
        assert!(pdf_extract::extract_text_by_pages(&e).is_ok());
    }

    #[test]
    #[ignore] // MK_PAYLOAD=<folder with src.pdf and payload.json from the reader>
    fn annotate_payload() {
        let d = PathBuf::from(std::env::var("MK_PAYLOAD").unwrap());
        let pages: Vec<PageInk> = serde_json::from_slice(&std::fs::read(d.join("payload.json")).unwrap()).unwrap();
        annotate(&d.join("src.pdf"), &pages, &d.join("out.pdf")).unwrap();
    }
}
