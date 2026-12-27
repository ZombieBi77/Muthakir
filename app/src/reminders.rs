//! Decides which reminders are due right now. Pure logic (no clock, no I/O) so it can be
//! tested; the background loop in main.rs calls `due` every 30 seconds and shows them.
//! Every rule only fires inside a short window, so starting the app late never
//! replays a pile of stale reminders.

use crate::model::{Data, Exam, Lecture};
use crate::schedule::parse_at;
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use std::collections::HashMap;
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub key: String,
    /// "class" | "attendance" | "exam" | "study"
    pub kind: String,
    pub title: String,
    pub body: String,
    pub subject_id: String,
    /// what tapping it opens: "lecture:<id>", "subject:<id>" or "focus"
    pub open: String,
}

pub fn hm(s: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(s.trim(), "%H:%M").ok()
}

/// How long after a class ends we still ask "did you attend?".
const ASK_WINDOW_H: i64 = 4;

pub fn due(d: &Data, now: NaiveDateTime) -> Vec<Reminder> {
    let s = &d.settings;
    if !s.reminders {
        return vec![];
    }
    let ar = s.lang != "en";
    let today = now.date();
    let date = today.format("%Y-%m-%d").to_string();
    let name = |id: &str| d.subjects.iter().find(|x| x.id == id).map(|x| format!("{} {}", x.icon, x.name).trim().to_string()).unwrap_or_default();
    let archived = |sid: &str| {
        let sem = d.subjects.iter().find(|x| x.id == sid).map(|x| x.semester_id.as_str()).unwrap_or("");
        d.semesters.iter().any(|m| m.id == sem && m.archived)
    };
    let mut out = Vec::new();

    // classes today: "starts soon" and, once over, "did you attend?"
    let wd = today.weekday().num_days_from_sunday();
    let suspended = s.classes_off_on(&date);
    for c in d.classes.iter().filter(|c| !suspended && c.weekday == wd && !archived(&c.subject_id)) {
        let (Some(st), Some(en)) = (hm(&c.start), hm(&c.end)) else { continue };
        let start = today.and_time(st);
        let end = today.and_time(en);
        let lead = Duration::minutes(s.class_lead.max(1) as i64);
        if now >= start - lead && now < start {
            let mins = (start - now).num_minutes().max(1);
            let room = if c.room.is_empty() { String::new() } else if ar { format!(" · القاعة {}", c.room) } else { format!(" · room {}", c.room) };
            out.push(Reminder {
                key: format!("class|{date}|{}", c.id),
                kind: "class".into(),
                title: if ar { format!("📚 {} بعد {mins} دقيقة", name(&c.subject_id)) } else { format!("📚 {} in {mins} min", name(&c.subject_id)) },
                body: format!("{}–{}{room}", c.start, c.end),
                subject_id: c.subject_id.clone(),
                open: String::new(),
            });
        }
        let akey = format!("{date}|{}", c.id);
        if now >= end && now < end + Duration::hours(ASK_WINDOW_H) && !d.attendance.contains_key(&akey) {
            out.push(Reminder {
                key: format!("att|{akey}"),
                kind: "attendance".into(),
                title: if ar { format!("✋ حضرت محاضرة {} اليوم؟", name(&c.subject_id)) } else { format!("✋ Did you attend {} today?", name(&c.subject_id)) },
                body: if ar { "سجّل حضورك من مُذاكِر حتى يبقى عداد الغيابات مضبوط".into() } else { "Log it in Muthakir to keep your absence count right".into() },
                subject_id: c.subject_id.clone(),
                open: String::new(),
            });
        }
    }

    // exams: N days before (from 9 am) and on the morning of the exam
    for e in &d.exams {
        let Some(at) = parse_at(&e.at) else { continue };
        if at <= now {
            continue;
        }
        let days = (at.date() - today).num_days();
        let subject = name(&e.subject_id);
        if days == 0 && now.time() >= NaiveTime::from_hms_opt(7, 0, 0).unwrap() {
            out.push(Reminder {
                key: format!("exam|{}|0", e.id),
                kind: "exam".into(),
                title: if ar { format!("🎯 اليوم امتحان {subject}") } else { format!("🎯 {subject} exam today") },
                body: format!("{} · {}{}", e.title, at.format("%H:%M"), if e.location.is_empty() { String::new() } else { format!(" · {}", e.location) }),
                subject_id: e.subject_id.clone(),
                open: String::new(),
            });
        } else if days > 0 && s.exam_reminder_days.contains(&(days as u32)) && now.time() >= NaiveTime::from_hms_opt(9, 0, 0).unwrap() {
            let when = match (ar, days) {
                (true, 1) => "باچر".to_string(),
                (true, 2) => "بعد يومين".to_string(),
                (true, n) => format!("بعد {n} أيام"),
                (false, 1) => "tomorrow".to_string(),
                (false, n) => format!("in {n} days"),
            };
            out.push(Reminder {
                key: format!("exam|{}|{days}", e.id),
                kind: "exam".into(),
                title: if ar { format!("🎯 امتحان {subject} {when}") } else { format!("🎯 {subject} exam {when}") },
                body: e.title.clone(),
                subject_id: e.subject_id.clone(),
                open: String::new(),
            });
        }
    }

    // "prepare for tomorrow": in the evening, list tomorrow's classes so the student reviews them
    if let Some(t) = hm(&s.prep_reminder) {
        let tomorrow = (today + Duration::days(1)).format("%Y-%m-%d").to_string();
        if now.time() >= t && !s.classes_off_on(&tomorrow) {
            let twd = (wd + 1) % 7;
            let mut tomorrow: Vec<&crate::model::ClassSlot> = d.classes.iter().filter(|c| c.weekday == twd && !archived(&c.subject_id)).collect();
            tomorrow.sort_by(|a, b| a.start.cmp(&b.start));
            let mut names: Vec<String> = Vec::new();
            for c in &tomorrow {
                let n = name(&c.subject_id);
                if !n.is_empty() && !names.contains(&n) {
                    names.push(n);
                }
            }
            if !names.is_empty() {
                out.push(Reminder {
                    key: format!("prep|{date}"),
                    kind: "prep".into(),
                    title: if ar { format!("📚 باچر عندك {} مواد — حضّرلهن", names.len()) } else { format!("📚 {} subjects tomorrow — get ready", names.len()) },
                    body: names.join(" · "),
                    subject_id: tomorrow[0].subject_id.clone(),
                    open: String::new(),
                });
            }
        }
    }

    // review alarms (phone-style): ring within 2 minutes of their time on their days
    for a in d.alarms.iter().filter(|a| a.enabled && (a.days.is_empty() || a.days.contains(&wd))) {
        let Some(t) = hm(&a.time) else { continue };
        let at = today.and_time(t);
        if now >= at && now < at + Duration::minutes(2) {
            let subject = name(&a.subject_id);
            out.push(Reminder {
                key: format!("alarm|{date}|{}", a.id),
                kind: "alarm".into(),
                title: if !a.label.trim().is_empty() { format!("⏰ {}", a.label.trim()) } else if ar { "⏰ حان وقت المراجعة".into() } else { "⏰ Time to study".into() },
                body: if !subject.is_empty() { subject } else if ar { format!("الساعة {}", a.time) } else { a.time.clone() },
                subject_id: a.subject_id.clone(),
                open: String::new(),
            });
        }
    }

    // the daily study plan, if today still has unfinished sessions
    if let Some(t) = hm(&s.study_reminder) {
        if now.time() >= t {
            let left: Vec<_> = d.plan.iter().filter(|p| p.date == date && !d.done_sessions.contains(&p.key) && p.minutes > 0).collect();
            if !left.is_empty() {
                let mins: u32 = left.iter().map(|p| p.minutes).sum();
                let subjects: Vec<String> = left.iter().map(|p| name(&p.subject_id)).collect();
                out.push(Reminder {
                    key: format!("study|{date}"),
                    kind: "study".into(),
                    title: if ar { format!("📖 باقي من خطة اليوم {} دقيقة", mins) } else { format!("📖 {mins} min of today's plan left") },
                    body: subjects.join(" · "),
                    subject_id: String::new(),
                    open: String::new(),
                });
            }
        }
    }

    // once or twice a day, at a random but sensible moment: what to study right now
    if s.study_nudge {
        for (i, t) in nudge_times(d, today).into_iter().enumerate() {
            let at = today.and_time(t);
            if now >= at && now < at + Duration::minutes(10) && !studied_between(d, at - Duration::hours(3), now) {
                out.push(nudge(d, today, i, ar));
            }
        }
    }

    for r in &mut out {
        if r.open.is_empty() && !r.subject_id.is_empty() {
            r.open = format!("subject:{}", r.subject_id);
        }
    }
    out.retain(|r| !d.reminded.contains_key(&r.key));
    out
}

// ───────────────────────── study nudges ─────────────────────────

/// The same on every device for a given day, different from one day to the next,
/// so the phone and the computer agree on the moment without talking to each other.
fn day_seed(day: NaiveDate) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in day.format("%Y-%m-%d").to_string().bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

fn rnd(seed: u64, n: u64) -> u64 {
    let mut x = seed.wrapping_add(n.wrapping_mul(0x9E37_79B9_7F4A_7C15));
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

fn mins(t: NaiveTime) -> i64 {
    (t.hour() * 60 + t.minute()) as i64
}

/// Afternoon (2:30–5 pm) and evening (5:30–9:30 pm): one or two of them a day, twice when an
/// exam is near. A random free five-minute slot: never during a class, never on top of another
/// reminder, never on a rest day.
pub fn nudge_times(d: &Data, day: NaiveDate) -> Vec<NaiveTime> {
    let s = &d.settings;
    let wd = day.weekday().num_days_from_sunday();
    if s.rest_days.contains(&wd) {
        return vec![];
    }
    let seed = day_seed(day);
    let exam_soon = d.exams.iter().filter_map(|e| parse_at(&e.at)).any(|at| (1..=7).contains(&(at.date() - day).num_days()));
    let windows = [(14 * 60 + 30, 17 * 60), (17 * 60 + 30, 21 * 60 + 30)];
    let pick: Vec<usize> = if exam_soon || rnd(seed, 1) % 5 < 3 { vec![0, 1] } else { vec![(rnd(seed, 2) % 2) as usize] };
    let mut busy: Vec<(i64, i64)> = Vec::new();
    let suspended = s.classes_off_on(&day.format("%Y-%m-%d").to_string());
    for c in d.classes.iter().filter(|c| !suspended && c.weekday == wd) {
        if let (Some(a), Some(b)) = (hm(&c.start), hm(&c.end)) {
            busy.push((mins(a) - 20, mins(b) + 30));
        }
    }
    let alarms = d.alarms.iter().filter(|a| a.enabled && (a.days.is_empty() || a.days.contains(&wd))).map(|a| a.time.as_str());
    for t in [s.prep_reminder.as_str(), s.study_reminder.as_str()].into_iter().chain(alarms).filter_map(hm) {
        busy.push((mins(t) - 30, mins(t) + 30));
    }
    let mut out = Vec::new();
    for w in pick {
        let (lo, hi) = windows[w];
        let free: Vec<i64> = (lo..hi).step_by(5).filter(|m| !busy.iter().any(|(a, b)| m >= a && m < b)).collect();
        if !free.is_empty() {
            let m = free[(rnd(seed, 10 + w as u64) % free.len() as u64) as usize];
            out.push(NaiveTime::from_hms_opt((m / 60) as u32, (m % 60) as u32, 0).unwrap());
        }
    }
    out
}

fn local(ms: i64) -> Option<NaiveDateTime> {
    chrono::DateTime::from_timestamp_millis(ms).map(|u| u.with_timezone(&chrono::Local).naive_local())
}

/// A timer session or a page turned in that span: they are already studying, leave them be.
fn studied_between(d: &Data, from: NaiveDateTime, to: NaiveDateTime) -> bool {
    let inside = |ms: i64| local(ms).is_some_and(|t| t >= from && t <= to);
    d.focus.iter().any(|f| inside(f.start)) || d.progress.values().any(|p| inside(p.updated))
}

/// What the i-th nudge of the day says, most useful first: an exam this week, today's plan,
/// a lecture they are in the middle of, the subject left alone the longest; else a kind word.
fn nudge(d: &Data, today: NaiveDate, i: usize, ar: bool) -> Reminder {
    let seed = day_seed(today);
    let date = today.format("%Y-%m-%d").to_string();
    let live = |sid: &str| {
        let sem = d.subjects.iter().find(|x| x.id == sid).map(|x| x.semester_id.as_str()).unwrap_or("");
        d.subjects.iter().any(|x| x.id == sid) && !d.semesters.iter().any(|m| m.id == sem && m.archived)
    };
    let name = |sid: &str| d.subjects.iter().find(|x| x.id == sid).map(|x| format!("{} {}", x.icon, x.name).trim().to_string()).unwrap_or_default();
    let open_lec = |l: &Lecture| !l.done && l.status != "mastered";
    let next_lec = |sid: &str| {
        let mut v: Vec<&Lecture> = d.lectures.iter().filter(|l| l.subject_id == sid && open_lec(l)).collect();
        v.sort_by_key(|l| (match l.status.as_str() { "studying" => 0, "review" => 1, _ => 2 }, l.number));
        v.first().copied()
    };
    let start = |l: Option<&Lecture>| match l {
        Some(l) if ar => format!("ابدي بـ «{}»", l.title),
        Some(l) => format!("Start with “{}”", l.title),
        None if ar => "ربع ساعة هسه تفرق وياك".into(),
        None => "Fifteen minutes now makes a difference".into(),
    };
    let target = |l: Option<&Lecture>, sid: &str| l.map(|l| format!("lecture:{}", l.id)).unwrap_or_else(|| format!("subject:{sid}"));
    let mut picks: Vec<(String, String, String)> = Vec::new();

    let mut exams: Vec<(i64, &Exam)> = d
        .exams
        .iter()
        .filter(|e| live(&e.subject_id))
        .filter_map(|e| parse_at(&e.at).map(|at| ((at.date() - today).num_days(), e)))
        .filter(|(n, _)| (1..=7).contains(n))
        .collect();
    exams.sort_by_key(|(n, _)| *n);
    if let Some(&(n, e)) = exams.first() {
        let sn = name(&e.subject_id);
        let lec = e.lecture_ids.iter().filter_map(|id| d.lectures.iter().find(|l| &l.id == id)).find(|l| open_lec(l)).or_else(|| next_lec(&e.subject_id));
        let title = match (ar, n) {
            (true, 1) => format!("🎯 امتحان {sn} باچر — آخر مراجعة"),
            (true, 2) => format!("🎯 باقي يومين على امتحان {sn}"),
            (true, n) => format!("🎯 باقي {n} أيام على امتحان {sn}"),
            (false, 1) => format!("🎯 {sn} exam tomorrow — one last review"),
            (false, n) => format!("🎯 {n} days to the {sn} exam"),
        };
        picks.push((title, start(lec), target(lec, &e.subject_id)));
    }

    // (the evening plan reminder already covers today's plan when it is set)
    if let Some(p) = d.plan.iter().filter(|_| hm(&d.settings.study_reminder).is_none()).find(|p| p.date == date && !d.done_sessions.contains(&p.key) && p.minutes > 0 && live(&p.subject_id)) {
        let sn = name(&p.subject_id);
        picks.push((
            if ar { format!("📖 عندك مراجعة {sn} اليوم") } else { format!("📖 {sn} review today") },
            if ar { format!("{} دقيقة وتخلص منها", p.minutes) } else { format!("{} minutes and it's done", p.minutes) },
            "focus".into(),
        ));
    }

    let going: Vec<&Lecture> = d.lectures.iter().filter(|l| live(&l.subject_id) && open_lec(l) && (l.status == "studying" || l.status == "review")).collect();
    if !going.is_empty() {
        let l = going[(rnd(seed, 30) % going.len() as u64) as usize];
        let title = match (ar, l.status == "review") {
            (true, true) => format!("🔁 «{}» تحتاج مراجعة", l.title),
            (true, false) => format!("📘 كمّل «{}»", l.title),
            (false, true) => format!("🔁 “{}” needs a review", l.title),
            (false, false) => format!("📘 Pick “{}” back up", l.title),
        };
        picks.push((title, name(&l.subject_id), format!("lecture:{}", l.id)));
    }

    // the subject nobody opened for the longest (at least 3 days)
    let mut owner: HashMap<&str, &str> = HashMap::new();
    for sub in &d.subjects {
        for f in &sub.files {
            owner.insert(&f.id, &sub.id);
        }
    }
    for l in &d.lectures {
        for f in &l.files {
            owner.insert(&f.id, &l.subject_id);
        }
    }
    let mut last: HashMap<&str, i64> = HashMap::new();
    let mut touch = |sid: &str, ms: i64| {
        if let Some(sub) = d.subjects.iter().find(|x| x.id == sid) {
            let e = last.entry(sub.id.as_str()).or_insert(0);
            *e = (*e).max(ms);
        }
    };
    for f in &d.focus {
        touch(&f.subject_id, f.start);
    }
    for (k, p) in &d.progress {
        if let Some(sid) = owner.get(k.as_str()) {
            touch(sid, p.updated);
        }
    }
    let idle = d
        .subjects
        .iter()
        .filter(|x| live(&x.id) && d.lectures.iter().any(|l| l.subject_id == x.id && open_lec(l)))
        .filter_map(|x| {
            let at = local(last.get(x.id.as_str()).copied().unwrap_or(0).max(x.created))?;
            Some(((today - at.date()).num_days(), x))
        })
        .filter(|(n, _)| *n >= 3)
        .max_by_key(|(n, _)| *n);
    if let Some((n, x)) = idle {
        let sn = name(&x.id);
        let lec = next_lec(&x.id);
        picks.push((
            if ar { format!("👀 {sn} صارلها {n} {} ما انفتحت", if n <= 10 { "أيام" } else { "يوم" }) } else { format!("👀 {sn}: untouched for {n} days") },
            start(lec),
            target(lec, &x.id),
        ));
    }

    let (title, body, open) = if i < picks.len() {
        picks.swap_remove(i)
    } else {
        const AR: [(&str, &str); 5] = [
            ("☕ وقت مراجعة خفيفة", "ربع ساعة هسه أحسن من ساعتين بليلة الامتحان"),
            ("📚 شلونك ويا الدراسة اليوم؟", "شغّل المؤقت 25 دقيقة وشوف"),
            ("🌟 خطوة صغيرة اليوم", "محاضرة وحدة تكفي"),
            ("🧠 هسه أحسن وقت", "جلسة قصيرة وبعدها استراحة"),
            ("🔥 لا تكسر السلسلة", "شوية مذاكرة اليوم وتبقى ماشي"),
        ];
        const EN: [(&str, &str); 5] = [
            ("☕ Time for a light review", "Fifteen minutes now beats two hours the night before"),
            ("📚 How's studying going today?", "Start a 25-minute timer and see"),
            ("🌟 One small step today", "A single lecture is enough"),
            ("🧠 Now is a good time", "A short session, then a break"),
            ("🔥 Keep the streak going", "A little studying today keeps you on track"),
        ];
        let k = (rnd(seed, 40 + i as u64) % 5) as usize;
        let (t, b) = if ar { AR[k] } else { EN[k] };
        (t.to_string(), b.to_string(), "focus".to_string())
    };
    let first = d.settings.user_name.split_whitespace().next().unwrap_or("");
    let body = if !first.is_empty() && rnd(seed, 50 + i as u64) % 3 == 0 { if ar { format!("{first}، {body}") } else { format!("{first}, {body}") } } else { body };
    let subject_id = open.split_once(':').and_then(|(kind, id)| match kind {
        "subject" => Some(id.to_string()),
        "lecture" => d.lectures.iter().find(|l| l.id == id).map(|l| l.subject_id.clone()),
        _ => None,
    });
    Reminder { key: format!("nudge|{date}|{i}"), kind: "nudge".into(), title, body, subject_id: subject_id.unwrap_or_default(), open }
}

/// Everything that will be due in the next `days`, with its minute, for systems that must be
/// told in advance (Android). Plays the clock forward through the very same rules.
#[cfg_attr(desktop, allow(dead_code))]
pub fn upcoming(mut d: Data, from: NaiveDateTime, days: i64) -> Vec<(NaiveDateTime, Reminder)> {
    let mut out = vec![];
    for m in 1..=days * 24 * 60 {
        let at = from + Duration::minutes(m);
        for r in due(&d, at) {
            d.reminded.insert(r.key.clone(), at.and_utc().timestamp_millis());
            out.push((at, r));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ClassSlot, Exam, Lecture, PlanItem, Semester, Subject};
    use chrono::NaiveDate;

    fn at(y: i32, m: u32, d: u32, h: u32, mi: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(y, m, d).unwrap().and_hms_opt(h, mi, 0).unwrap()
    }

    fn data() -> Data {
        let mut d = Data::default();
        d.settings = Default::default();
        d.subjects.push(Subject { id: "s".into(), name: "فيزياء".into(), icon: "⚡".into(), semester_id: "m".into(), ..Default::default() });
        d.semesters.push(Semester { id: "m".into(), name: "x".into(), ..Default::default() });
        // 2026-11-30 is a Monday → weekday 1
        d.classes.push(ClassSlot { id: "c".into(), subject_id: "s".into(), weekday: 1, start: "10:00".into(), end: "11:30".into(), room: "12".into(), ..Default::default() });
        d
    }

    fn kinds(v: &[Reminder]) -> Vec<&str> {
        v.iter().map(|r| r.kind.as_str()).collect()
    }

    #[test]
    fn class_soon_then_attendance_question() {
        let mut d = data();
        assert!(due(&d, at(2026, 11, 30, 9, 40)).is_empty(), "too early");
        let r = due(&d, at(2026, 11, 30, 9, 52));
        assert_eq!(kinds(&r), ["class"]);
        assert!(r[0].title.contains("8 دقيقة"), "{}", r[0].title);
        assert!(due(&d, at(2026, 11, 30, 10, 30)).is_empty(), "during class");
        assert_eq!(kinds(&due(&d, at(2026, 11, 30, 12, 0))), ["attendance"]);
        assert!(due(&d, at(2026, 11, 30, 16, 0)).is_empty(), "asked window over");
        assert!(due(&d, at(2026, 12, 1, 9, 55)).is_empty(), "not on Tuesday");
        // answered → no question; already shown → not repeated
        d.attendance.insert("2026-11-30|c".into(), "present".into());
        assert!(due(&d, at(2026, 11, 30, 12, 0)).is_empty());
        d.reminded.insert("class|2026-11-30|c".into(), 0);
        assert!(due(&d, at(2026, 11, 30, 9, 55)).is_empty());
        // archived semester → silent
        let mut d = data();
        d.semesters[0].archived = true;
        assert!(due(&d, at(2026, 11, 30, 9, 55)).is_empty());
    }

    #[test]
    fn suspended_classes_are_silent_but_exams_are_not() {
        let mut d = data(); // one class on Monday 10:00
        d.settings.study_reminder = String::new();
        d.exams.push(Exam { id: "e".into(), subject_id: "s".into(), title: "فاينل".into(), at: "2026-12-01T08:30".into(), ..Default::default() });
        d.settings.exam_reminder_days = vec![1];
        d.settings.classes_off = vec!["2026-11-28/".into()];
        assert!(due(&d, at(2026, 11, 29, 19, 5)).iter().all(|r| r.kind != "prep"), "nothing to prepare for");
        assert_eq!(kinds(&due(&d, at(2026, 11, 30, 9, 52))), ["exam"], "no class reminder");
        assert_eq!(kinds(&due(&d, at(2026, 11, 30, 12, 0))), ["exam"], "no attendance question");
        // back on Monday the 7th: reminders return, that evening before included
        d.settings.classes_off = vec!["2026-11-28/2026-12-07".into()];
        assert_eq!(kinds(&due(&d, at(2026, 12, 6, 19, 5))), ["prep"]);
        assert_eq!(kinds(&due(&d, at(2026, 12, 7, 9, 52))), ["class"]);
        assert!(d.settings.classes_off_on("2026-12-06") && !d.settings.classes_off_on("2026-12-07") && !d.settings.classes_off_on("2026-11-27"));
        // the settings screen's own spelling is read and written back
        let sent: crate::model::Settings = serde_json::from_str(r#"{"classesOff":["2026-11-28/"]}"#).unwrap();
        assert!(sent.classes_off_on("2026-11-30") && serde_json::to_string(&sent).unwrap().contains(r#""classesOff":["2026-11-28/"]"#));
        // a class hour is a free hour for a nudge while classes are suspended
        d.classes[0].start = "14:00".into();
        d.classes[0].end = "17:00".into();
        d.settings.classes_off.clear();
        let day = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
        let busy = nudge_times(&d, day).len();
        d.settings.classes_off = vec!["2026-11-28/".into()];
        assert_eq!((busy, nudge_times(&d, day).len()), (1, 2));
    }

    #[test]
    fn exam_days_before_and_on_the_day() {
        let mut d = data();
        d.classes.clear();
        d.exams.push(Exam { id: "e".into(), subject_id: "s".into(), title: "شهري".into(), at: "2026-12-03T10:00".into(), ..Default::default() });
        assert!(due(&d, at(2026, 11, 30, 8, 0)).is_empty(), "3 days before but before 9am");
        let r = due(&d, at(2026, 11, 30, 9, 0));
        assert_eq!((r.len(), r[0].key.as_str()), (1, "exam|e|3"));
        assert!(due(&d, at(2026, 12, 1, 12, 0)).is_empty(), "2 days is not in [3,1]");
        assert!(due(&d, at(2026, 12, 2, 9, 30))[0].title.contains("باچر"));
        assert_eq!(due(&d, at(2026, 12, 3, 7, 30))[0].key, "exam|e|0");
        assert!(due(&d, at(2026, 12, 3, 10, 1)).is_empty(), "exam already started");
    }

    #[test]
    fn evening_prep_lists_tomorrows_subjects() {
        let mut d = data(); // one class on Monday 10:00
        d.settings.study_reminder = String::new();
        // Sunday 2026-11-29 evening → tomorrow is Monday
        assert!(due(&d, at(2026, 11, 29, 18, 0)).is_empty(), "before 19:00");
        let r = due(&d, at(2026, 11, 29, 19, 5));
        assert_eq!((r.len(), r[0].kind.as_str(), r[0].key.as_str()), (1, "prep", "prep|2026-11-29"));
        assert!(r[0].body.contains("فيزياء"));
        assert!(due(&d, at(2026, 12, 1, 19, 5)).is_empty(), "nothing on Wednesday");
        d.settings.prep_reminder = String::new();
        assert!(due(&d, at(2026, 11, 29, 19, 5)).is_empty(), "turned off");
    }

    #[test]
    fn review_alarms_ring_on_their_days_once() {
        use crate::model::AlarmItem;
        let mut d = data();
        d.classes.clear();
        // Monday (1) and Wednesday (3) at 18:30
        d.alarms.push(AlarmItem { id: "a".into(), time: "18:30".into(), days: vec![1, 3], label: "مراجعة الفيزياء".into(), subject_id: "s".into(), enabled: true });
        assert!(due(&d, at(2026, 11, 30, 18, 29)).is_empty());
        let r = due(&d, at(2026, 11, 30, 18, 30));
        assert_eq!((r[0].kind.as_str(), r[0].key.as_str()), ("alarm", "alarm|2026-11-30|a"));
        assert!(r[0].title.contains("مراجعة الفيزياء"));
        assert!(due(&d, at(2026, 11, 30, 18, 33)).is_empty(), "window passed (app was closed)");
        assert!(due(&d, at(2026, 12, 1, 18, 30)).is_empty(), "not on Tuesday");
        d.reminded.insert("alarm|2026-11-30|a".into(), 0);
        assert!(due(&d, at(2026, 11, 30, 18, 31)).is_empty(), "rings once");
        d.alarms[0].days.clear(); // every day
        assert_eq!(due(&d, at(2026, 12, 1, 18, 30)).len(), 1);
        d.alarms[0].enabled = false;
        assert!(due(&d, at(2026, 12, 2, 18, 30)).is_empty());
    }

    #[test]
    fn study_plan_reminder_only_when_work_is_left() {
        let mut d = data();
        d.classes.clear();
        d.plan.push(PlanItem { key: "2026-11-30|e".into(), date: "2026-11-30".into(), subject_id: "s".into(), minutes: 90, ..Default::default() });
        assert!(due(&d, at(2026, 11, 30, 19, 0)).is_empty());
        let r = due(&d, at(2026, 11, 30, 20, 5));
        assert_eq!(kinds(&r), ["study"]);
        assert!(r[0].title.contains("90"));
        d.done_sessions.insert("2026-11-30|e".into());
        assert!(due(&d, at(2026, 11, 30, 20, 5)).is_empty());
        d.settings.reminders = false;
        d.done_sessions.clear();
        assert!(due(&d, at(2026, 11, 30, 20, 5)).is_empty());
    }

    fn nudges(d: &Data, day: NaiveDate) -> Vec<(NaiveTime, Reminder)> {
        let from = day.and_hms_opt(0, 0, 0).unwrap();
        upcoming(d.clone(), from, 1).into_iter().filter(|(_, r)| r.kind == "nudge").map(|(t, r)| (t.time(), r)).collect()
    }

    #[test]
    fn nudges_come_once_or_twice_at_good_moments() {
        let mut d = data();
        // a long afternoon class on Mondays: no nudge may land in it
        d.classes.push(ClassSlot { id: "c2".into(), subject_id: "s".into(), weekday: 1, start: "14:00".into(), end: "17:00".into(), ..Default::default() });
        let mut seen = std::collections::HashSet::new();
        for k in 0..60 {
            let day = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap() + Duration::days(k);
            let n = nudges(&d, day);
            assert!((1..=2).contains(&n.len()) || (day.weekday().num_days_from_sunday() == 1 && n.len() <= 1), "{day}: {}", n.len());
            assert_eq!(n.iter().map(|x| x.0).collect::<Vec<_>>(), nudge_times(&d, day), "the same every time");
            for (t, r) in &n {
                let m = mins(*t);
                assert!((14 * 60 + 30..17 * 60).contains(&m) || (17 * 60 + 30..21 * 60 + 30).contains(&m), "{day} {t}");
                assert!((m - 19 * 60).abs() >= 30 && (m - 20 * 60).abs() >= 30, "clear of the other reminders: {day} {t}");
                if day.weekday().num_days_from_sunday() == 1 {
                    assert!(m >= 17 * 60 + 30 || m < 14 * 60 - 20, "not during class: {day} {t}");
                }
                assert!(!r.title.is_empty() && !r.body.is_empty() && !r.open.is_empty());
                seen.insert(*t);
            }
        }
        assert!(seen.len() > 15, "the moments really vary: {}", seen.len());
    }

    #[test]
    fn nudges_say_what_to_study_and_skip_busy_days() {
        let mut d = data();
        d.lectures.push(Lecture { id: "l1".into(), subject_id: "s".into(), title: "الحركة".into(), number: 1, status: "mastered".into(), ..Default::default() });
        d.lectures.push(Lecture { id: "l2".into(), subject_id: "s".into(), title: "القوى".into(), number: 2, ..Default::default() });
        d.exams.push(Exam { id: "e".into(), subject_id: "s".into(), title: "شهري".into(), at: "2026-12-04T09:00".into(), ..Default::default() });
        let day = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        let n = nudges(&d, day);
        assert_eq!(n.len(), 2, "twice a day with an exam this week");
        assert!(n[0].1.title.contains("باقي 3 أيام") && n[0].1.title.contains("فيزياء"), "{}", n[0].1.title);
        assert!(n[0].1.body.contains("القوى"), "the first lecture not mastered yet: {}", n[0].1.body);
        assert_eq!(n[0].1.open, "lecture:l2");
        assert_ne!(n[0].1.title, n[1].1.title);

        // a timer session just before → that nudge stays quiet
        let (t, _) = n[0].clone();
        let before = day.and_time(t) - Duration::minutes(40);
        let ms = before.and_local_timezone(chrono::Local).earliest().unwrap().timestamp_millis();
        d.focus.push(crate::model::FocusSession { id: "f".into(), subject_id: "s".into(), start: ms, minutes: 25.0, ..Default::default() });
        assert!(due(&d, day.and_time(t) + Duration::minutes(1)).iter().all(|r| r.kind != "nudge"));

        // a rest day, or the switch off → nothing
        d.focus.clear();
        d.settings.rest_days = vec![day.weekday().num_days_from_sunday()];
        assert!(nudges(&d, day).is_empty());
        d.settings.rest_days.clear();
        d.settings.study_nudge = false;
        assert!(nudges(&d, day).is_empty());
    }
}
