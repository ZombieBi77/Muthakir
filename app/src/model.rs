use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub lang: String,
    pub theme: String,
    pub user_name: String,
    pub university: String,
    pub onboarded: bool,
    /// Study minutes available per day for the auto schedule.
    pub daily_minutes: u32,
    /// Weekdays with no study (0 = Sunday ... 6 = Saturday).
    pub rest_days: Vec<u32>,
    pub animations: bool,
    /// PDF reader colour mode: "auto" | "light" | "sepia" | "dark"
    pub reader_mode: String,
    /// PDF reader zoom (0 = fit width)
    pub reader_zoom: f64,
    /// watch a folder (Downloads by default) for new lecture files
    pub watch_enabled: bool,
    /// empty = the user's Downloads folder
    pub watch_folder: String,
    /// folder for automatic full backups (OneDrive, USB…); empty = off
    pub backup_folder: String,
    /// days between automatic full backups
    pub backup_every: u32,
    /// Windows notifications for classes, exams and the daily plan
    pub reminders: bool,
    /// minutes before a class starts
    pub class_lead: u32,
    /// "HH:MM" daily study-plan reminder, empty = off
    pub study_reminder: String,
    /// remind this many days before an exam (exam day is always reminded)
    pub exam_reminder_days: Vec<u32>,
    /// the close button hides to the tray so reminders keep working
    pub close_to_tray: bool,
    /// "percent" (Iraqi average out of 100) | "4" (4.0 GPA)
    pub gpa_scale: String,
    /// soft click sounds
    pub sounds: bool,
    /// the first-run guided tour was shown
    pub tour_done: bool,
    // local profile ("account") — stays on this computer
    pub college: String,
    pub department: String,
    /// study year (المرحلة) 1..6, 0 = not set
    pub stage: u32,
    /// an emoji, or "" to show the name's initial
    pub avatar: String,
    pub avatar_color: String,
    /// Look for a new version on start.
    pub update_check: bool,
    /// alarm sound: "bell" | "chime" | "digital"
    pub alarm_tone: String,
    /// 0..1
    pub alarm_volume: f64,
    /// the daily study-plan reminder rings as an alarm (not just a notification)
    pub study_alarm: bool,
    /// "primary" | "middle" | "prep" | "university" — the UI adapts its wording and fields
    pub level: String,
    /// class section (الشعبة), school levels only
    pub section: String,
    /// "sci" | "lit" | "bio" | "app", preparatory only
    pub branch: String,
    /// "HH:MM" evening reminder of tomorrow's classes ("prepare for tomorrow"), empty = off
    pub prep_reminder: String,
    /// once or twice a day, at a random good moment, a nudge saying what to study
    pub study_nudge: bool,
    /// university grading: "annual" | "courses" | "bologna" (schools have their own)
    pub grade_system: String,
    /// years in the degree (2, 4, 5 or 6): sets each year's share of the graduation average
    pub study_years: u32,
    /// coursework's share of a university mark (30–50)
    pub coursework_max: f64,
    /// school, ministerial years: how much of the yearly mark (السعي) counts, in percent
    pub ministerial_share: f64,
    /// open Word / PowerPoint as an exact PDF through Office when it is installed
    pub office_convert: bool,
    /// when classes are suspended (exam weeks, holidays), each "from/to": the first day off and
    /// the day classes are back; an empty "to" = still suspended. Kept after classes resume,
    /// so those days are never asked about.
    pub classes_off: Vec<String>,
}

impl Settings {
    /// Were there no classes on that day ("YYYY-MM-DD")?
    pub fn classes_off_on(&self, date: &str) -> bool {
        self.classes_off.iter().filter_map(|b| b.split_once('/')).any(|(from, to)| date >= from && (to.is_empty() || date < to))
    }
}

/// Where the student stopped in a file (or photo album / video).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Progress {
    /// page, slide, photo number, scroll percent or video second
    pub pos: f64,
    pub total: f64,
    /// the student said "I finished this"
    pub done: bool,
    /// they were asked once at the end and said "not yet"
    pub asked: bool,
    pub updated: i64,
}

/// A repeating review alarm, like a phone alarm.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct AlarmItem {
    pub id: String,
    /// "HH:MM"
    pub time: String,
    /// weekdays 0 = Sunday … 6 = Saturday; empty = every day
    pub days: Vec<u32>,
    pub label: String,
    pub subject_id: String,
    pub enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            lang: "ar".into(),
            theme: "midnight".into(),
            user_name: String::new(),
            university: String::new(),
            onboarded: false,
            daily_minutes: 240,
            rest_days: vec![],
            animations: true,
            reader_mode: "auto".into(),
            reader_zoom: 0.0,
            watch_enabled: true,
            watch_folder: String::new(),
            backup_folder: String::new(),
            backup_every: 7,
            reminders: true,
            class_lead: 10,
            study_reminder: "20:00".into(),
            exam_reminder_days: vec![3, 1],
            close_to_tray: true,
            gpa_scale: "percent".into(),
            sounds: true,
            tour_done: false,
            college: String::new(),
            department: String::new(),
            stage: 0,
            avatar: String::new(),
            avatar_color: "#7c6cff".into(),
            update_check: true,
            alarm_tone: "bell".into(),
            alarm_volume: 0.7,
            study_alarm: true,
            level: "university".into(),
            section: String::new(),
            branch: String::new(),
            prep_reminder: "19:00".into(),
            study_nudge: true,
            grade_system: "annual".into(),
            study_years: 4,
            coursework_max: 40.0,
            ministerial_share: 0.0,
            office_convert: true,
            classes_off: vec![],
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct FileItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub added: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Subject {
    pub id: String,
    pub name: String,
    pub code: String,
    pub color: String,
    pub icon: String,
    pub files: Vec<FileItem>,
    pub created: i64,
    pub tracking: Tracking,
    /// links that belong to the whole subject (a teacher's channel, a playlist…)
    pub links: Vec<Link>,
    pub semester_id: String,
    /// units / credit hours (0 = not set, counted as 1)
    pub credits: f64,
    /// final mark out of 100 once the result is out (worked out from `marks` when they are filled)
    pub final_grade: Option<f64>,
    /// the parts the final mark is made of, as the Iraqi systems count them
    pub marks: Marks,
}

/// University: coursework (السعي) + final exam, second round. School: two monthly exams per
/// term, the mid-year exam, the final. Every part is optional.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Marks {
    pub coursework: Option<f64>,
    pub exam: Option<f64>,
    /// passed in the second round (الدور الثاني): 10 marks off, never below 50
    pub second_round: bool,
    pub t1a: Option<f64>,
    pub t1b: Option<f64>,
    pub mid: Option<f64>,
    pub t2a: Option<f64>,
    pub t2b: Option<f64>,
}

/// One class in the weekly timetable.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ClassSlot {
    pub id: String,
    pub subject_id: String,
    /// 0 = Sunday … 6 = Saturday
    pub weekday: u32,
    /// "HH:MM"
    pub start: String,
    pub end: String,
    pub room: String,
    /// "lecture" | "lab" | "tutorial"
    pub kind: String,
    pub teacher: String,
    /// attendance is only asked for classes on/after this day (ms)
    pub created: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Semester {
    pub id: String,
    pub name: String,
    pub archived: bool,
    pub created: i64,
    /// which study year it belongs to (1…6), for the graduation average; 0 = not set
    pub stage: u32,
    /// school: a ministerial year (السادس الابتدائي، الثالث المتوسط، السادس الإعدادي)
    pub ministerial: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Lecture {
    pub id: String,
    pub subject_id: String,
    pub title: String,
    pub number: u32,
    pub date: String,
    pub notes: String,
    pub formulas: String,
    /// kept in sync with `status == "mastered"` (older data only had this flag)
    pub done: bool,
    /// "new" | "studying" | "review" | "mastered"
    pub status: String,
    pub files: Vec<FileItem>,
    pub links: Vec<Link>,
    pub created: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Link {
    pub id: String,
    pub title: String,
    pub url: String,
    pub added: i64,
}

pub const STATUSES: [&str; 4] = ["new", "studying", "review", "mastered"];

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Exam {
    pub id: String,
    pub subject_id: String,
    pub title: String,
    /// Local date-time, "YYYY-MM-DDTHH:MM".
    pub at: String,
    /// 1 (easy) .. 5 (very hard)
    pub difficulty: u8,
    pub location: String,
    /// lectures this exam covers (empty = every lecture of the subject)
    pub lecture_ids: Vec<String>,
}

/// A stored study-plan entry. Past entries are kept as history; only the
/// future part is redistributed when the plan changes or a day was missed.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct PlanItem {
    pub key: String,
    pub date: String,
    pub exam_id: String,
    pub subject_id: String,
    pub minutes: u32,
    /// lectures to study for the first time in this session
    pub lecture_ids: Vec<String>,
    /// lectures to revise (days with no new material left)
    pub revision_ids: Vec<String>,
    /// "study" | "final"
    pub kind: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Absence {
    pub id: String,
    pub date: String,
    pub note: String,
    pub excused: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct GradeItem {
    pub id: String,
    pub name: String,
    /// None = not graded yet
    pub score: Option<f64>,
    pub max: f64,
}

/// Attendance + coursework tracking for a subject.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Tracking {
    pub absences: Vec<Absence>,
    /// absences that trigger a warning (إنذار), 0 = not set
    pub warn_at: u32,
    /// absences that fail the subject, 0 = not set
    pub limit: u32,
    pub total: f64,
    pub final_max: f64,
    pub pass_mark: f64,
    pub grades: Vec<GradeItem>,
}

impl Default for Tracking {
    fn default() -> Self {
        Self { absences: vec![], warn_at: 0, limit: 0, total: 100.0, final_max: 60.0, pass_mark: 50.0, grades: vec![] }
    }
}

/// One finished focus-timer block.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct FocusSession {
    pub id: String,
    pub subject_id: String,
    pub lecture_id: String,
    /// start time, ms since epoch
    pub start: i64,
    pub minutes: f64,
    /// "" = focus timer, "read" = time spent reading a file inside the app
    pub kind: String,
    pub file_id: String,
    /// pages (or slides) covered in a reading session
    pub from: u32,
    pub to: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleStatus {
    /// past sessions that were not marked done
    pub missed: u32,
    pub missed_days: u32,
    pub missed_minutes: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SubjectWeek {
    pub subject_id: String,
    /// minutes per day of the week (7 entries)
    pub days: Vec<f64>,
    pub minutes: f64,
    /// minutes the study plan asked for in this week
    pub planned: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FocusWeek {
    pub start: String,
    pub subjects: Vec<SubjectWeek>,
    pub total: f64,
    pub today: f64,
    /// consecutive days (ending today) with any focus time
    pub streak: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Data {
    pub version: u32,
    pub settings: Settings,
    pub subjects: Vec<Subject>,
    pub lectures: Vec<Lecture>,
    pub exams: Vec<Exam>,
    pub done_sessions: HashSet<String>,
    pub cheats: Vec<CheatItem>,
    pub questions: Vec<Question>,
    pub annotations: Vec<Annotation>,
    /// last page read per PDF file id
    pub reading: HashMap<String, u32>,
    pub plan: Vec<PlanItem>,
    /// fingerprint of what the plan was built from (exams, lectures, settings)
    pub plan_sig: String,
    pub focus: Vec<FocusSession>,
    /// when the last automatic full backup was written (ms)
    pub last_full_backup: i64,
    pub classes: Vec<ClassSlot>,
    /// "YYYY-MM-DD|slotId" → "present" | "absent" | "cancelled"
    pub attendance: HashMap<String, String>,
    pub semesters: Vec<Semester>,
    /// reminders already shown: key → when (ms), pruned after a month
    pub reminded: HashMap<String, i64>,
    pub alarms: Vec<AlarmItem>,
    /// a photo of the official timetable, kept next to the weekly grid
    pub timetable_image: String,
    /// file id (or album / video key) → where the student stopped
    pub progress: HashMap<String, Progress>,
    pub video_notes: Vec<VideoNote>,
    pub skills: Vec<Skill>,
    pub skill_sessions: Vec<SkillSession>,
}

/// Something learned on one's own (programming, a language…), timed with a count-up timer.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Skill {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub created: i64,
    /// when its timer was started (ms), 0 = not running. Kept here so it survives a restart
    /// and follows the student to the other device.
    pub running_since: i64,
}

/// One stretch of time spent on a skill.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct SkillSession {
    pub id: String,
    pub skill_id: String,
    /// start time, ms since epoch
    pub start: i64,
    pub minutes: f64,
}

/// A note written while watching a video, tied to the moment it was written.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct VideoNote {
    pub id: String,
    pub file_id: String,
    /// seconds from the start of the video
    pub time: f64,
    pub text: String,
    /// a snapshot of the frame (path), "" = none
    pub image: String,
    pub created: i64,
}

/// One entry of a subject's exam-night summary sheet.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct CheatItem {
    pub id: String,
    pub subject_id: String,
    pub lecture_id: String,
    /// "formula" | "definition" | "note"
    pub kind: String,
    pub text: String,
    /// where it came from, e.g. "lecture.pdf · p. 12"
    pub source: String,
    pub created: i64,
}

/// A past exam / quiz / homework question with its solution.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Question {
    pub id: String,
    pub subject_id: String,
    /// "monthly" | "final" | "quiz" | "homework"
    pub kind: String,
    pub year: String,
    pub title: String,
    pub lecture_ids: Vec<String>,
    pub files: Vec<FileItem>,
    pub solutions: Vec<FileItem>,
    pub answer: String,
    pub created: i64,
}

/// Something the student added on a PDF page: highlight / side note (kind ""), a text box
/// ("text") or a pen stroke ("ink"). Rects and points are fractions of the page (0..1).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Annotation {
    pub id: String,
    pub file_id: String,
    pub page: u32,
    pub kind: String,
    pub rects: Vec<[f64; 4]>,
    pub strokes: Vec<Vec<[f64; 2]>>,
    /// Font size or pen width, as a fraction of the page width.
    pub size: f64,
    pub color: String,
    pub text: String,
    pub note: String,
    pub created: i64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub key: String,
    pub exam_id: String,
    pub subject_id: String,
    pub minutes: u32,
    pub lecture_ids: Vec<String>,
    pub revision_ids: Vec<String>,
    /// "study" | "final" | "exam"
    pub kind: String,
    pub done: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    pub date: String,
    pub weekday: u32,
    pub rest: bool,
    pub total: u32,
    pub sessions: Vec<Session>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub kind: String,
    pub subject_id: String,
    pub lecture_id: String,
    pub title: String,
    pub snippet: String,
    pub file_id: String,
    pub path: String,
    /// 1-based page (or slide) for matches inside documents, 0 otherwise
    pub page: u32,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub subject_id: String,
    pub lecture_id: Option<String>,
    /// files of a past-exam question; `solution: true` targets its solution files
    #[serde(default)]
    pub question_id: Option<String>,
    #[serde(default)]
    pub solution: bool,
}
