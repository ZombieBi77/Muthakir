"use strict";
/* Muthakir — shared state and helpers used by every UI file. */
/* Muthakir — UI layer. All data/logic lives in the Rust backend (src-tauri);
   in a plain browser a small in-memory mock is used so the UI can be previewed. */

const T = window.__TAURI__;
const MOBILE = /Android/i.test(navigator.userAgent);
let onApi = null; // told about every command (sync uses it to notice changes)
const api = (cmd, args) => { onApi?.(cmd); return T ? T.core.invoke(cmd, args) : Mock.invoke(cmd, args || {}); };
const fileSrc = (p) => (T ? T.core.convertFileSrc(p) : p);

let D = null;        // full data from backend
let SCHED = [];      // generated study plan
let L = I18N.ar;     // active dictionary
const st = { view: "dashboard", subjectId: null, tab: "lectures", lectureId: null, dtab: "files" };

const COLORS = ["#7c6cff", "#ec4899", "#f97316", "#10b981", "#06b6d4", "#3b82f6", "#eab308", "#ef4444", "#8b5cf6", "#14b8a6", "#f43f5e", "#84cc16"];
const EMOJIS = ["📘", "📗", "📕", "📙", "🧪", "🧬", "⚗️", "🔬", "🧮", "📐", "📊", "💻", "🖥️", "⚙️", "🏗️", "⚖️", "🩺", "💊", "🧠", "🌍", "🗺️", "📜", "🎨", "🎼", "✍️", "🗣️", "💼", "📈", "🔭", "⚡"];
const EXT_COLORS = { pdf: "#ef4444", image: "#10b981", doc: "#3b82f6", slides: "#f97316", sheet: "#16a34a", video: "#8b5cf6", audio: "#ec4899", archive: "#a16207", other: "#64748b" };
// lecture study status: id, color, weight toward real syllabus progress
const STATUS = [["new", "#64748b", 0], ["studying", "#3b82f6", 0.35], ["review", "#f59e0b", 0.65], ["mastered", "#10b981", 1]];
const stColor = (s) => (STATUS.find((x) => x[0] === s) || STATUS[0])[1];
let INDEX = {};      // file id → searchable pages
const Rec = { active: false };  // voice recorder state

// ───────────────────────── helpers ─────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ic = (n) => `<svg class="i"><use href="#i-${n}"/></svg>`;
const t = (k, vars) => {
  let s = L[k] ?? I18N.en[k] ?? k;
  if (vars) for (const [a, b] of Object.entries(vars)) s = s.replace(`{${a}}`, b);
  return s;
};
const pad = (n) => String(n).padStart(2, "0");
const locale = () => (D?.settings.lang === "en" ? "en-GB" : "ar-u-nu-latn");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const parseAt = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s || "");
  return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
};
const fmt = (d, o) => new Intl.DateTimeFormat(locale(), o).format(d);
const fmtDate = (d) => fmt(d, { weekday: "long", day: "numeric", month: "long" });
const fmtDT = (d) => fmt(d, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const fmtMin = (m) => {
  const h = Math.floor(m / 60), mm = m % 60;
  return [h ? `${h}${t("h")}` : "", mm ? `${mm}${t("m")}` : ""].filter(Boolean).join(" ") || `0${t("m")}`;
};
const fmtSize = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const shade = (hex, p) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + (p < 0 ? c : 255 - c) * p / 100)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};
const grad = (c) => `linear-gradient(135deg, ${c}, ${shade(c, -35)})`;
const subj = (id) => D.subjects.find((s) => s.id === id);
const allFiles = () => D.subjects.flatMap((s) => s.files).concat(D.lectures.flatMap((l) => l.files), D.questions.flatMap((q) => q.files.concat(q.solutions)));
const Q_ALL = [["monthly", "#3b82f6"], ["midyear", "#f59e0b"], ["final", "#ef4444"], ["ministerial", "#0ea5e9"], ["quiz", "#a855f7"], ["homework", "#10b981"]];
/** Question types for the student's level (mid-year and ministerial exams exist in schools only). */
const qKinds = () => (isSchool() ? Q_ALL : Q_ALL.filter(([k]) => k !== "midyear" && k !== "ministerial"));
const CK = [["formula", "#7c6cff"], ["definition", "#06b6d4"], ["note", "#f59e0b"]];
const qColor = (k) => (Q_ALL.find((x) => x[0] === k) || Q_ALL[0])[1];
const ckColor = (k) => (CK.find((x) => x[0] === k) || CK[2])[1];
const tabOfKind = (k) => (k === "image" ? "photos" : k === "audio" ? "audio" : "files");
const lecturesOf = (sid) => D.lectures.filter((l) => l.subjectId === sid).sort((a, b) => a.number - b.number);
const upcomingExams = () => D.exams.map((e) => ({ ...e, d: parseAt(e.at) })).filter((e) => e.d && e.d > new Date()).sort((a, b) => a.d - b.d);
/** Weighted progress: not started 0, studying 35%, needs review 65%, mastered 100%. */
function progressOf(lecs) {
  const counts = Object.fromEntries(STATUS.map(([k]) => [k, 0]));
  lecs.forEach((l) => counts[l.status in counts ? l.status : "new"]++);
  const pct = lecs.length ? Math.round(STATUS.reduce((a, [k, , w]) => a + counts[k] * w, 0) / lecs.length * 100) : 0;
  return { pct, counts, total: lecs.length };
}
const stackedBar = (p) => `<div class="stack">${STATUS.slice(1).reverse().map(([k, c]) => `<i data-w="${p.total ? p.counts[k] / p.total * 100 : 0}%" style="background:${c}" title="${t("st_" + k)}: ${p.counts[k]}"></i>`).join("")}</div>`;
const statusBadge = (l) => `<button class="st-badge" data-act="cycleStatus" data-id="${l.id}" style="--c:${stColor(l.status)}" title="${t("status")}"><span class="d"></span>${t("st_" + (l.status || "new"))}</button>`;
const debounce = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };
const anim = () => D?.settings.animations !== false;
const stamp = () => { const d = new Date(); return `${ymd(d)} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; };
const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(blob); });
const ytId = (url) => (/youtu(?:\.be\/|be(?:-nocookie)?\.com\/(?:\S*?[?&]v=|shorts\/|embed\/|live\/))([\w-]{11})/.exec(url) || [])[1];
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
// smooth cross-fade for theme changes (View Transitions API in WebView2)
const vt = (fn) => {
  if (!document.startViewTransition || !anim()) return fn();
  const v = document.startViewTransition(fn);
  v.ready.catch(() => {}); v.finished.catch(() => {});
};


// ── semesters: subjects of archived semesters drop out of everyday views
const semOf = (s) => (D.semesters || []).find((m) => m.id === s.semesterId);
const isArchived = (s) => !!semOf(s)?.archived;
const activeSubjects = () => D.subjects.filter((s) => !isArchived(s));
/** "HH:MM" → minutes since midnight */
const toMin = (hm) => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ""); return m ? +m[1] * 60 + +m[2] : 0; };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

// ── local profile avatar: an emoji, or the first letter of the name, on the user's colour
const AVATARS = ["🎓", "🦉", "🦊", "🐼", "🐯", "🦁", "🐨", "🐸", "🐙", "🦄", "🌟", "🚀", "📚", "💡", "🧠", "🩺", "⚙️", "💻", "🎨", "⚖️"];
function avatarHTML(size = 34, s = D.settings) {
  const c = s.avatarColor || "#7c6cff";
  if (s.avatar?.startsWith("data:image/")) return `<span class="avatar pic" style="--s:${size}px"><img src="${esc(s.avatar)}" alt="" draggable="false"></span>`; // own photo
  const inner = s.avatar ? esc(s.avatar) : esc((s.userName || "").trim().charAt(0) || "🎓");
  return `<span class="avatar ${s.avatar ? "emo" : ""}" style="--s:${size}px;background:${grad(c)}">${inner}</span>`;
}

// ── education level: the app adapts its words and fields to the student's stage
const LEVELS = ["primary", "middle", "prep", "university"];
const LVL_ICON = { primary: "🎒", middle: "📗", prep: "📘", university: "🎓" };
const GRADES = { primary: [1, 2, 3, 4, 5, 6], middle: [1, 2, 3], prep: [4, 5, 6], university: [1, 2, 3, 4, 5, 6] };
const BRANCHES = ["sci", "lit", "bio", "app"];
const level = () => D?.settings?.level || "university";
const isSchool = () => level() !== "university";
/** "المرحلة الثالثة" for university, "الصف الثالث المتوسط · أحيائي · شعبة ب" for school. */
function gradeLabel(s = D.settings) {
  const lv = s.level || "university";
  if (lv === "university") return s.stage ? t("stage_n", { n: t("ord_" + s.stage) }) : "";
  return [s.stage ? t("grade_n", { n: t("ordm_" + s.stage), l: t("lvl_adj_" + lv) }) : "", lv === "prep" && s.branch ? t("br_" + s.branch) : "", s.section ? t("section_n", { n: s.section }) : ""].filter(Boolean).join(" · ");
}
const profileLine = () => [D.settings.university, gradeLabel()].filter(Boolean).join(" · ");

/** School wording: "حصة" in the timetable, "درس" inside a subject, teacher/school/school-year. */
const TT_KEYS = /^(tt_|att_|rm_|add_class|edit_class|classes_week|today_classes|no_classes_today|nav_timetable|tour_timetable|class_)/;
function schoolDict(base, lang) {
  const out = {};
  const ar = [[/محاضراتك/g, "دروسك"], [/محاضراتها/g, "دروسها"], [/محاضرته/g, "درسه"], [/المحاضرات/g, "الدروس"], [/محاضرات/g, "دروس"], [/المحاضرة/g, "الدرس"], [/محاضرة/g, "درس"]];
  const arT = [[/محاضراتك/g, "حصصك"], [/المحاضرات/g, "الحصص"], [/محاضرات/g, "حصص"], [/المحاضرة/g, "الحصة"], [/محاضرة/g, "حصة"]];
  const arAll = [[/الأستاذ/g, "المدرّس"], [/القاعة/g, "المكان"], [/كليتك/g, "مدرستك"], [/الجامعة/g, "المدرسة"]];
  const en = [[/lectures/g, "lessons"], [/Lectures/g, "Lessons"], [/lecture/g, "lesson"], [/Lecture/g, "Lesson"], [/University/g, "School"], [/your college/g, "your school"]];
  for (const [k, v] of Object.entries(base)) {
    if (typeof v !== "string") { out[k] = v; continue; }
    const rules = lang === "en" ? en : [...(TT_KEYS.test(k) ? arT : ar), ...arAll];
    out[k] = rules.reduce((s, [a, b]) => s.replace(a, b), v);
  }
  return Object.assign(out, (I18N_SCHOOL[lang] || {}));
}
