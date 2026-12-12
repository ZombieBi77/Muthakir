//! Weekly focus statistics: minutes per subject per day, compared with what the
//! study plan asked for, so the UI can point out neglected subjects.

use crate::model::{Data, FocusWeek, SubjectWeek};
use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone};
use std::collections::{HashMap, HashSet};

/// Week starting on Saturday (Iraqi academic week) that contains `day`.
pub fn week_start(day: NaiveDate) -> NaiveDate {
    let back = (day.weekday().num_days_from_sunday() + 1) % 7; // Sat=0 … Fri=6
    day - Duration::days(back as i64)
}

fn date_of(ms: i64) -> NaiveDate {
    Local.timestamp_millis_opt(ms).single().map(|t| t.date_naive()).unwrap_or_default()
}

pub fn week(d: &Data, start: NaiveDate) -> FocusWeek {
    let end = start + Duration::days(7);
    let mut per: HashMap<&str, Vec<f64>> = HashMap::new();
    for f in &d.focus {
        let day = date_of(f.start);
        if day >= start && day < end {
            per.entry(f.subject_id.as_str()).or_insert_with(|| vec![0.0; 7])[(day - start).num_days() as usize] += f.minutes;
        }
    }
    let mut planned: HashMap<&str, u32> = HashMap::new();
    let (s, e) = (start.format("%Y-%m-%d").to_string(), end.format("%Y-%m-%d").to_string());
    for p in d.plan.iter().filter(|p| p.date >= s && p.date < e) {
        *planned.entry(p.subject_id.as_str()).or_default() += p.minutes;
    }
    let mut subjects: Vec<SubjectWeek> = d
        .subjects
        .iter()
        .map(|sub| {
            let days = per.get(sub.id.as_str()).cloned().unwrap_or_else(|| vec![0.0; 7]);
            SubjectWeek { subject_id: sub.id.clone(), minutes: days.iter().sum(), days, planned: planned.get(sub.id.as_str()).copied().unwrap_or(0) }
        })
        .collect();
    subjects.sort_by(|a, b| b.minutes.partial_cmp(&a.minutes).unwrap());

    let today = Local::now().date_naive();
    let today_min = d.focus.iter().filter(|f| date_of(f.start) == today).map(|f| f.minutes).sum();
    let active: HashSet<NaiveDate> = d.focus.iter().filter(|f| f.minutes >= 1.0).map(|f| date_of(f.start)).collect();
    let mut streak = 0;
    let mut day = if active.contains(&today) { today } else { today - Duration::days(1) };
    while active.contains(&day) {
        streak += 1;
        day -= Duration::days(1);
    }
    FocusWeek { start: s, total: subjects.iter().map(|x| x.minutes).sum(), subjects, today: today_min, streak }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::*;

    #[test]
    fn week_starts_on_saturday() {
        let fri = NaiveDate::from_ymd_opt(2026, 12, 4).unwrap(); // Friday
        assert_eq!(week_start(fri), NaiveDate::from_ymd_opt(2026, 11, 28).unwrap());
        let sat = NaiveDate::from_ymd_opt(2026, 11, 28).unwrap();
        assert_eq!(week_start(sat), sat);
    }

    #[test]
    fn minutes_and_streak_are_counted() {
        let mut d = Data::default();
        d.subjects.push(Subject { id: "a".into(), ..Default::default() });
        d.subjects.push(Subject { id: "b".into(), ..Default::default() });
        let now = Local::now();
        for (sub, days_ago, min) in [("a", 0, 45.0), ("a", 1, 30.0), ("b", 0, 20.0)] {
            d.focus.push(FocusSession { id: "x".into(), subject_id: sub.into(), lecture_id: String::new(), start: (now - Duration::days(days_ago)).timestamp_millis(), minutes: min, ..Default::default() });
        }
        let w = week(&d, week_start(now.date_naive() - Duration::days(1)));
        assert_eq!(w.today, 65.0);
        assert_eq!(w.streak, 2);
        assert_eq!(w.subjects[0].subject_id, "a");
    }
}
