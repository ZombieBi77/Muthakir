"use strict";
const REPO = "ZombieBi77/Muthakir";
const DL = {
  win: `https://github.com/${REPO}/releases/latest/download/Muthakir-Setup.exe`,
  and: `https://github.com/${REPO}/releases/latest/download/Muthakir.apk`,
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const EN = {
  brand: "Muthakir",
  n_features: "Features", n_tour: "Tour", n_sync: "Phone", n_gpa: "GPA", n_faq: "FAQ", n_download: "Download",
  h_pill: "New: GPA on the Iraqi system",
  h_title: "Study smarter,<br><span class=\"grad\">not longer.</span>",
  h_lead: "Your subjects, lectures, handouts, exams and GPA in one tidy place. On your PC and your phone, kept in sync.",
  dl_generic: "Free download", dl_other: "All platforms",
  t_free: "Completely free", t_ads: "No ads", t_acc: "No account", t_off: "Works offline",
  s_ads: "ads", s_plat: "platforms: Windows and Android", s_themes: "themes", s_local: "of your data stays on your device",
  f_kicker: "Everything you need", f_title: "From the first lecture to the last exam",
  f_sub: "Instead of ten apps and files scattered across chats, Muthakir keeps it all together and in order.",
  f1_t: "Subjects and lectures", f1_d: "Every subject gets its color, every lecture its handouts, photos, videos, notes and formulas. Drag and drop files, and track what you've mastered and what needs review.",
  f2_t: "Exam countdowns and a review plan", f2_d: "A live countdown for every exam, and a daily plan that arranges itself by difficulty, days left and how much is still ahead.",
  f3_t: "Read and highlight your handouts", f3_d: "PDF, Word, slides, video and YouTube inside the app. Highlight with colors that mean something, draw with a pen, and pick up on the page you left.",
  f4_t: "Timetable and attendance", f4_d: "Your weekly timetable. After each class it asks \"did you attend?\", counts absences and warns you before a warning.",
  f5_t: "Focus timer and alarms", f5_d: "Focus sessions with ready-made patterns, stats on your study hours, and an alarm that rings even when the app is closed.",
  f6_t: "Smart study nudges", f6_d: "Once or twice a day at a good, changing time, telling you exactly what to study. Never during a class, and not if you just studied.",
  f7_t: "Search everything", f7_d: "Ctrl+K finds any subject, lecture or note, even words inside your handouts. It also handles Arabic letter variants.",
  f8_t: "Your look, your language", f8_d: "Arabic and English, and 14 well-known themes. Built for every level: primary, middle, high school and university.",
  tour_kicker: "Quick tour", tour_title: "See for yourself",
  tb_home: "Home", tb_subj: "Subject", tb_time: "Timetable", tb_focus: "Study", tb_gpa: "GPA",
  sy_kicker: "PC and phone", sy_title: "Your subjects in your pocket",
  sy_sub: "The phone app has everything the PC has, and more: snap the whiteboard, share files straight from Telegram, and get reminders while the app is closed.",
  st1_t: "Turn on sync on the PC", st1_d: "Settings → Sync shows a QR code.",
  st2_t: "Scan it with your phone", st2_d: "Only once. No account, no email.",
  st3_t: "That's it", st3_d: "Whenever you open the app on the same Wi-Fi they sync on their own. Everything travels encrypted, and edits on both devices are merged, not overwritten.",
  g_kicker: "New in 2.9", g_title: "Your real GPA, on the Iraqi system",
  g_sub: "Not a generic GPA calculator. Built on the official exam rules of Iraqi universities and the school system.",
  g1: "Annual, course (credit) and Bologna systems",
  g2: "Coursework + final, and the second round takes 10 marks off, floored at 50",
  g3: "Graduation average weighted per study year (10 / 20 / 30 / 40…)",
  g4: "Schools: monthly exams, mid-year, coursework, exemptions and ministerial grades",
  g5: "\"What do I need?\" tells you the mark you need to reach your target",
  p_title: "Your files are yours alone",
  p_sub: "No account, no server, no ads, no tracking. All your subjects and files live on your device. The app only goes online to check for a new version.",
  p1_t: "Automatic backups", p1_d: "A restore point every day, and a full backup you can move to any PC.",
  p2_t: "One-click updates", p2_d: "When a new version is out, the app tells you and updates itself. Your data stays as it is.",
  p3_t: "Open source", p3_d: "All the code is on GitHub, built with Rust and Tauri.",
  d_kicker: "Download", d_title: "Get it now, for free", d_ver: "Latest version:",
  d_win: "Windows 10 and 11 · 64-bit", d_get_win: "Download for PC",
  d_and_t: "Android", d_and: "Phone or tablet · Android 8 and newer", d_get_and: "Download for phone",
  d_here: "Your device",
  d_ios: "Muthakir isn't available for iPhone, iPad or Mac yet. Open this page on a Windows PC or an Android phone.",
  d_h1: "Windows showed a blue warning", d_h1a: "That's normal for a new app that isn't signed with a paid certificate. Click \"More info\", then \"Run anyway\".",
  d_h2: "My phone won't install it", d_h2a: "The first time, Android asks you to let your browser install apps. Tap Settings → Allow from this source, then go back and tap Install.",
  q_kicker: "FAQ", q_title: "What students ask",
  q1: "Is it really free? Where are the ads?", a1: "Completely free. No ads, no subscription, no locked features. And it will stay that way.",
  q2: "Does it need internet?", a2: "No. Everything works offline. Internet is only used to check for updates and play YouTube links you add.",
  q3: "How do I move my subjects to my phone?", a3: "Install the app, turn on sync in the PC's settings and scan the code with your phone. Both need to be on the same Wi-Fi.",
  q4: "Is it for school or just university?", a4: "Both. You pick your level the first time, and the app adapts its wording and GPA rules to it.",
  q5: "If my PC breaks, do I lose my files?", a5: "Make a full backup from Settings → Backup, or let it copy itself to a USB stick or OneDrive. And if your phone is linked, all your subjects are on it too.",
  q6: "Is there an iPhone version?", a6: "Not right now. Only Windows and Android (phones and tablets).",
  fin_title: "Ready to start?", fin_btn: "Get Muthakir for free",
  foot: "Made with love for students in Iraq. No ads, ever.",
};
const AR_DYN = { win: "تنزيل لـ Windows", and: "تنزيل لأندرويد", size: "مجاني · {s} ميغابايت", other: "منصات ثانية", all: "كل المنصات" };
const EN_DYN = { win: "Download for Windows", and: "Download for Android", size: "Free · {s} MB", other: "Other platforms", all: "All platforms" };

// ── language ──
const AR = {};
$$("[data-t]").forEach((el) => { AR[el.dataset.t] ??= el.innerHTML; });
let lang = localStorage.getItem("mk-lang") || ((navigator.language || "ar").toLowerCase().startsWith("ar") ? "ar" : "en");
function applyLang() {
  const en = lang === "en", dict = en ? EN : AR;
  document.documentElement.lang = lang;
  document.documentElement.dir = en ? "ltr" : "rtl";
  $$("[data-t]").forEach((el) => { const v = dict[el.dataset.t]; if (v != null) el.innerHTML = v; });
  $$("[data-shot]").forEach((img) => { img.src = `img/${lang}-${img.dataset.shot}.webp`; });
  $("#lang").textContent = en ? "عربي" : "EN";
  document.title = en ? "Muthakir — your study and lecture organizer" : "مُذاكِر — منظّم دراستك ومحاضراتك";
  paintDownload();
}
$("#lang").addEventListener("click", () => { lang = lang === "en" ? "ar" : "en"; localStorage.setItem("mk-lang", lang); applyLang(); });

// ── device detection ──
const ua = navigator.userAgent;
const OS = /android/i.test(ua) ? "and"
  : /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1) ? "ios"
  : /windows/i.test(ua) ? "win"
  : /mac os|macintosh/i.test(ua) ? "ios" : "other";
const ICONS = {
  win: '<svg viewBox="0 0 24 24"><path d="M3 5.5 10.5 4.5v7H3zM11.5 4.3 21 3v8.5h-9.5zM3 12.5h7.5v7L3 18.5zM11.5 12.5H21V21l-9.5-1.3z"/></svg>',
  and: '<svg viewBox="0 0 24 24"><path d="M17.6 9.48 19.44 6.3a.38.38 0 0 0-.66-.38l-1.87 3.23a11.4 11.4 0 0 0-9.82 0L5.22 5.92a.38.38 0 0 0-.66.38L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z"/></svg>',
};
const sizes = {};
function paintDownload() {
  const T = lang === "en" ? EN_DYN : AR_DYN, mine = OS === "win" || OS === "and";
  const main = $("#dlMain"), final = $("#dlFinal");
  if (mine) {
    main.href = final.href = DL[OS];
    $("#dlIcon").innerHTML = ICONS[OS];
    $("#dlLabel").textContent = T[OS];
    $("#dlSub").textContent = sizes[OS] ? T.size.replace("{s}", sizes[OS]) : "";
    $("#dlOther").textContent = T.other;
    $$(".dl-smart").forEach((a) => (a.href = DL[OS]));
  } else {
    main.href = final.href = "#download";
    $("#dlIcon").innerHTML = "";
    $("#dlSub").textContent = "";
    $("#dlOther").textContent = T.all;
  }
  $("#cardWin").classList.toggle("mine", OS === "win");
  $("#cardAnd").classList.toggle("mine", OS === "and");
  $("#iosNote").hidden = OS !== "ios";
  for (const k of ["win", "and"]) $(k === "win" ? "#sizeWin" : "#sizeAnd").textContent = sizes[k] ? `${sizes[k]} ${lang === "en" ? "MB" : "ميغابايت"}` : "";
}

// latest release: version and file sizes (the links work without this)
fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
  .then((r) => (r.ok ? r.json() : null))
  .then((rel) => {
    if (!rel) return;
    const v = (rel.tag_name || "").replace(/^v/, "");
    if (v) { $("#verText").textContent = v; $$(".pill .ver").forEach((e) => (e.textContent = v.split(".").slice(0, 2).join("."))); }
    for (const a of rel.assets || []) {
      const mb = (a.size / 1048576).toFixed(1);
      if (a.name === "Muthakir-Setup.exe") sizes.win = mb;
      if (a.name === "Muthakir.apk") sizes.and = mb;
    }
    paintDownload();
  })
  .catch(() => {});

// ── tour tabs ──
$$(".tabs button").forEach((b) => b.addEventListener("click", () => {
  if (b.classList.contains("on")) return;
  $$(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  const img = $("#tourImg");
  img.classList.add("swap");
  const next = new Image();
  next.src = `img/${lang}-${b.dataset.tab}.webp`;
  const show = () => { img.dataset.shot = b.dataset.tab; img.src = next.src; requestAnimationFrame(() => img.classList.remove("swap")); };
  next.decode ? next.decode().then(show, show) : (next.onload = show);
}));

// ── nav ──
const nav = $("#nav");
const onScroll = () => nav.classList.toggle("solid", scrollY > 10);
addEventListener("scroll", onScroll, { passive: true }); onScroll();
$("#burger").addEventListener("click", () => nav.classList.toggle("open"));
$$("#links a").forEach((a) => a.addEventListener("click", () => nav.classList.remove("open")));

// ── reveal on scroll ──
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
$$(".reveal").forEach((el) => {
  const sib = [...el.parentElement.children].filter((c) => c.classList.contains("reveal"));
  el.style.setProperty("--d", Math.min(sib.indexOf(el), 6) * 0.06 + "s");
  io.observe(el);
});

// ── background: light follows the mouse, animation pauses when the tab is hidden ──
if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
  let raf = 0, mx = innerWidth / 2, my = innerHeight / 3;
  addEventListener("pointermove", (e) => {
    mx = e.clientX; my = e.clientY;
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      document.documentElement.style.setProperty("--px", mx + "px");
      document.documentElement.style.setProperty("--py", my + "px");
    });
  }, { passive: true });
}
document.addEventListener("visibilitychange", () => document.documentElement.classList.toggle("paused", document.hidden));

// ── card glow follows the pointer ──
$$(".card").forEach((c) => c.addEventListener("pointermove", (e) => {
  const r = c.getBoundingClientRect();
  c.style.setProperty("--mx", e.clientX - r.left + "px");
  c.style.setProperty("--my", e.clientY - r.top + "px");
}));

applyLang();
