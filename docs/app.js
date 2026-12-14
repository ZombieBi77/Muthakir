"use strict";
const REPO = "ZombieBi77/Muthakir";
const DL = {
  win: `https://github.com/${REPO}/releases/latest/download/Muthakir-Setup.exe`,
  and: `https://github.com/${REPO}/releases/latest/download/Muthakir.apk`,
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const FINE = matchMedia("(hover: hover) and (pointer: fine)").matches;
const STILL = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (typeof Scene === "undefined" || !Scene) document.documentElement.classList.add("no-gl");
const GL = typeof Scene !== "undefined" ? Scene : null;

const EN = {
  brand: "Muthakir",
  n_features: "Features", n_tour: "Tour", n_sync: "Phone", n_gpa: "GPA", n_faq: "FAQ", n_download: "Download",
  h_pill: "New: GPA on the Iraqi system",
  h_title: "Study smarter,<br><span class=\"grad\">not longer.</span>",
  h_lead: "Your subjects, lectures, handouts, exams and GPA in one tidy place. On your PC and your phone, kept in sync.",
  dl_generic: "Free download", dl_other: "All platforms",
  t_free: "Completely free", t_ads: "No ads", t_acc: "No account", t_off: "Works offline",
  scroll: "SCROLL",
  mq: "Free ✦ No ads ✦ No account ✦ Works offline ✦ Windows ✦ Android ✦ Arabic & English ✦ ",
  s_ads: "ads", s_plat: "platforms: Windows and Android", s_themes: "themes", s_local: "of your data stays on your device",
  f_kicker: "Everything you need", f_title: "From the first lecture<br>to the last exam",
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
  sy_kicker: "PC and phone", sy_title: "Your subjects<br>in your pocket",
  sy_sub: "The phone app has everything the PC has, and more: snap the whiteboard, share files straight from Telegram, and get reminders while the app is closed.",
  st1_t: "Turn on sync on the PC", st1_d: "Settings → Sync shows a QR code.",
  st2_t: "Scan it with your phone", st2_d: "Only once. No account, no email.",
  st3_t: "That's it", st3_d: "Whenever you open the app on the same Wi-Fi they sync on their own. Everything travels encrypted, and edits on both devices are merged, not overwritten.",
  g_kicker: "New in 2.9", g_title: "Your real GPA,<br>on the Iraqi system",
  g_sub: "Not a generic GPA calculator. Built on the official exam rules of Iraqi universities and the school system.",
  g_num: "graduation average so far · Very good",
  g1: "Annual, course (credit) and Bologna systems",
  g2: "Coursework + final, and the second round takes 10 marks off, floored at 50",
  g3: "Graduation average weighted per study year (10 / 20 / 30 / 40…)",
  g4: "Schools: monthly exams, mid-year, coursework, exemptions and ministerial grades",
  g5: "\"What do I need?\" tells you the mark you need to reach your target",
  p_kicker: "Your privacy", p_title: "Your files are yours alone",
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
  ft_dl: "Download", ft_all: "All releases", ft_site: "Site", ft_more: "More", ft_code: "Source code", ft_bug: "Report a problem", ft_ver: "Version", ft_top: "Back to top",
};
const AR_DYN = { win: "تنزيل لـ Windows", and: "تنزيل لأندرويد", size: "مجاني · {s} ميغابايت", mb: "ميغابايت", other: "منصات ثانية", all: "كل المنصات" };
const EN_DYN = { win: "Download for Windows", and: "Download for Android", size: "Free · {s} MB", mb: "MB", other: "Other platforms", all: "All platforms" };

// ───────── language ─────────
const AR = {};
$$("[data-t]").forEach((el) => { AR[el.dataset.t] ??= el.innerHTML; });
let lang = localStorage.getItem("mk-lang") || ((navigator.language || "ar").toLowerCase().startsWith("ar") ? "ar" : "en");

// wrap every word of a heading so it can slide up from a mask
function splitWords(el) {
  let i = 0;
  const walk = (node) => {
    [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) return frag.append(part);
          const w = document.createElement("span"); w.className = "w";
          const s = document.createElement("span"); s.textContent = part; s.style.setProperty("--i", i++);
          w.append(s); frag.append(w);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && n.tagName !== "BR") walk(n);
    });
  };
  walk(el);
}
function applyLang() {
  const en = lang === "en", dict = en ? EN : AR;
  document.documentElement.lang = lang;
  document.documentElement.dir = en ? "ltr" : "rtl";
  $$("[data-t]").forEach((el) => { const v = dict[el.dataset.t]; if (v != null) el.innerHTML = v; });
  $$(".split").forEach(splitWords);
  $$("[data-shot]").forEach((img) => { img.src = `img/${lang}-${img.dataset.shot}.webp`; });
  const mq = $("#mq"); const one = mq.firstElementChild.outerHTML; mq.innerHTML = one.repeat(6);
  $("#lang").textContent = en ? "عربي" : "EN";
  document.title = en ? "Muthakir — your study and lecture organizer" : "مُذاكِر — منظّم دراستك ومحاضراتك";
  paintDownload();
}
$("#lang").addEventListener("click", () => {
  lang = lang === "en" ? "ar" : "en"; localStorage.setItem("mk-lang", lang);
  applyLang(); $$(".split").forEach((e) => e.classList.add("in"));
  GL && GL.burst(1.4);
});

// ───────── device + download ─────────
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
    $("#dlIcon").innerHTML = ""; $("#dlSub").textContent = "";
    $("#dlOther").textContent = T.all;
  }
  $("#cardWin").classList.toggle("mine", OS === "win");
  $("#cardAnd").classList.toggle("mine", OS === "and");
  $("#iosNote").hidden = OS !== "ios";
  $("#sizeWin").textContent = sizes.win ? `${sizes.win} ${T.mb}` : "";
  $("#sizeAnd").textContent = sizes.and ? `${sizes.and} ${T.mb}` : "";
}
fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
  .then((r) => (r.ok ? r.json() : null))
  .then((rel) => {
    if (!rel) return;
    const v = (rel.tag_name || "").replace(/^v/, "");
    if (v) { $("#verText").textContent = v; $("#footVer").textContent = v; $$(".pill .ver").forEach((e) => (e.textContent = v.split(".").slice(0, 2).join("."))); }
    for (const a of rel.assets || []) {
      const mb = (a.size / 1048576).toFixed(1);
      if (a.name === "Muthakir-Setup.exe") sizes.win = mb;
      if (a.name === "Muthakir.apk") sizes.and = mb;
    }
    paintDownload();
  })
  .catch(() => {});

applyLang();

// ───────── smooth scroll (desktop wheel only; touch keeps native momentum) ─────────
const smooth = FINE && !STILL;
let sTarget = scrollY, sCur = scrollY, sAnim = false;
const maxScroll = () => document.documentElement.scrollHeight - innerHeight;
if (smooth) {
  addEventListener("wheel", (e) => {
    if (e.ctrlKey || document.documentElement.classList.contains("loading")) return;
    e.preventDefault();
    const d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
    if (!sAnim) sTarget = sCur = scrollY;
    sTarget = clamp(sTarget + d, 0, maxScroll()); sAnim = true;
  }, { passive: false });
  addEventListener("scroll", () => { if (!sAnim) sTarget = sCur = scrollY; }, { passive: true });
}
function goTo(y) {
  y = clamp(y, 0, maxScroll());
  if (smooth) { if (!sAnim) sCur = scrollY; sTarget = y; sAnim = true; }
  else scrollTo({ top: y, behavior: STILL ? "auto" : "smooth" });
}
$$('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => {
  const id = a.getAttribute("href");
  const el = id === "#top" ? document.body : $(id);
  if (!el) return;
  e.preventDefault();
  $("#nav").classList.remove("open");
  goTo(id === "#top" ? 0 : el.getBoundingClientRect().top + scrollY - 70);
}));

// ───────── reveals and counters ─────────
function countUp(el) {
  const to = parseFloat(el.dataset.count), dec = +(el.dataset.dec || 0), suf = el.dataset.suffix || "";
  if (STILL || to === 0) { el.textContent = to.toFixed(dec) + suf; return; }
  const t0 = performance.now(), dur = 1800;
  const step = (now) => {
    const p = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - p, 4);
    el.textContent = (to * e).toFixed(dec) + suf;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function startReveals() {
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add("in");
    $$("[data-count]", e.target).forEach(countUp);
    io.unobserve(e.target);
  }), { rootMargin: "0px 0px -10% 0px" });
  $$(".rv, .split").forEach((el) => {
    const sib = [...el.parentElement.children].filter((c) => c.classList.contains("rv"));
    if (sib.length > 1) el.style.setProperty("--d", Math.min(sib.indexOf(el), 6) * 0.08 + "s");
    io.observe(el);
  });
}

// ───────── loader ─────────
(function loader() {
  const imgs = [...document.images].filter((i) => !i.loading || i.loading !== "lazy").slice(0, 6);
  let done = 0, shown = 0;
  const total = imgs.length + 1;
  const tick = () => done++;
  imgs.forEach((i) => (i.complete ? tick() : (i.addEventListener("load", tick), i.addEventListener("error", tick))));
  tick(); // the scene itself
  const t0 = performance.now();
  const num = $("#ldNum"), bar = $("#ldBar");
  const run = (now) => {
    const real = done / total, timeCap = clamp((now - t0) / 1100, 0, 1);
    shown += (Math.min(real, timeCap) - shown) * 0.12;
    if (Math.min(real, timeCap) >= 1 && shown > 0.985) shown = 1;
    const pct = Math.round(shown * 100);
    num.textContent = String(pct).padStart(3, "0"); bar.style.width = pct + "%";
    if (shown < 1 && now - t0 < 6000) return requestAnimationFrame(run);
    finish();
  };
  let finished = false;
  const finish = () => {
    if (finished) return; finished = true;
    num.textContent = "100"; bar.style.width = "100%";
    setTimeout(() => {
      $("#loader").classList.add("out");
      document.documentElement.classList.remove("loading");
      GL && GL.burst(2.2);
      setTimeout(startReveals, 250);
    }, 220);
  };
  setTimeout(finish, 7000); // never keep the page waiting, even in a background tab
  if (STILL) { finished = true; $("#loader").classList.add("out"); document.documentElement.classList.remove("loading"); startReveals(); }
  else requestAnimationFrame(run);
})();

// ───────── cursor, magnetic buttons, feature preview ─────────
const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
const ring = { x: mouse.x, y: mouse.y };
const cur = $(".cursor"), dot = $(".c-dot"), ringEl = $(".c-ring");
const prev = document.createElement("div"); prev.className = "fpreview"; prev.innerHTML = "<img alt=''>"; document.body.append(prev);
const pv = { x: 0, y: 0, on: false };
if (FINE) {
  addEventListener("pointermove", (e) => {
    mouse.x = e.clientX; mouse.y = e.clientY; cur.classList.add("live");
    cur.classList.toggle("hover", !!e.target.closest("a, button, summary, .frow"));
  }, { passive: true });
  addEventListener("pointerdown", () => cur.classList.add("down"));
  addEventListener("pointerup", () => cur.classList.remove("down"));
  $$(".mag").forEach((b) => {
    b.addEventListener("pointermove", (e) => {
      const r = b.getBoundingClientRect();
      b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.22}px, ${(e.clientY - r.top - r.height / 2) * 0.3}px)`;
    });
    b.addEventListener("pointerleave", () => (b.style.transform = ""));
  });
  const shots = ["subject", "dashboard", "subject", "timetable", "focus", "focus", "subject", "semesters"];
  $$(".frow").forEach((row, i) => {
    row.addEventListener("pointerenter", () => { prev.firstChild.src = `img/${lang}-${shots[i]}.webp`; prev.classList.add("on"); pv.on = true; });
    row.addEventListener("pointerleave", () => { prev.classList.remove("on"); pv.on = false; });
  });
}

$("#toTop").addEventListener("click", () => goTo(0));

// ───────── nav ─────────
const nav = $("#nav");
$("#burger").addEventListener("click", () => nav.classList.toggle("open"));

// ───────── one loop drives everything that follows the scroll ─────────
const sections = $$("main > section");
const showSec = $("#show"), showWin = $("#showWin"), showPhone = $("#showPhone");
const tour = $("#tour"), track = $("#tourTrack"), tourBar = $("#tourBar");
const hudSec = $("#hudSec"), hudBar = $("#hudBar b");
let lastY = scrollY, lastT = performance.now(), curSec = null;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  // smooth scroll step
  if (smooth && sAnim) {
    sCur += (sTarget - sCur) * (1 - Math.exp(-9 * dt));
    if (Math.abs(sTarget - sCur) < 0.4) { sCur = sTarget; sAnim = false; }
    scrollTo(0, sCur);
  }
  const y = scrollY, H = innerHeight, W = innerWidth, rtl = document.documentElement.dir === "rtl";

  // nav: glass after the top, hides while reading down, comes back on the way up
  nav.classList.toggle("solid", y > 30);
  if (!nav.classList.contains("open")) nav.classList.toggle("hide", y > 700 && y > lastY + 2 ? true : y < lastY - 2 ? false : nav.classList.contains("hide"));
  lastY = y;

  // HUD
  hudBar.style.transform = `scaleX(${clamp(y / Math.max(1, maxScroll()), 0, 1)})`;

  // which section owns the middle of the screen → particle shape and place
  const mid = H * 0.5;
  let owner = sections[0];
  for (const s of sections) { const r = s.getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) { owner = s; break; } }
  if (owner !== curSec) {
    curSec = owner;
    hudSec.textContent = owner.dataset.hud || "00";
  }
  if (GL) {
    const mobile = W < 820;
    const halfW = (5.2 / 1.7) * (W / H), halfH = 5.2 / 1.7;
    const side = +(owner.dataset.side || 0);
    let ox = side * (rtl ? -1 : 1) * halfW * 0.5, oy = +(owner.dataset.y || 0) * halfH, sc = +(owner.dataset.scale || 1), al = +(owner.dataset.alpha || 1);
    if (mobile) { ox = 0; sc *= 0.72; if (owner.classList.contains("hero")) { oy = halfH * 0.6; sc *= 0.9; } else al *= 0.32; }
    GL.set(+(owner.dataset.shape || 0), ox, oy, sc, al);
  }

  // showcase: the app window tilts up and flattens as it arrives
  {
    const r = showSec.getBoundingClientRect();
    const p = clamp((H - r.top) / (H + r.height * 0.35), 0, 1);
    const e = easeOut(clamp(p * 1.25, 0, 1));
    showWin.style.transform = e >= 0.999 ? "none" : `translateY(${(1 - e) * 120}px) rotateX(${(1 - e) * 32}deg) scale(${0.8 + 0.2 * e})`;
    showPhone.style.transform = `translateY(${(1 - easeOut(clamp(p * 1.1 - 0.1, 0, 1))) * 340}px)`;
  }

  // tour: vertical scroll slides the gallery sideways
  {
    const r = tour.getBoundingClientRect();
    const p = clamp(-r.top / (r.height - H), 0, 1);
    const dist = Math.max(0, track.scrollWidth - W);
    track.style.transform = `translate3d(${(rtl ? 1 : -1) * dist * p}px,0,0)`;
    tourBar.style.transform = `scaleX(${p})`;
  }

  // cursor + preview follow with a little lag
  if (FINE) {
    const k = 1 - Math.exp(-18 * dt);
    ring.x += (mouse.x - ring.x) * k; ring.y += (mouse.y - ring.y) * k;
    dot.style.transform = `translate(${mouse.x}px, ${mouse.y}px)`;
    ringEl.style.transform = `translate(${ring.x}px, ${ring.y}px)`;
    if (pv.on || prev.classList.contains("on")) {
      const kk = 1 - Math.exp(-10 * dt);
      pv.x += (mouse.x - (rtl ? 470 : -30) - pv.x) * kk; pv.y += (mouse.y - 130 - pv.y) * kk;
      prev.style.transform = `translate(${pv.x}px, ${pv.y}px) rotate(${clamp((mouse.x - pv.x - (rtl ? -470 : 30)) * 0.02, -6, 6)}deg)`;
    }
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
