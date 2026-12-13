//! Decides which reminders are due right now. Pure logic (no clock, no I/O) so it can be
//! tested; the background loop in main.rs calls `due` every 30 seconds and shows them.
//! Every rule only fires inside a short window, so starting the app late never
//! replays a pile of stale reminders.

use crate::model::Data;
use crate::schedule::parse_at;
use chrono::{Datelike, Duration, NaiveDateTime, NaiveTime};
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
    for c in d.classes.iter().filter(|c| c.weekday == wd && !archived(&c.subject_id)) {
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
            });
        }
    }

    // "prepare for tomorrow": in the evening, list tomorrow's classes so the student reviews them
    if let Some(t) = hm(&s.prep_reminder) {
        if now.time() >= t {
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
                });
            }
        }
    }

    out.retain(|r| !d.reminded.contains_key(&r.key));
    out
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
    use crate::model::{ClassSlot, Exam, PlanItem, Semester, Subject};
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
}
