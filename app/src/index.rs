//! Full-text index of lecture material: PDF (per page), Word, PowerPoint (per slide),
//! plain text. Extraction runs in parallel on all cores (rayon) and is cached on disk,
//! so each file is only parsed once.

use crate::search::normalize;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

#[derive(Serialize, Deserialize)]
struct Cached {
    pages: Vec<String>,
}

pub struct Doc {
    pub pages: Vec<String>,
    pub norm: Vec<String>,
}

#[derive(Default)]
pub struct Index {
    dir: PathBuf,
    pub docs: RwLock<HashMap<String, Doc>>,
}

pub fn indexable(name: &str) -> bool {
    matches!(ext(name).as_str(), "pdf" | "docx" | "pptx" | "txt" | "md")
}

fn ext(name: &str) -> String {
    Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

/// Text of the `<a:t>` / `<w:t>` runs of an Office XML part, paragraphs on new lines.
fn xml_text(xml: &str) -> String {
    let mut out = String::new();
    let mut rest = xml;
    while let Some(lt) = rest.find('<') {
        let text = &rest[..lt];
        if !text.is_empty() {
            out.push_str(&text.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'"));
        }
        let Some(gt) = rest[lt..].find('>') else { break };
        let tag = &rest[lt + 1..lt + gt];
        if tag.starts_with("/w:p") || tag.starts_with("/a:p") || tag.starts_with("w:br") || tag.starts_with("w:tab") {
            out.push('\n');
        }
        rest = &rest[lt + gt + 1..];
    }
    out
}

fn extract(path: &Path) -> Option<Vec<String>> {
    let name = path.to_string_lossy();
    match ext(&name).as_str() {
        "pdf" => pdf_extract::extract_text_by_pages(path).ok(),
        "txt" | "md" => fs::read_to_string(path).ok().map(|s| vec![s]),
        "docx" => {
            let mut z = zip::ZipArchive::new(fs::File::open(path).ok()?).ok()?;
            let mut s = String::new();
            z.by_name("word/document.xml").ok()?.read_to_string(&mut s).ok()?;
            Some(vec![xml_text(&s)])
        }
        "pptx" => {
            let mut z = zip::ZipArchive::new(fs::File::open(path).ok()?).ok()?;
            let mut slides: Vec<(u32, String)> = z
                .file_names()
                .filter_map(|n| {
                    let num = n.strip_prefix("ppt/slides/slide")?.strip_suffix(".xml")?.parse().ok()?;
                    Some((num, n.to_string()))
                })
                .collect();
            slides.sort();
            let mut pages = vec![];
            for (_, n) in slides {
                let mut s = String::new();
                z.by_name(&n).ok()?.read_to_string(&mut s).ok()?;
                pages.push(xml_text(&s));
            }
            Some(pages)
        }
        _ => None,
    }
}

impl Index {
    pub fn new(dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&dir);
        Self { dir, docs: RwLock::new(HashMap::new()) }
    }

    fn cache_path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    fn insert(&self, id: &str, pages: Vec<String>) {
        let norm = pages.iter().map(|p| normalize(p)).collect();
        self.docs.write().unwrap().insert(id.to_string(), Doc { pages, norm });
    }

    /// Loads cached text or extracts it. Returns true if the file has text.
    pub fn ensure(&self, id: &str, path: &str) -> bool {
        if self.docs.read().unwrap().contains_key(id) {
            return true;
        }
        let cp = self.cache_path(id);
        if let Some(c) = fs::read(&cp).ok().and_then(|b| serde_json::from_slice::<Cached>(&b).ok()) {
            self.insert(id, c.pages);
            return true;
        }
        // PDF parsers can panic on malformed files: contain it.
        let p = PathBuf::from(path);
        let pages = std::panic::catch_unwind(|| extract(&p)).ok().flatten().unwrap_or_default();
        // cache even empty results (e.g. scanned PDFs) so we don't re-parse every launch
        let _ = fs::write(&cp, serde_json::to_vec(&Cached { pages: pages.clone() }).unwrap_or_default());
        let has = pages.iter().any(|p| !p.trim().is_empty());
        self.insert(id, pages);
        has
    }

    /// Indexes many files on all cores; `progress(done, total)` is called as files finish.
    pub fn ensure_all(&self, files: Vec<(String, String)>, progress: impl Fn(usize, usize) + Sync) {
        let todo: Vec<_> = files.into_iter().filter(|(id, _)| !self.docs.read().unwrap().contains_key(id)).collect();
        let total = todo.len();
        if total == 0 {
            return;
        }
        let done = std::sync::atomic::AtomicUsize::new(0);
        todo.par_iter().for_each(|(id, path)| {
            self.ensure(id, path);
            let n = done.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
            progress(n, total);
        });
    }

    pub fn remove(&self, id: &str) {
        self.docs.write().unwrap().remove(id);
        let _ = fs::remove_file(self.cache_path(id));
    }

    pub fn pages(&self, id: &str) -> usize {
        self.docs.read().unwrap().get(id).map(|d| d.pages.iter().filter(|p| !p.trim().is_empty()).count()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// Hand-built PDF with one line of text per page (correct xref offsets).
    fn make_pdf(pages: &[&str]) -> Vec<u8> {
        let n = pages.len();
        let mut objs: Vec<String> = vec![];
        objs.push("<< /Type /Catalog /Pages 2 0 R >>".into());
        let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", 4 + i * 2)).collect();
        objs.push(format!("<< /Type /Pages /Kids [{}] /Count {n} >>", kids.join(" ")));
        objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into());
        for (i, text) in pages.iter().enumerate() {
            objs.push(format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>", 5 + i * 2));
            let stream = format!("BT /F1 18 Tf 20 200 Td ({text}) Tj ET");
            objs.push(format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()));
        }
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offs = vec![];
        for (i, o) in objs.iter().enumerate() {
            offs.push(out.len());
            write!(out, "{} 0 obj\n{o}\nendobj\n", i + 1).unwrap();
        }
        let xref = out.len();
        write!(out, "xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).unwrap();
        for o in offs {
            write!(out, "{o:010} 00000 n \n").unwrap();
        }
        write!(out, "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).unwrap();
        out
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("muthakir-test-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d.join(name)
    }

    #[test]
    fn pdf_pages_are_indexed_and_found_by_page() {
        let p = tmp("lecture.pdf");
        fs::write(&p, make_pdf(&["Introduction to mechanics", "Newton second law F = m a", "Energy conservation"])).unwrap();
        let idx = Index::new(tmp("idx"));
        assert!(idx.ensure("f1", p.to_str().unwrap()));
        let docs = idx.docs.read().unwrap();
        let d = docs.get("f1").unwrap();
        assert_eq!(d.pages.len(), 3);
        let hit = d.norm.iter().position(|t| t.contains("newton second")).map(|i| i + 1);
        assert_eq!(hit, Some(2));
        drop(docs);
        // second call is served from the on-disk cache
        let idx2 = Index::new(tmp("idx"));
        assert!(idx2.ensure("f1", "does-not-exist.pdf"));
        assert_eq!(idx2.pages("f1"), 3);
    }

    #[test]
    fn docx_text_is_extracted() {
        let p = tmp("notes.docx");
        let mut z = zip::ZipWriter::new(fs::File::create(&p).unwrap());
        z.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all("<w:document><w:body><w:p><w:r><w:t>قانون نيوتن الثاني</w:t></w:r></w:p><w:p><w:r><w:t>F = m a</w:t></w:r></w:p></w:body></w:document>".as_bytes()).unwrap();
        z.finish().unwrap();
        let pages = extract(&p).unwrap();
        assert!(pages[0].contains("قانون نيوتن الثاني"));
        assert!(pages[0].contains("F = m a"));
    }

    #[test]
    fn broken_pdf_does_not_crash() {
        let p = tmp("broken.pdf");
        fs::write(&p, b"%PDF-1.4 garbage").unwrap();
        let idx = Index::new(tmp("idx-broken"));
        assert!(!idx.ensure("bad", p.to_str().unwrap()));
    }

    #[test]
    fn arabic_normalisation() {
        use crate::search::normalize;
        assert_eq!(normalize("إحصاءٌ"), normalize("احصاء"));
        assert_eq!(normalize("المادة"), "الماده");
        // presentation forms as produced by many PDFs: ﻗﺎﻧﻮﻥ → قانون
        assert_eq!(normalize("ﻗﺎﻧﻮﻥ"), "قانون");
    }
}
