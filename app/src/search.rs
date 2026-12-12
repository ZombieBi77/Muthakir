//! Fast, Arabic-aware full-text search over subjects, lectures, notes, formula
//! summaries, links, file names and the *contents* of PDF / Word / PowerPoint files.

use crate::index::Index;
use crate::model::{Data, Hit};
use unicode_normalization::UnicodeNormalization;

/// NFKC (turns PDF Arabic presentation forms like "ﻻ" back into letters), then
/// unifies Arabic letter variants and strips diacritics, so "إحصاء" matches "احصاء".
pub fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.nfkc() {
        match c {
            '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{0640}' => {} // tashkeel + tatweel
            'أ' | 'إ' | 'آ' | 'ٱ' => out.push('ا'),
            'ة' => out.push('ه'),
            'ى' => out.push('ي'),
            'ؤ' => out.push('و'),
            'ئ' => out.push('ي'),
            '٠'..='٩' => out.push(char::from_u32(c as u32 - 0x0660 + '0' as u32).unwrap()),
            '\n' | '\r' | '\t' => out.push(' '),
            _ => out.extend(c.to_lowercase()),
        }
    }
    out
}

/// Snippet around the match, taken from the normalised text (which keeps the
/// same words, just with unified letters) so offsets always line up.
fn snippet_norm(norm: &str, pos: usize, qlen: usize) -> String {
    let chars: Vec<char> = norm.chars().collect();
    let cpos = norm[..pos].chars().count();
    let start = cpos.saturating_sub(40);
    let end = (cpos + qlen + 60).min(chars.len());
    let mut s: String = chars[start..end].iter().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    if start > 0 {
        s.insert(0, '…');
    }
    if end < chars.len() {
        s.push('…');
    }
    s
}

/// A query as separate words: an item matches when it contains every word (or part of it),
/// in any order and anywhere in its text. `loose` accepts any one of the words.
struct Query {
    phrase: String,
    /// each word with the other spellings that count as the same word
    words: Vec<Vec<String>>,
    loose: bool,
}

impl Query {
    fn new(q: &str) -> Query {
        let norm = normalize(q);
        let list: Vec<&str> = norm.split_whitespace().collect();
        let words = list
            .iter()
            .map(|w| {
                let mut v = vec![w.to_string()];
                // "المؤقت" also finds "مؤقت" (the other way round already works)
                if let Some(bare) = w.strip_prefix("ال").filter(|b| b.chars().count() >= 3) {
                    v.push(bare.to_string());
                }
                v
            })
            .collect();
        Query { phrase: list.join(" "), words, loose: false }
    }

    /// Some PDFs store Arabic in visual (reversed) order: the same query, letters reversed.
    fn reversed(&self) -> Option<Query> {
        let rev = |s: &String| s.chars().rev().collect::<String>();
        self.phrase.chars().any(|c| ('\u{0600}'..='\u{06FF}').contains(&c)).then(|| Query {
            phrase: rev(&self.phrase),
            words: self.words.iter().map(|v| v.iter().map(rev).collect()).collect(),
            loose: self.loose,
        })
    }

    /// 0 = no match; more words found, whole phrase, whole words → higher.
    fn score(&self, norm: &str) -> u32 {
        if norm.contains(&self.phrase) {
            return 100 + whole_word(norm, &self.phrase) as u32 * 10;
        }
        let found = self.words.iter().filter(|w| w.iter().any(|v| (!self.loose || v.chars().count() >= 3) && norm.contains(v.as_str()))).count() as u32;
        if found == self.words.len() as u32 || self.loose { found * 10 } else { 0 }
    }

    /// Score and the piece of text around the match.
    fn find(&self, norm: &str) -> Option<(u32, String)> {
        let score = self.score(norm);
        if score == 0 {
            return None;
        }
        let at = |w: &str| norm.find(w).map(|p| (p, w.chars().count()));
        let (pos, len) = at(&self.phrase).or_else(|| self.words.iter().flatten().filter_map(|w| at(w)).min())?;
        Some((score, snippet_norm(norm, pos, len)))
    }
}

fn whole_word(text: &str, w: &str) -> bool {
    text.match_indices(w).any(|(i, _)| {
        !text[..i].chars().next_back().is_some_and(char::is_alphanumeric) && !text[i + w.len()..].chars().next().is_some_and(char::is_alphanumeric)
    })
}

pub fn run(data: &Data, index: &Index, query: &str) -> Vec<Hit> {
    let mut q = Query::new(query);
    if q.phrase.is_empty() {
        return vec![];
    }
    let hits = run_query(data, index, &q);
    if !hits.is_empty() || q.words.len() < 2 {
        return hits;
    }
    q.loose = true; // nothing has all the words: show what has some of them
    run_query(data, index, &q)
}

fn run_query(data: &Data, index: &Index, q: &Query) -> Vec<Hit> {
    let mut hits: Vec<(u32, Hit)> = Vec::new();
    let hit = |kind: &str, sid: &str, lid: &str, title: &str, snip: String| Hit {
        kind: kind.into(),
        subject_id: sid.into(),
        lecture_id: lid.into(),
        title: title.into(),
        snippet: snip,
        file_id: String::new(),
        path: String::new(),
        page: 0,
    };

    for s in &data.subjects {
        if let Some((n, _)) = q.find(&normalize(&format!("{} {}", s.name, s.code))) {
            hits.push((n + 5, hit("subject", &s.id, "", &s.name, s.code.clone())));
        }
        for f in &s.files {
            if let Some((n, _)) = q.find(&normalize(&f.name)) {
                let mut h = hit("file", &s.id, "", &f.name, s.name.clone());
                h.file_id = f.id.clone();
                h.path = f.path.clone();
                hits.push((n, h));
            }
        }
    }
    for l in &data.lectures {
        if let Some((n, _)) = q.find(&normalize(&l.title)) {
            hits.push((n + 4, hit("lecture", &l.subject_id, &l.id, &l.title, String::new())));
        }
        if let Some((n, sn)) = q.find(&normalize(&l.notes)) {
            hits.push((n + 3, hit("note", &l.subject_id, &l.id, &l.title, sn)));
        }
        if let Some((n, sn)) = q.find(&normalize(&l.formulas)) {
            hits.push((n + 3, hit("formula", &l.subject_id, &l.id, &l.title, sn)));
        }
        for k in &l.links {
            if let Some((n, _)) = q.find(&normalize(&format!("{} {}", k.title, k.url))) {
                let mut h = hit("link", &l.subject_id, &l.id, &k.title, l.title.clone());
                h.path = k.url.clone();
                hits.push((n, h));
            }
        }
        for f in &l.files {
            if let Some((n, _)) = q.find(&normalize(&f.name)) {
                let mut h = hit("file", &l.subject_id, &l.id, &f.name, l.title.clone());
                h.file_id = f.id.clone();
                h.path = f.path.clone();
                hits.push((n, h));
            }
        }
    }

    for c in &data.cheats {
        if let Some((n, sn)) = q.find(&normalize(&c.text)) {
            hits.push((n + 3, hit("cheat", &c.subject_id, &c.lecture_id, &c.source, sn)));
        }
    }
    // notes written on a file: at a moment of a video, or on a PDF page (note, quoted text, text box)
    let mut on_file = |kind: &str, file_id: &str, text: &str, page: u32| {
        let Some((n, sn)) = q.find(&normalize(text)) else { return };
        let owner = data
            .lectures
            .iter()
            .find_map(|l| l.files.iter().find(|f| f.id == file_id).map(|f| (l.subject_id.as_str(), l.id.as_str(), f)))
            .or_else(|| data.subjects.iter().find_map(|s| s.files.iter().find(|f| f.id == file_id).map(|f| (s.id.as_str(), "", f))))
            .or_else(|| data.questions.iter().find_map(|q| q.files.iter().chain(&q.solutions).find(|f| f.id == file_id).map(|f| (q.subject_id.as_str(), "", f))));
        if let Some((sid, lid, f)) = owner {
            let mut h = hit(kind, sid, lid, &f.name, sn);
            h.file_id = f.id.clone();
            h.path = f.path.clone();
            h.page = page;
            hits.push((n + 3, h));
            return;
        }
        // a note on a YouTube link ("link", or "link:video" inside a playlist)
        let link_id = file_id.split(':').next().unwrap_or_default();
        let link = data
            .lectures
            .iter()
            .find_map(|l| l.links.iter().find(|k| k.id == link_id).map(|k| (l.subject_id.as_str(), l.id.as_str(), k)))
            .or_else(|| data.subjects.iter().find_map(|s| s.links.iter().find(|k| k.id == link_id).map(|k| (s.id.as_str(), "", k))));
        if let Some((sid, lid, k)) = link {
            let mut h = hit(kind, sid, lid, &k.title, sn);
            h.path = k.url.clone();
            h.file_id = file_id.to_string();
            h.page = page;
            hits.push((n + 3, h));
        }
    };
    for n in &data.video_notes {
        on_file("vnote", &n.file_id, &n.text, n.time.max(0.0) as u32);
    }
    for a in &data.annotations {
        on_file("mark", &a.file_id, &format!("{} {}", a.note, a.text), a.page);
    }
    for qn in &data.questions {
        let body = format!("{} {} {}", qn.title, qn.year, qn.answer);
        if let Some((n, sn)) = q.find(&normalize(&body)) {
            let mut h = hit("question", &qn.subject_id, "", &qn.title, sn);
            h.file_id = qn.id.clone(); // question id, used by the UI to open it
            hits.push((n, h));
        }
    }

    // Inside documents (Arabic is also tried reversed, see `reversed`).
    let rev = q.reversed();
    let docs = index.docs.read().unwrap();
    let owners = data
        .subjects
        .iter()
        .flat_map(|s| s.files.iter().map(move |f| (f, s.id.as_str(), "")))
        .chain(data.lectures.iter().flat_map(|l| l.files.iter().map(move |f| (f, l.subject_id.as_str(), l.id.as_str()))))
        .chain(data.questions.iter().flat_map(|q| q.files.iter().chain(q.solutions.iter()).map(move |f| (f, q.subject_id.as_str(), ""))));
    let mut page_hits = Vec::new();
    for (f, sid, lid) in owners {
        let Some(doc) = docs.get(&f.id) else { continue };
        let mut pages = Vec::new();
        for (i, norm) in doc.norm.iter().enumerate() {
            if let Some((n, sn)) = q.find(norm).or_else(|| rev.as_ref().and_then(|r| r.find(norm))) {
                let mut h = hit("page", sid, lid, &f.name, sn);
                h.file_id = f.id.clone();
                h.path = f.path.clone();
                h.page = i as u32 + 1;
                pages.push((n, h));
            }
        }
        pages.sort_by_key(|(n, _)| std::cmp::Reverse(*n)); // stable: equal pages stay in order
        page_hits.extend(pages.into_iter().take(8));
    }
    for list in [&mut hits, &mut page_hits] {
        list.sort_by_key(|(n, _)| std::cmp::Reverse(*n));
    }
    hits.truncate(40);
    hits.into_iter().chain(page_hits.into_iter().take(80)).map(|(_, h)| h).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Annotation, FileItem, Lecture, Subject};

    fn kinds(d: &Data, q: &str) -> Vec<String> {
        run(d, &Index::default(), q).into_iter().map(|h| h.kind).collect()
    }

    #[test]
    fn one_word_or_part_of_it_finds_the_note() {
        let file = FileItem { id: "f".into(), name: "Lec1.pdf".into(), ..Default::default() };
        let d = Data {
            subjects: vec![Subject { id: "s".into(), name: "أنظمة تشغيل".into(), files: vec![file], ..Default::default() }],
            lectures: vec![Lecture { id: "l".into(), subject_id: "s".into(), title: "Lecture 1".into(), notes: "النواة هي الجزء الأساسي، والأستاذ أكد على المؤقتات بالامتحان".into(), ..Default::default() }],
            annotations: vec![
                Annotation { id: "a".into(), file_id: "f".into(), page: 4, note: "هذا تعريف مهم".into(), ..Default::default() },
                Annotation { id: "b".into(), file_id: "f".into(), page: 7, kind: "text".into(), text: "قانون أوم".into(), ..Default::default() },
            ],
            ..Default::default()
        };
        for q in ["نواة", "النواه", "مؤقت", "المؤقت", "أساسي", "امتحان النواة", "الأستاذ اساسي"] {
            assert_eq!(kinds(&d, q), ["note"], "{q}");
        }
        assert_eq!(kinds(&d, "تعريف"), ["mark"]);
        let h = run(&d, &Index::default(), "اوم");
        assert_eq!((h[0].kind.as_str(), h[0].page, h[0].file_id.as_str()), ("mark", 7, "f"));
        assert_eq!(kinds(&d, "تشغيل"), ["subject"]);
        assert_eq!(kinds(&d, "نواة كلمةغيرموجودة"), ["note"]); // falls back to any of the words
        assert!(kinds(&d, "كيمياء").is_empty());
        // a note written while watching a YouTube link leads back to its minute
        let mut d = d;
        d.lectures[0].links.push(crate::model::Link { id: "k".into(), title: "شرح".into(), url: "https://youtu.be/aaaaaaaaaaa".into(), ..Default::default() });
        d.video_notes.push(crate::model::VideoNote { id: "v".into(), file_id: "k:bbbbbbbbbbb".into(), time: 95.0, text: "مثال التحويل".into(), ..Default::default() });
        let h = run(&d, &Index::default(), "تحويل");
        assert_eq!((h[0].kind.as_str(), h[0].page, h[0].file_id.as_str()), ("vnote", 95, "k:bbbbbbbbbbb"));
    }
}
