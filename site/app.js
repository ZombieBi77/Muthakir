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
  brand: "Muthakir", n_download: "Download", hud_note: "Free · No ads",
  h_label: "Your study organizer · Windows and Android",
  h_title: "Muthakir",
  h_tag: "Study smarter, not longer.",
  dl_generic: "Free download",
  c1_t: "Organize.", c1_d: "Subjects, lectures, handouts and exams, in one tidy place.",
  c2_t: "Sync.", c2_d: "The same subjects on your PC and phone. No account, everything encrypted.",
  c3_t: "Calculate.", c3_d: "Your real GPA on the Iraqi system, and what you need to reach your goal.",
  tour_label: "Inside the app",
  fin_title: "Start now.", and: "Android",
  facts: "Free · No ads · Your data stays on your device",
  ios: "Muthakir isn't available for iPhone or Mac yet. Open this page on a Windows PC or an Android phone.",
  q1: "Does it need internet?", a1: "No. Everything works offline; internet is only for updates.",
  q2: "How do I link my phone?", a2: "On the PC: Settings → Sync, then scan the code with your phone. Both on the same Wi-Fi.",
  q3: "I got a warning while installing", a3: "Normal for a new app. On the PC click \"More info\" then \"Run anyway\"; on the phone allow your browser to install apps.",
  ft_all: "All releases", ft_code: "Source code", ft_bug: "Report a problem",
};
const DYN = {
  ar: { win: "تنزيل لـ Windows", and: "تنزيل لأندرويد", mb: "ميغابايت" },
  en: { win: "Download for Windows", and: "Download for Android", mb: "MB" },
};

// ───────── language ─────────
const AR = {};
$$("[data-t]").forEach((el) => { AR[el.dataset.t] ??= el.innerHTML; });
let lang = localStorage.getItem("mk-lang") || ((navigator.language || "ar").toLowerCase().startsWith("ar") ? "ar" : "en");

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
  $$(".ch h2").forEach((h) => (h.innerHTML = `<span>${h.innerHTML}</span>`));
  $$("[data-shot]").forEach((img) => { img.src = `img/${lang}-${img.dataset.shot}.webp`; });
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
const ICONS = { win: $("#btnWin .os-ic").innerHTML, and: $("#btnAnd .os-ic").innerHTML };
const sizes = {};
function paintDownload() {
  const T = DYN[lang], mine = OS === "win" || OS === "and";
  if (mine) {
    $("#dlMain").href = $("#dlTop").href = DL[OS];
    $("#dlIcon").innerHTML = ICONS[OS];
    $("#dlLabel").textContent = T[OS];
    $("#dlSize").textContent = sizes[OS] ? `${sizes[OS]} ${T.mb}` : "";
  }
  $("#btnWin").classList.toggle("mine", OS === "win");
  $("#btnAnd").classList.toggle("mine", OS === "and");
  // the device's own button is the bright one
  const [a, b] = OS === "and" ? ["#btnAnd", "#btnWin"] : ["#btnWin", "#btnAnd"];
  $(a).classList.replace("line", "solid"); $(b).classList.replace("solid", "line");
  $("#iosNote").hidden = OS !== "ios";
  $("#sizeWin").textContent = sizes.win ? `${sizes.win} ${T.mb}` : "";
  $("#sizeAnd").textContent = sizes.and ? `${sizes.and} ${T.mb}` : "";
}
fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
  .then((r) => (r.ok ? r.json() : null))
  .then((rel) => {
    if (!rel) return;
    const v = (rel.tag_name || "").replace(/^v/, "");
    if (v) $("#footVer").textContent = v;
    for (const a of rel.assets || []) {
      const mb = (a.size / 1048576).toFixed(1);
      if (a.name === "Muthakir-Setup.exe") sizes.win = mb;
      if (a.name === "Muthakir.apk") sizes.and = mb;
    }
    paintDownload();
  })
  .catch(() => {});

applyLang();

// ───────── numbers that scramble into place ─────────
const GLYPHS = "0123456789#/+×";
function scramble(el, to) {
  if (el.dataset.v === to) return;
  el.dataset.v = to;
  if (STILL) { el.textContent = to; return; }
  let n = 0; clearInterval(el._t);
  el._t = setInterval(() => {
    n++;
    el.textContent = [...to].map((c, i) => (c === " " || c === "/" || i < n - 3 ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join("");
    if (n > to.length + 3) { clearInterval(el._t); el.textContent = to; }
  }, 45);
}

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
  goTo(id === "#top" ? 0 : el.getBoundingClientRect().top + scrollY);
}));
$("#toTop").addEventListener("click", () => goTo(0));

// ───────── reveals ─────────
function startReveals() {
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add("in"); io.unobserve(e.target);
  }), { rootMargin: "0px 0px -8% 0px" });
  $$(".rv, .split").forEach((el) => {
    const sib = [...el.parentElement.children].filter((c) => c.classList.contains("rv") || c.classList.contains("split"));
    if (sib.length > 1) el.style.setProperty("--d", Math.min(sib.indexOf(el), 6) * 0.12 + "s");
    io.observe(el);
  });
}

// ───────── loader ─────────
(function loader() {
  const imgs = [...document.images].filter((i) => i.loading !== "lazy").slice(0, 5);
  let done = 0, shown = 0;
  const total = imgs.length + 1, tick = () => done++;
  imgs.forEach((i) => (i.complete ? tick() : (i.addEventListener("load", tick), i.addEventListener("error", tick))));
  tick();
  const t0 = performance.now(), num = $("#ldNum"), bar = $("#ldBar");
  let finished = false;
  const finish = () => {
    if (finished) return; finished = true;
    num.textContent = "100"; bar.style.width = "100%";
    setTimeout(() => {
      $("#loader").classList.add("out");
      document.documentElement.classList.remove("loading");
      GL && GL.burst(2.4);
      setTimeout(startReveals, 300);
    }, 250);
  };
  const run = (now) => {
    const real = done / total, cap = clamp((now - t0) / 1200, 0, 1);
    shown += (Math.min(real, cap) - shown) * 0.12;
    if (Math.min(real, cap) >= 1 && shown > 0.985) shown = 1;
    const pct = Math.round(shown * 100);
    num.textContent = String(pct).padStart(3, "0"); bar.style.width = pct + "%";
    if (shown < 1 && now - t0 < 6000) return requestAnimationFrame(run);
    finish();
  };
  setTimeout(finish, 7000); // never keep the page waiting, even in a background tab
  if (STILL) { finished = true; $("#loader").classList.add("out"); document.documentElement.classList.remove("loading"); startReveals(); }
  else requestAnimationFrame(run);
})();

// ───────── cursor + magnetic buttons ─────────
const mouse = { x: innerWidth / 2, y: innerHeight / 2 }, ring = { ...mouse };
const cur = $(".cursor"), dot = $(".c-dot"), ringEl = $(".c-ring");
if (FINE) {
  addEventListener("pointermove", (e) => {
    mouse.x = e.clientX; mouse.y = e.clientY; cur.classList.add("live");
    cur.classList.toggle("hover", !!e.target.closest("a, button, summary"));
  }, { passive: true });
  addEventListener("pointerdown", () => cur.classList.add("down"));
  addEventListener("pointerup", () => cur.classList.remove("down"));
  $$(".mag").forEach((b) => {
    b.addEventListener("pointermove", (e) => {
      const r = b.getBoundingClientRect();
      b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.2}px, ${(e.clientY - r.top - r.height / 2) * 0.3}px)`;
    });
    b.addEventListener("pointerleave", () => (b.style.transform = ""));
  });
}

// ───────── one loop drives everything that follows the scroll ─────────
const topBar = $(".bar.top");
const sections = $$("main > section");
const showSec = $("#show"), showWin = $("#showWin"), showPhone = $("#showPhone");
const chap = $("#chapters"), chs = $$(".ch"), chDots = $$(".ch-dots i"), chNum = $("#chNum");
const chShapes = chap.dataset.chapters.split(",").map(Number);
const tour = $("#tour"), track = $("#tourTrack"), tourBar = $("#tourBar"), tourNum = $("#tourNum"), slides = $$(".slide");
const hudSec = $("#hudSec"), hudBar = $("#hudBar b");
let lastY = scrollY, lastT = performance.now(), chIdx = 0;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  if (smooth && sAnim) {
    sCur += (sTarget - sCur) * (1 - Math.exp(-9 * dt));
    if (Math.abs(sTarget - sCur) < 0.4) { sCur = sTarget; sAnim = false; }
    scrollTo(0, sCur);
  }
  const y = scrollY, H = innerHeight, W = innerWidth, rtl = document.documentElement.dir === "rtl";

  // top bar hides while reading down, returns on the way up
  topBar.classList.toggle("hide", y > 500 && y > lastY + 2 ? true : y < lastY - 2 ? false : topBar.classList.contains("hide"));
  lastY = y;
  hudBar.style.transform = `scaleX(${clamp(y / Math.max(1, maxScroll()), 0, 1)})`;

  // which section owns the middle of the screen
  const mid = H * 0.5;
  let owner = sections[0];
  for (const s of sections) { const r = s.getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) { owner = s; break; } }
  scramble(hudSec, owner.dataset.hud || "01");

  // chapters: three statements while the stage stays pinned
  {
    const r = chap.getBoundingClientRect();
    const p = clamp(-r.top / (r.height - H), 0, 0.999);
    const i = Math.floor(p * chs.length);
    if (i !== chIdx) {
      chIdx = i;
      chs.forEach((c, k) => c.classList.toggle("on", k === i));
      chDots.forEach((d, k) => d.classList.toggle("on", k === i));
      scramble(chNum, String(i + 1).padStart(2, "0"));
    }
  }

  if (GL) {
    const mobile = W < 760;
    const halfW = (5.2 / 1.7) * (W / H), halfH = 5.2 / 1.7;
    const side = +(owner.dataset.side || 0);
    const shape = owner === chap ? chShapes[chIdx] : +(owner.dataset.shape || 0);
    let ox = side * (rtl ? -1 : 1) * halfW * 0.5, oy = +(owner.dataset.y || 0) * halfH;
    let sc = +(owner.dataset.scale || 1), al = +(owner.dataset.alpha || 1);
    if (mobile) {
      ox = 0; sc *= 0.72;
      if (owner.dataset.my) {
        oy = halfH * +owner.dataset.my;
        // once the section scrolls past the top, carry the shape up with its text
        if (owner !== chap) oy += Math.max(0, -owner.getBoundingClientRect().top) * (2 / H) * halfH;
      } else al *= 0.32;
    }
    GL.set(shape, ox, oy, sc, al);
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
    const k = Math.min(slides.length - 1, Math.round(p * (slides.length - 1)));
    scramble(tourNum, `${String(k + 1).padStart(2, "0")} / ${String(slides.length).padStart(2, "0")}`);
    slides.forEach((s, j) => (s.style.opacity = j === k ? 1 : 0.35));
  }

  if (FINE) {
    const k = 1 - Math.exp(-18 * dt);
    ring.x += (mouse.x - ring.x) * k; ring.y += (mouse.y - ring.y) * k;
    dot.style.transform = `translate(${mouse.x}px, ${mouse.y}px)`;
    ringEl.style.transform = `translate(${ring.x}px, ${ring.y}px)`;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
