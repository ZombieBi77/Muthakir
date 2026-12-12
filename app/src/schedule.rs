//! Flexible study planner.
//!
//! The plan is *stored* (Data.plan). Each exam gets the lectures it covers spread
//! over the days left before it, in proportion to the study time allocated to that
//! exam each day (difficulty, pending lectures and urgency decide the split).
//! Past entries are kept as history; when you miss a day, or exams/lectures change,
//! only the part from today onward is rebuilt, from what is still left to study.

use crate::model::{Data, Day, Exam, Lecture, PlanItem, ScheduleStatus, Session};
use chrono::{Datelike, Local, NaiveDate, NaiveDateTime};
use std::collections::{HashMap, HashSet};

pub fn parse_at(s: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M")
        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S"))
        .ok()
}

fn ymd(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

fn today() -> NaiveDate {
    Local::now().date_naive()
}

/// Fingerprint of everything the plan depends on (not lecture *status*, so
/// ticking a lecture as studied doesn't reshuffle the days ahead).
pub fn signature(d: &Data) -> String {
    let mut s = format!("{}|{:?}|", d.settings.daily_minutes, d.settings.rest_days);
    let mut ex: Vec<&Exam> = d.exams.iter().collect();
    ex.sort_by(|a, b| a.id.cmp(&b.id));
    for e in ex {
        s += &format!("{}:{}:{}:{}:{};", e.id, e.subject_id, e.at, e.difficulty, e.lecture_ids.join(","));
    }
    let mut lec: Vec<&str> = d.lectures.iter().map(|l| l.id.as_str()).collect();
    lec.sort();
    s += &lec.join(",");
    s
}

fn rank(status: &str) -> u8 {
    match status {
        "review" => 0,
        "new" | "" => 1,
        "studying" => 2,
        _ => 3,
    }
}

/// Keeps history (before today, plus sessions already done today) and rebuilds the rest.
pub fn replan(d: &mut Data) {
    let t = ymd(today());
    let done = d.done_sessions.clone();
    d.plan.retain(|p| p.date < t || (p.date == t && done.contains(&p.key)));
    let fresh = build_plan(d, today());
    d.plan.extend(fresh);
    d.plan_sig = signature(d);
}

/// Rebuild automatically when exams, lectures or study settings changed.
pub fn ensure(d: &mut Data) -> bool {
    if d.plan_sig != signature(d) {
        replan(d);
        return true;
    }
    false
}

fn build_plan(d: &Data, from: NaiveDate) -> Vec<PlanItem> {
    let now = Local::now().naive_local();
    let from_s = ymd(from);
    let mut exams: Vec<(&Exam, NaiveDateTime)> = d.exams.iter().filter_map(|e| parse_at(&e.at).map(|t| (e, t))).filter(|(_, t)| *t > now && t.date() >= from).collect();
    exams.sort_by_key(|(_, t)| *t);
    let Some(last) = exams.last().map(|(_, t)| t.date()) else { return vec![] };

    // exams that already have a finished session today keep it and get nothing more today
    let done_today: HashSet<&str> = d.plan.iter().filter(|p| p.date == from_s && d.done_sessions.contains(&p.key)).map(|p| p.exam_id.as_str()).collect();

    // lectures already covered: studied in a finished session, or marked mastered
    let mut covered: HashSet<&str> = d.lectures.iter().filter(|l| l.status == "mastered").map(|l| l.id.as_str()).collect();
    for p in d.plan.iter().filter(|p| d.done_sessions.contains(&p.key)) {
        covered.extend(p.lecture_ids.iter().map(String::as_str));
    }

    // past questions per lecture: frequently asked lectures go first
    let mut asked: HashMap<&str, usize> = HashMap::new();
    for q in &d.questions {
        for l in &q.lecture_ids {
            *asked.entry(l.as_str()).or_default() += 1;
        }
    }

    // required lectures per exam: (still to study, all of them for revision)
    let lectures_of = |e: &Exam| -> Vec<&Lecture> {
        let mut v: Vec<&Lecture> = d.lectures.iter().filter(|l| l.subject_id == e.subject_id && (e.lecture_ids.is_empty() || e.lecture_ids.contains(&l.id))).collect();
        v.sort_by_key(|l| (rank(&l.status), std::cmp::Reverse(asked.get(l.id.as_str()).copied().unwrap_or(0)), l.number));
        v
    };
    let required: Vec<Vec<&Lecture>> = exams.iter().map(|(e, _)| lectures_of(e)).collect();
    let queue: Vec<Vec<&Lecture>> = required.iter().map(|v| v.iter().filter(|l| !covered.contains(l.id.as_str())).copied().collect()).collect();

    // 1) split each day's budget between the exams still ahead
    let budget = d.settings.daily_minutes.clamp(30, 16 * 60);
    // per exam: list of (date, minutes, is_final)
    let mut slots: Vec<Vec<(NaiveDate, u32, bool)>> = vec![vec![]; exams.len()];
    let mut day = from;
    while day <= last {
        let rest = d.settings.rest_days.contains(&day.weekday().num_days_from_sunday());
        let active: Vec<usize> = (0..exams.len()).filter(|&i| exams[i].1.date() > day && !(day == from && done_today.contains(exams[i].0.id.as_str()))).collect();
        if !rest && !active.is_empty() {
            let w: Vec<f64> = active
                .iter()
                .map(|&i| {
                    let days_left = (exams[i].1.date() - day).num_days().max(1) as f64;
                    let diff = exams[i].0.difficulty.clamp(1, 5) as f64;
                    let mut w = diff * (1.0 + queue[i].len() as f64).sqrt() / days_left.powf(1.2);
                    if days_left <= 1.0 {
                        w *= 3.0;
                    }
                    w
                })
                .collect();
            let sum: f64 = w.iter().sum();
            let mut alloc: Vec<u32> = w.iter().map(|x| ((budget as f64 * x / sum / 15.0).round() * 15.0) as u32).collect();
            let mut freed: u32 = 0;
            for a in alloc.iter_mut() {
                if *a < 30 {
                    freed += *a;
                    *a = 0;
                }
            }
            let used: u32 = alloc.iter().sum();
            if used + freed < budget {
                freed = budget - used;
            }
            let top = w.iter().enumerate().max_by(|a, b| a.1.partial_cmp(b.1).unwrap()).map(|(i, _)| i).unwrap_or(0);
            alloc[top] += freed / 15 * 15;
            let total: u32 = alloc.iter().sum();
            if total > budget {
                if let Some(mx) = alloc.iter_mut().max() {
                    *mx -= (total - budget).min(*mx);
                }
            }
            for (k, &i) in active.iter().enumerate() {
                if alloc[k] > 0 {
                    let is_final = (exams[i].1.date() - day).num_days() <= 1;
                    slots[i].push((day, alloc[k], is_final));
                }
            }
        }
        day = day.succ_opt().unwrap();
    }

    // 2) spread each exam's remaining lectures over its study slots by minutes
    let mut out = Vec::new();
    for (i, (e, _)) in exams.iter().enumerate() {
        let s = &slots[i];
        let study: Vec<usize> = {
            let v: Vec<usize> = (0..s.len()).filter(|&k| !s[k].2).collect();
            // exam is tomorrow (only a final slot): study the material in it
            if v.is_empty() { (0..s.len()).collect() } else { v }
        };
        let total: f64 = study.iter().map(|&k| s[k].1 as f64).sum();
        let q = &queue[i];
        let mut assigned: Vec<Vec<String>> = vec![vec![]; s.len()];
        if total > 0.0 {
            for (n, l) in q.iter().enumerate() {
                let target = (n as f64 + 0.5) / q.len() as f64 * total;
                let mut acc = 0.0;
                let mut pick = *study.last().unwrap();
                for &k in &study {
                    acc += s[k].1 as f64;
                    if acc >= target {
                        pick = k;
                        break;
                    }
                }
                assigned[pick].push(l.id.clone());
            }
        }
        // study days without new material revise earlier lectures, round robin
        let mut rev_cursor = 0usize;
        let all = &required[i];
        for (k, (date, minutes, is_final)) in s.iter().enumerate() {
            let date_s = ymd(*date);
            let mut revision = vec![];
            let kind = if *is_final && assigned[k].is_empty() { "final" } else { "study" };
            if kind == "study" && assigned[k].is_empty() && !all.is_empty() {
                let take = ((*minutes / 45).max(1) as usize).min(all.len());
                for _ in 0..take {
                    revision.push(all[rev_cursor % all.len()].id.clone());
                    rev_cursor += 1;
                }
            }
            out.push(PlanItem {
                key: format!("{date_s}|{}", e.id),
                date: date_s,
                exam_id: e.id.clone(),
                subject_id: e.subject_id.clone(),
                minutes: *minutes,
                lecture_ids: std::mem::take(&mut assigned[k]),
                revision_ids: revision,
                kind: kind.into(),
            });
        }
    }
    out
}

/// The plan from today until the last exam, with exam-day markers and rest days.
pub fn days(d: &Data) -> Vec<Day> {
    let now = Local::now().naive_local();
    let t = today();
    let exams: Vec<(&Exam, NaiveDateTime)> = d.exams.iter().filter_map(|e| parse_at(&e.at).map(|x| (e, x))).filter(|(_, x)| *x > now).collect();
    let last_exam = exams.iter().map(|(_, x)| x.date()).max();
    let last_plan = d.plan.iter().filter_map(|p| NaiveDate::parse_from_str(&p.date, "%Y-%m-%d").ok()).max();
    let Some(last) = last_exam.max(last_plan) else { return vec![] };
    let mut by_date: HashMap<&str, Vec<&PlanItem>> = HashMap::new();
    for p in &d.plan {
        by_date.entry(p.date.as_str()).or_default().push(p);
    }
    let mut out = vec![];
    let mut day = t;
    while day <= last {
        let date = ymd(day);
        let weekday = day.weekday().num_days_from_sunday();
        let mut sessions: Vec<Session> = exams
            .iter()
            .filter(|(_, x)| x.date() == day)
            .map(|(e, _)| Session {
                key: format!("{date}|{}|exam", e.id),
                exam_id: e.id.clone(),
                subject_id: e.subject_id.clone(),
                minutes: 0,
                lecture_ids: vec![],
                revision_ids: vec![],
                kind: "exam".into(),
                done: false,
            })
            .collect();
        for p in by_date.get(date.as_str()).into_iter().flatten() {
            sessions.push(Session {
                key: p.key.clone(),
                exam_id: p.exam_id.clone(),
                subject_id: p.subject_id.clone(),
                minutes: p.minutes,
                lecture_ids: p.lecture_ids.clone(),
                revision_ids: p.revision_ids.clone(),
                kind: p.kind.clone(),
                done: d.done_sessions.contains(&p.key),
            });
        }
        let total = sessions.iter().map(|s| s.minutes).sum();
        out.push(Day { rest: d.settings.rest_days.contains(&weekday), date, weekday, total, sessions });
        day = day.succ_opt().unwrap();
    }
    out
}

/// Past sessions that were never marked done (and whose exam is still ahead).
pub fn status(d: &Data) -> ScheduleStatus {
    let t = ymd(today());
    let now = Local::now().naive_local();
    let upcoming: HashSet<&str> = d.exams.iter().filter(|e| parse_at(&e.at).is_some_and(|x| x > now)).map(|e| e.id.as_str()).collect();
    let missed: Vec<&PlanItem> = d.plan.iter().filter(|p| p.date < t && !d.done_sessions.contains(&p.key) && upcoming.contains(p.exam_id.as_str())).collect();
    let days: HashSet<&str> = missed.iter().map(|p| p.date.as_str()).collect();
    ScheduleStatus { missed: missed.len() as u32, missed_days: days.len() as u32, missed_minutes: missed.iter().map(|p| p.minutes).sum() }
}

/// After redistributing, missed past sessions are dropped from history so they
/// don't keep showing up; their lectures were already moved to the days ahead.
pub fn drop_missed(d: &mut Data) {
    let t = ymd(today());
    let done = d.done_sessions.clone();
    d.plan.retain(|p| p.date >= t || done.contains(&p.key));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::*;

    fn data(days_to_exam: i64, lectures: usize) -> Data {
        let mut d = Data::default();
        d.settings.daily_minutes = 120;
        d.subjects.push(Subject { id: "s".into(), name: "Math".into(), ..Default::default() });
        for i in 0..lectures {
            d.lectures.push(Lecture { id: format!("l{i}"), subject_id: "s".into(), number: i as u32 + 1, status: "new".into(), ..Default::default() });
        }
        let at = (Local::now() + chrono::Duration::days(days_to_exam)).format("%Y-%m-%dT09:00").to_string();
        d.exams.push(Exam { id: "e".into(), subject_id: "s".into(), at, difficulty: 3, ..Default::default() });
        d
    }

    #[test]
    fn every_lecture_is_planned_once_before_the_exam() {
        let mut d = data(8, 10);
        ensure(&mut d);
        let mut planned: Vec<&str> = d.plan.iter().flat_map(|p| p.lecture_ids.iter().map(String::as_str)).collect();
        planned.sort();
        planned.dedup();
        assert_eq!(planned.len(), 10);
        assert_eq!(d.plan.iter().map(|p| p.lecture_ids.len()).sum::<usize>(), 10);
        // the day before the exam is a full final review
        assert_eq!(d.plan.last().unwrap().kind, "final");
    }

    #[test]
    fn missed_day_moves_its_lectures_forward() {
        let mut d = data(8, 10);
        ensure(&mut d);
        // pretend the first planned day was yesterday and wasn't done
        let first = d.plan[0].clone();
        let yesterday = ymd(today().pred_opt().unwrap());
        d.plan[0].date = yesterday.clone();
        d.plan[0].key = format!("{yesterday}|e");
        assert_eq!(status(&d).missed, 1);
        replan(&mut d);
        drop_missed(&mut d);
        assert_eq!(status(&d).missed, 0);
        // the lectures of the missed day are still planned, in the future
        let t = ymd(today());
        for l in &first.lecture_ids {
            assert!(d.plan.iter().any(|p| p.date >= t && p.lecture_ids.contains(l)), "{l} lost");
        }
    }

    #[test]
    fn done_sessions_are_not_replanned() {
        let mut d = data(8, 10);
        ensure(&mut d);
        let first = d.plan[0].clone();
        d.done_sessions.insert(first.key.clone());
        replan(&mut d);
        // lectures from the finished session are not scheduled again
        let again = d.plan.iter().filter(|p| p.key != first.key).any(|p| p.lecture_ids.iter().any(|l| first.lecture_ids.contains(l)));
        assert!(!again);
    }

    #[test]
    fn exam_lecture_subset_is_respected() {
        let mut d = data(6, 10);
        d.exams[0].lecture_ids = vec!["l0".into(), "l1".into(), "l2".into()];
        ensure(&mut d);
        let planned: HashSet<&str> = d.plan.iter().flat_map(|p| p.lecture_ids.iter().map(String::as_str)).collect();
        assert_eq!(planned, ["l0", "l1", "l2"].into_iter().collect());
    }
}
