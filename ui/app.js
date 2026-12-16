"use strict";
/* Muthakir — boot, window chrome, sidebar, main views, modals and actions.
   Other views live in subject.js, drawer.js, reader.js, focus.js, tools.js, backup.js. */

// ───────────────────────── boot ─────────────────────────
async function boot() {
  try {
    await refresh();
  } catch (e) {
    console.error(e);
    D = Mock.empty();
  }
  Mobile.boot();
  applyPrefs();
  wireChrome();
  await Sync.load();
  renderAll(true);
  // started by Windows at sign-in → stay in the tray (reminders still run)
  if (T && !MOBILE && !(await api("startup_hidden").catch(() => false))) T.window.getCurrentWindow().show().catch(() => {});
  setTimeout(() => {
    $("#splash").classList.add("hide");
    setTimeout(() => $("#splash").remove(), 600);
    if (!D.settings.onboarded) Onboard.open();
    else if (!D.settings.tourDone) setTimeout(() => Tour.start(), 700); // existing users get the tour once too
  }, anim() ? 1300 : 50);
  Updater.start();
  Sync.start();
  setInterval(tickCountdowns, 1000);
  setInterval(async () => { // the day rolls over → regenerate the plan
    if (SCHED[0] && SCHED[0].date !== todayStr()) { await refresh(); renderAll(false); }
  }, 60000);
}

async function refresh() {
  D = await api("get_state");
  SCHED = await api("get_schedule");
  SCHED_ST = (await api("schedule_status")) || { missed: 0 };
  INDEX = (await api("index_info")) || {};
}
let SCHED_ST = { missed: 0, missedDays: 0, missedMinutes: 0 };

function missedBanner() {
  if (!SCHED_ST.missed) return "";
  return `<div class="missed card"><div class="mi">⏰</div><div style="flex:1"><b>${t("missed_banner", { n: SCHED_ST.missed, d: SCHED_ST.missedDays })}</b>
    <div class="muted" style="font-size:13px">${t("missed_hint")}</div></div><button class="btn primary" data-act="redistribute">${ic("calendar")}${t("redistribute")}</button></div>`;
}

/** Absence state of a subject: level 0 safe … 4 over the limit. */
function absenceState(s) {
  const tr = s.tracking || {};
  const n = (tr.absences || []).filter((a) => !a.excused).length;
  const warn = tr.warnAt || 0, lim = tr.limit || 0;
  let level = 0, msg = warn || lim ? t("abs_safe") : t("abs_set_limits");
  if (warn && n < warn) { msg = t("abs_left", { n: warn - n }); if (warn - n <= 1) { level = 1; msg = t("abs_near", { n: warn - n }); } }
  if (warn && n >= warn) { level = 2; msg = t("abs_warned"); }
  if (lim && n >= lim - 1 && n < lim) { level = 3; msg = t("abs_near_fail", { n: lim - n }); }
  if (lim && n >= lim) { level = 4; msg = t("abs_failed"); }
  return { n, warn, lim, level, msg };
}

function applyPrefs() {
  const s = D.settings;
  const base = I18N[s.lang] || I18N.ar;
  L = isSchool() ? schoolDict(base, s.lang === "en" ? "en" : "ar") : base; // school levels get their own wording
  document.documentElement.lang = s.lang;
  document.documentElement.dir = s.lang === "en" ? "ltr" : "rtl";
  document.documentElement.dataset.theme = s.theme || "midnight";
  document.body.classList.toggle("no-anim", s.animations === false);
  $("#brandName").textContent = t("appName");
  $("#searchInput").placeholder = t("search_ph");
  $("#dropTitle").textContent = t("drop_here");
  $("#dropHint").textContent = t("drop_hint");
}

function renderAll(animate) {
  Mobile.paint();
  renderSidebar();
  renderMain(animate);
  if (st.lectureId) renderDrawer(false);
}

// ───────────────────────── chrome: window, search, drag-drop, shortcuts ─────────────────────────
/** Window buttons for bars that cover the title bar. */
function winBtns() {
  if (!T || MOBILE) return "";
  return `<div class="win-btns in-bar"><button data-win="min" title="—"><svg class="i"><use href="#i-min" /></svg></button><button data-win="max" title="□"><svg class="i"><use href="#i-max" /></svg></button><button data-win="close" class="close" title="×"><svg class="i"><use href="#i-x" /></svg></button></div>`;
}
function wireChrome() {
  if (T && !MOBILE) {
    const w = T.window.getCurrentWindow();
    $("#wMin").onclick = () => w.minimize();
    $("#wMax").onclick = () => w.toggleMaximize();
    $("#wClose").onclick = () => w.close();
    // the same three buttons inside the full-screen viewers (PDF, Word, slides, video)
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-win]");
      if (b) ({ min: () => w.minimize(), max: () => w.toggleMaximize(), close: () => w.close() })[b.dataset.win]();
    });
    T.webview.getCurrentWebview().onDragDropEvent((ev) => {
      const p = ev.payload;
      if (p.type === "enter" || p.type === "over") $("#dropOverlay").classList.add("show");
      else if (p.type === "leave") $("#dropOverlay").classList.remove("show");
      else if (p.type === "drop") { $("#dropOverlay").classList.remove("show"); dropFiles(p.paths || []); }
    });
  }
  if (T) {
    // background full-text indexing of PDFs / Word / PowerPoint
    T.event.listen("index-progress", (e) => {
      const [d, tot] = e.payload, pill = $("#indexPill");
      pill.textContent = t("indexing", { d, t: tot });
      pill.classList.add("show");
    });
    T.event.listen("indexed", async () => {
      $("#indexPill").classList.remove("show");
      INDEX = await api("index_info");
      if (st.lectureId) renderDrawer(false);
      else if (st.view === "subject") renderMain(false);
    });
  }

  // paste screenshots / board photos or links straight into the open lecture
  document.addEventListener("paste", async (e) => {
    if (!st.lectureId) return;
    const l = D.lectures.find((x) => x.id === st.lectureId);
    const target = { subjectId: l.subjectId, lectureId: l.id };
    const img = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (img) {
      e.preventDefault();
      const blob = img.getAsFile();
      const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg");
      await api("save_bytes", { target, name: `${t("pasted_image")} ${stamp()}.${ext}`, data: await b64(blob) });
      st.dtab = "photos";
      return after(t("image_pasted"));
    }
    const txt = e.clipboardData?.getData("text")?.trim();
    if (txt && /^https?:\/\/\S+$/.test(txt) && !e.target.closest("input, textarea")) {
      e.preventDefault();
      await api("add_link", { lectureId: l.id, url: txt, title: "" });
      st.dtab = "links";
      after(t("link_added"));
    }
  });

  const input = $("#searchInput"), box = $("#searchResults");
  let active = -1, hits = [];
  const run = debounce(async () => {
    const q = input.value.trim();
    if (!q) { box.classList.remove("show"); return; }
    hits = await api("search", { query: q });
    active = -1;
    box.innerHTML = hits.length
      ? hits.map((h, i) => {
          const s = subj(h.subjectId);
          const tag = h.kind === "page" ? t("page_n", { n: h.page }) : t("kind_" + h.kind) + (h.kind === "mark" ? " · " + h.page : "");
          const lec = h.lectureId ? D.lectures.find((l) => l.id === h.lectureId) : null;
          const where = [s ? s.icon + " " + esc(s.name) : "", lec && h.kind === "page" ? esc(lec.title) : ""].filter(Boolean).join(" › ");
          return `<div class="sr-item ${h.kind === "page" ? "in-doc" : ""}" data-i="${i}"><span class="tag">${tag}</span><div><div class="t">${h.kind === "page" ? ic("file") + " " : ""}${hl(h.title, q)}</div><div class="s">${where}${h.snippet ? `<div class="snip">${hl(h.snippet, q)}</div>` : ""}</div></div></div>`;
        }).join("")
      : `<div class="empty" style="padding:22px">${t("search_none")}</div>`;
    box.classList.add("show");
  }, 110);
  const go = (h) => {
    const q = input.value.trim();
    box.classList.remove("show"); input.value = ""; input.blur();
    if (h.kind === "link") return openLink(h.path);
    if (h.kind === "vnote") { const o = linkOwner(h.fileId); if (o) return VideoView.open(o.f, h.page); }
    if (h.kind === "cheat" || h.kind === "question") {
      st.view = "subject"; st.subjectId = h.subjectId; st.tab = h.kind === "cheat" ? "cheat" : "questions";
      renderAll(true);
      if (h.kind === "question") questionDetail(h.fileId);
      return;
    }
    const file = h.fileId ? allFiles().find((f) => f.id === h.fileId) : null;
    const dtab = { note: "notes", formula: "formulas", link: "links", lecture: "files" }[h.kind] || (file ? tabOfKind(file.kind) : "files");
    st.view = "subject"; st.subjectId = h.subjectId;
    st.tab = h.fileId && !h.lectureId ? "files" : "lectures";
    renderAll(true);
    if (h.lectureId) openDrawer(h.lectureId, dtab);
    if (file) setTimeout(() => openViewer(file.path, file.kind, file.name, h.page, q), 250);
  };
  input.addEventListener("input", run);
  input.addEventListener("keydown", (e) => {
    const items = $$(".sr-item", box);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(items.length, 1);
      items.forEach((el, i) => el.classList.toggle("active", i === active));
      items[active]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && hits.length) go(hits[Math.max(active, 0)]);
    else if (e.key === "Escape") { box.classList.remove("show"); input.blur(); }
  });
  box.addEventListener("click", (e) => { const it = e.target.closest(".sr-item"); if (it) go(hits[+it.dataset.i]); });
  document.addEventListener("click", (e) => { if (!e.target.closest("#searchBox")) box.classList.remove("show"); });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") { e.preventDefault(); input.focus(); input.select(); }
    if (e.key === "Escape" && !e.target.closest("#searchBox")) {
      if ($("#modalRoot").children.length) closeModal();
      else if (Reader.isOpen()) Reader.close();
      else if (st.lectureId) closeDrawer();
    }
  });

  // ripple on buttons
  document.addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".btn");
    if (!b || !anim()) return;
    const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height);
    const sp = document.createElement("span");
    sp.className = "ripple";
    sp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
    b.appendChild(sp);
    setTimeout(() => sp.remove(), 600);
  });

  // one delegated handler for every [data-act] element
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const fn = Actions[el.dataset.act];
    if (fn) { e.stopPropagation(); fn(el, e); }
  });
}

function hl(text, q) {
  // every word of the query, whatever way its Arabic letters are written
  const same = ["اأإآٱ", "هة", "يىئ", "وؤ"], tash = "[\\u064B-\\u065F\\u0670\\u0640]*";
  const word = (w) => [...w].map((c) => { const g = same.find((x) => x.includes(c)); return (g ? `[${g}]` : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) + tash; }).join("");
  const words = q.trim().split(/\s+/).flatMap((w) => (w.startsWith("ال") && w.length > 4 ? [w, w.slice(2)] : [w])).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!words.length) return esc(text);
  return String(text).split(new RegExp(`(${words.map(word).join("|")})`, "gi")).map((p, i) => (i % 2 ? `<mark>${esc(p)}</mark>` : esc(p))).join("");
}

async function dropFiles(paths) {
  if (!paths.length) return;
  let target = null;
  if (st.questionId) {
    const q = D.questions.find((x) => x.id === st.questionId);
    target = { subjectId: q.subjectId, lectureId: null, questionId: q.id, solution: !!st.qSolution };
  } else if (st.lectureId) target = { subjectId: D.lectures.find((l) => l.id === st.lectureId)?.subjectId, lectureId: st.lectureId };
  else if (st.view === "subject" && st.subjectId) target = { subjectId: st.subjectId, lectureId: null };
  if (!target) return toast(t("drop_need_subject"), true);
  try {
    const added = await api("import_paths", { target, paths });
    if (added.length) toast(t("imported", { n: added.length }));
    const tabs = new Set(added.map((f) => tabOfKind(f.kind)));
    if (st.lectureId && tabs.size === 1) st.dtab = [...tabs][0]; // show where the files went
    await refresh(); renderAll(false);
    if (st.questionId) questionDetail(st.questionId);
  } catch (e) { toast(String(e), true); }
}

// ───────────────────────── sidebar ─────────────────────────
// Five sections. A section with several pages shows them as tabs at the top of the page
// and reopens on the page you used last.   [id, icon, label key, pages]
const NAV = [
  ["dashboard", "home", "nav_dashboard", ["dashboard"]],
  ["subjects", "book", "nav_subjects", ["subjects", "subject"]],
  ["timetable", "table", "nav_g_schedule", ["timetable", "exams"]],
  ["schedule", "clock", "nav_g_study", ["schedule", "focus", "alerts"]],
  ["semesters", "award", "nav_semesters", ["semesters"]],
  ["skills", "sprout", "nav_skills", ["skills"]],
];
const HUB_ICON = { timetable: "table", exams: "target", schedule: "calendar", focus: "clock", alerts: "bell" };
const navGroup = (v) => NAV.find((n) => n[3].includes(v));
const groupLast = {};
/** Tabs for the pages of the current section (nothing for single-page sections). */
function hubTabs() {
  const g = navGroup(st.view);
  if (!g || g[3].length < 2 || g[0] === "subjects") return "";
  return `<div class="hub-tabs">${g[3].map((v) => `<button class="${v === st.view ? "on" : ""}" data-act="nav" data-v="${v}" data-tab="1">${ic(HUB_ICON[v])}<span>${t("nav_" + v)}</span></button>`).join("")}</div>`;
}
function renderSidebar() {
  const pct = progressOf(D.lectures).pct;
  const urgent = upcomingExams().filter((e) => e.d - new Date() < 7 * 864e5).length;
  const activeNav = navGroup(st.view)?.[0];
  if (activeNav) groupLast[activeNav] = st.view === "subject" ? "subjects" : st.view;
  $("#sidebar").innerHTML = `
    <div class="nav-pill" id="navPill" style="top:${renderSidebar.top || 0}px;height:${renderSidebar.h || 44}px"></div>
    ${NAV.map(([v, i, k]) => `<div class="nav-item ${activeNav === v ? "active" : ""}" data-act="nav" data-v="${v}">${ic(i)}<span>${t(k)}</span>${v === "timetable" && urgent ? `<span class="badge">${urgent}</span>` : ""}</div>`).join("")}
    ${activeSubjects().length ? `<div class="sidebar-sep"></div><div class="side-subjects">${activeSubjects().map((s) => { const a = absenceState(s); return `<div class="side-subj" data-act="openSubject" data-id="${s.id}" style="${st.view === "subject" && st.subjectId === s.id ? "color:var(--text);background:var(--surface)" : ""}"><span class="dot" style="background:${s.color}"></span><span>${s.icon}</span><span class="n">${esc(s.name)}</span>${a.level ? `<span class="abs-dot lv${a.level}" title="${esc(a.msg)}">!</span>` : ""}</div>`; }).join("")}</div>` : ""}
    <div class="side-foot">
      ${Updater.sideHTML()}
      <div class="sf-user" data-act="nav" data-v="settings">${avatarHTML(34)}<div style="flex:1;min-width:0"><div style="display:flex;justify-content:space-between"><b class="sf-n">${esc(D.settings.userName || t("hi"))}</b><span class="muted">${pct}%</span></div>
      <div class="muted sf-u">${esc(profileLine() || t("tagline"))}</div></div></div>
      <div class="bar"><i style="width:0" data-w="${pct}%"></i></div>
      <div class="sf-btns"><button class="sf-btn ${st.view === "tools" ? "on" : ""}" data-act="nav" data-v="tools">${ic("file")}<span>${t("sf_tools")}</span></button>
        <button class="sf-btn ${st.view === "settings" ? "on" : ""}" data-act="nav" data-v="settings">${ic("settings")}<span>${t("nav_settings")}</span></button></div>
    </div>`;
  requestAnimationFrame(() => {
    const a = $(".nav-item.active"), pill = $("#navPill");
    if (a && pill) {
      void pill.offsetWidth; // commit the old position so the move animates
      renderSidebar.top = a.offsetTop; renderSidebar.h = a.offsetHeight;
      pill.style.top = a.offsetTop + "px"; pill.style.height = a.offsetHeight + "px"; pill.style.opacity = 1;
    } else if (pill) pill.style.opacity = 0;
  });
  growBars();
}

// ───────────────────────── main views ─────────────────────────
function renderMain(animate) {
  const views = { dashboard: viewDashboard, subjects: viewSubjects, subject: viewSubject, timetable: viewTimetable, exams: viewExams, schedule: viewSchedule, focus: viewFocus, alerts: viewAlerts, semesters: viewSemesters, skills: viewSkills, tools: viewTools, settings: viewSettings };
  if (st.view === "subject" && !subj(st.subjectId)) st.view = "subjects";
  const main = $("#main");
  const keep = animate ? 0 : main.scrollTop;
  main.innerHTML = `<div class="view ${animate && anim() ? "enter" : ""}">${hubTabs()}${(views[st.view] || viewDashboard)()}</div>`;
  main.scrollTop = keep;
  $$(".stagger").forEach((g) => [...g.children].forEach((c, i) => c.style.setProperty("--i", i)));
  tickCountdowns(true);
  growBars();
  placeTabPill();
  if (animate) countUp();
  $$("[data-autosave]").forEach(bindAutosave);
  if (st.view === "focus" && typeof Focus !== "undefined") Focus.paint();
}

function growBars() {
  requestAnimationFrame(() => requestAnimationFrame(() => $$("[data-w]").forEach((b) => (b.style.width = b.dataset.w))));
}
function countUp() {
  $$("[data-count]").forEach((el) => {
    const to = +el.dataset.count;
    if (!anim() || !to) { el.textContent = to; return; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 900);
      el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
function placeTabPill() {
  $$(".tabs").forEach((tabs) => {
    const on = $(".tab.on", tabs), pill = $(".tab-pill", tabs);
    if (on && pill) { pill.style.left = on.offsetLeft + "px"; pill.style.width = on.offsetWidth + "px"; }
  });
}

// countdown digits
function cdHTML(at, small) {
  const u = [["d", "days"], ["h", "hours"], ["m", "minutes"], ["s", "seconds"]];
  return `<div class="cd ${small ? "small" : ""}" data-cd="${esc(at)}">${u.map(([k, l]) => `<div class="u"><span class="n" data-u="${k}">--</span><div class="k">${t(l)}</div></div>`).join("")}</div>`;
}
function tickCountdowns(force) {
  const now = Date.now();
  $$("[data-cd]").forEach((el) => {
    const d = parseAt(el.dataset.cd);
    if (!d) return;
    let ms = Math.max(0, d - now);
    const v = { d: Math.floor(ms / 864e5), h: Math.floor(ms / 36e5) % 24, m: Math.floor(ms / 6e4) % 60, s: Math.floor(ms / 1e3) % 60 };
    for (const n of $$(".n", el)) {
      const val = pad(v[n.dataset.u]);
      if (n.textContent !== val) {
        n.textContent = val;
        if (!force && anim()) { n.classList.remove("tick"); void n.offsetWidth; n.classList.add("tick"); }
      }
    }
  });
}

// ── dashboard
function viewDashboard() {
  const s = D.settings, now = new Date();
  const greet = now.getHours() < 12 ? t("morning") : t("evening");
  const ups = upcomingExams();
  const files = D.subjects.reduce((a, x) => a + x.files.length, 0) + D.lectures.reduce((a, l) => a + l.files.length, 0);
  const done = D.lectures.filter((l) => l.status === "mastered").length;
  const today = SCHED.find((d) => d.date === todayStr());
  const next = ups[0];
  const recent = [...D.lectures].sort((a, b) => b.created - a.created).slice(0, 5);
  const stats = [["book", activeSubjects().length, t("stat_subjects")], ["check", done, `${t("stat_mastered")} / ${D.lectures.length}`], ["file", files, t("stat_files")], ["target", ups.length, t("stat_exams")]];
  return `
  <div class="hero">
    <div class="blob" style="width:220px;height:220px;top:-90px;inset-inline-end:-40px"></div>
    <div class="blob" style="width:120px;height:120px;bottom:-50px;inset-inline-end:200px;animation-delay:-3s"></div>
    <h2>${greet}${s.userName ? "، " + esc(s.userName) : ""} 👋</h2>
    <p>${fmtDate(now)}${s.university ? " · " + esc(s.university) : ""}</p>
  </div>
  ${missedBanner()}
  ${activeSubjects().map((x) => [x, absenceState(x)]).filter(([, a]) => a.level > 0).map(([x, a]) => `<div class="abs-alert lv${a.level}" data-act="openTracking" data-id="${x.id}"><span>${a.level >= 3 ? "🚨" : "⚠️"}</span><b>${x.icon} ${esc(x.name)}</b><span>${a.msg}</span><span class="muted">${t("absences")}: ${a.n}${a.lim ? " / " + a.lim : ""}</span></div>`).join("")}
  <div class="grid stats stagger">
    ${stats.map(([i, v, l]) => `<div class="card stat"><div class="ic">${ic(i)}</div><div><div class="v" data-count="${v}">${v}</div><div class="l">${l}</div></div></div>`).join("")}
  </div>
  <div class="grid two" style="margin-top:16px">
    <div class="stagger">
      ${next ? countdownCard(next) : `<div class="card empty"><div class="art">⏳</div><p>${t("no_exams")}</p><button class="btn primary" data-act="addExam">${ic("plus")}${t("add_exam")}</button></div>`}
      ${ups.length > 1 ? `<div class="section-title">${ic("clock")}${t("upcoming")}<span class="count">${ups.length - 1}</span></div>${ups.slice(1, 5).map((e) => examRow(e, true)).join("")}` : ""}
    </div>
    <div class="stagger">
      ${todayClassesCard()}
      <div class="card">
        <div class="section-title" style="margin-top:0">${ic("flame")}${t("today_plan")}${today ? `<span class="count">${fmtMin(today.total)}</span>` : ""}</div>
        ${today && today.sessions.length ? today.sessions.map(sessionHTML).join("") : `<div class="muted" style="padding:10px 0">${t("nothing_today")}</div>`}
      </div>
      ${continueCard() ? continueCard() : recent.length ? `<div class="card" style="margin-top:16px"><div class="section-title" style="margin-top:0">${ic("book")}${t("recent_lectures")}</div>${recent.map((l) => { const sb = subj(l.subjectId); return `<div class="side-subj" style="padding:8px 4px" data-act="openLectureFromAnywhere" data-id="${l.id}"><span class="dot" style="background:${sb?.color}"></span><span class="n" style="flex:1">${esc(l.title)}</span><span class="muted" style="font-size:12px">${esc(sb?.name || "")}</span></div>`; }).join("")}</div>` : ""}
    </div>
  </div>`;
}

function countdownCard(e) {
  const s = subj(e.subjectId);
  const urgent = e.d - new Date() < 3 * 864e5;
  return `<div class="card countdown-card ${urgent ? "urgent" : ""}" style="border-top:4px solid ${s?.color}">
    <div class="label">${t("next_exam")}</div>
    <div class="title"><span>${s?.icon || ""}</span>${esc(s?.name || "")} — ${esc(e.title)}</div>
    ${cdHTML(e.at)}
    <div class="muted" style="margin-top:12px;font-size:13px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
      <span>${ic("calendar")} ${fmtDT(e.d)}</span>${e.location ? `<span>${ic("pin")} ${esc(e.location)}</span>` : ""}<span>${stars(e.difficulty, true)}</span>
      <span style="flex:1"></span><button class="btn sm primary" data-act="openCheat" data-id="${e.subjectId}">${ic("sigma")}${t("open_cheat")}</button>
    </div></div>`;
}

const stars = (n, ro) => `<span class="stars ${ro ? "ro" : ""}">${[1, 2, 3, 4, 5].map((i) => `<span class="st ${i <= n ? "on" : ""}" data-v="${i}">★</span>`).join("")}</span>`;

function examRow(e, compact) {
  const s = subj(e.subjectId);
  const d = e.d || parseAt(e.at);
  const days = Math.max(0, Math.ceil((d - new Date()) / 864e5));
  const past = d < new Date();
  const pct = past ? 1 : Math.max(0.04, 1 - days / 30);
  const C = 2 * Math.PI * 23;
  const col = past ? "var(--muted)" : days <= 3 ? "var(--danger)" : days <= 7 ? "var(--warning)" : s?.color || "var(--accent)";
  return `<div class="exam-row ${past ? "past" : ""}">
    <div class="ring"><svg width="54" height="54"><circle cx="27" cy="27" r="23" stroke="var(--surface2)" stroke-width="5" fill="none"/><circle cx="27" cy="27" r="23" stroke="${col}" stroke-width="5" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" style="transition:stroke-dashoffset 1s"/></svg><b style="color:${col}">${past ? "✓" : days}</b></div>
    <div class="meta"><div class="t">${s?.icon || ""} ${esc(e.title)}</div>
      <div class="s"><span><span class="dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${s?.color}"></span> ${esc(s?.name || "")}</span><span>${fmtDT(d)}</span>${e.location ? `<span>${ic("pin")} ${esc(e.location)}</span>` : ""}${stars(e.difficulty, true)}</div></div>
    ${past ? "" : cdHTML(e.at, true)}
    ${compact ? "" : `<button class="btn icon sm ghost" data-act="editExam" data-id="${e.id}" title="${t("edit")}">${ic("edit")}</button><button class="btn icon sm ghost danger" data-act="deleteExam" data-id="${e.id}" title="${t("delete")}">${ic("trash")}</button>`}
  </div>`;
}

// ── subjects
function viewSubjects() {
  const act = activeSubjects(), arch = D.subjects.filter(isArchived);
  const shown = st.showArchived ? D.subjects : act;
  return `<div class="page-head"><div><h1>${t("nav_subjects")}</h1><p>${act.length} ${t("stat_subjects")}</p></div><div class="spacer"></div>
    ${arch.length ? `<div class="chip ${st.showArchived ? "on" : ""}" data-act="toggleArchivedSubjects">🗄️ ${t("show_archived", { n: arch.length })}</div>` : ""}
    ${isSchool() ? `<button class="btn" data-act="suggestSubjects">${ic("sparkle")}${t("suggest_subjects")}</button>` : ""}
    <button class="btn primary" data-act="addSubject">${ic("plus")}${t("add_subject")}</button></div>
  ${shown.length ? `<div class="grid subjects stagger">${shown.map(subjectCard).join("")}<div class="card hover add-card" data-act="addSubject"><div style="text-align:center"><div class="plus" style="margin:0 auto 8px">${ic("plus")}</div>${t("add_subject")}</div></div></div>`
  : `<div class="empty"><div class="art">📚</div><h3>${t("no_subjects")}</h3><p>${t("no_subjects_hint")}</p><div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">${isSchool() ? `<button class="btn primary" data-act="suggestSubjects">${ic("sparkle")}${t("suggest_subjects")}</button>` : ""}<button class="btn ${isSchool() ? "" : "primary"}" data-act="addSubject">${ic("plus")}${t("add_subject")}</button></div></div>`}`;
}

function subjectCard(s) {
  const lec = lecturesOf(s.id), pr = progressOf(lec);
  const files = s.files.length + lec.reduce((a, l) => a + l.files.length, 0);
  const ex = upcomingExams().find((e) => e.subjectId === s.id);
  const days = ex ? Math.ceil((ex.d - new Date()) / 864e5) : null;
  return `<div class="card hover subj-card ${isArchived(s) ? "archived" : ""}" data-act="openSubject" data-id="${s.id}">
    <div class="top" style="background:${grad(s.color)}">${ex ? `<span class="exam-chip">🎯 ${days} ${t("days")}</span>` : ""}<div class="emo">${s.icon}</div></div>
    <div class="body"><div class="name">${esc(s.name)}</div><div class="code">${esc(s.code) || "&nbsp;"}</div>
      <div class="info"><span>${ic("book")} ${lec.length} ${t("lectures_count")}</span><span>${ic("file")} ${files} ${t("files_count")}</span></div>
      <div style="display:flex;align-items:center;gap:10px">${stackedBar(pr)}<b style="font-size:12px">${pr.pct}%</b></div>
    </div></div>`;
}

// ── exams
function viewExams() {
  const all = D.exams.map((e) => ({ ...e, d: parseAt(e.at) })).filter((e) => e.d);
  const ups = all.filter((e) => e.d > new Date()).sort((a, b) => a.d - b.d);
  const past = all.filter((e) => e.d <= new Date()).sort((a, b) => b.d - a.d);
  return `<div class="page-head"><div><h1>${t("nav_exams")}</h1><p>${ups.length} ${t("stat_exams")}</p></div><div class="spacer"></div><button class="btn primary" data-act="addExam">${ic("plus")}${t("add_exam")}</button></div>
    ${ups[0] ? `<div class="stagger" style="margin-bottom:8px">${countdownCard(ups[0])}</div>` : ""}
    <div class="section-title">${ic("clock")}${t("upcoming_exams")}<span class="count">${ups.length}</span></div>
    <div class="stagger">${ups.map((e) => examRow(e)).join("") || `<div class="empty"><div class="art">🎯</div><p>${t("no_exams")}</p></div>`}</div>
    ${past.length ? `<div class="section-title">${ic("check")}${t("past_exams")}<span class="count">${past.length}</span></div><div>${past.map((e) => examRow(e)).join("")}</div>` : ""}`;
}

// ── schedule
function sessionHTML(se) {
  const s = subj(se.subjectId), ex = D.exams.find((e) => e.id === se.examId);
  if (se.kind === "exam") {
    return `<div class="sess exam" style="--c:var(--danger)"><span style="font-size:20px">🎯</span><div class="grow"><div class="t"><span>${s?.icon || ""} ${esc(s?.name || "")} — ${esc(ex?.title || "")}</span><span class="pill exam">${t("exam_day")}</span></div><div class="s">${ex ? fmtDT(parseAt(ex.at)) : ""}${ex?.location ? " · " + esc(ex.location) : ""}</div></div></div>`;
  }
  const names = (ids) => ids.map((id) => D.lectures.find((l) => l.id === id)).filter(Boolean).map((l) => `<span class="lchip" data-act="openLectureFromAnywhere" data-id="${l.id}" style="--sc:${stColor(l.status)}">${l.number}. ${esc(l.title)}</span>`).join("");
  const news = names(se.lectureIds || []), revs = names(se.revisionIds || []);
  const what = se.kind === "final" ? t("final_review")
    : news || revs ? `${news ? `<div class="lrow"><span class="tag new">${t("new_material")}</span>${news}</div>` : ""}${revs ? `<div class="lrow"><span class="tag rev">${t("revision")}</span>${revs}</div>` : ""}`
    : t("general_review");
  return `<div class="sess ${se.done ? "done" : ""}" style="--c:${s?.color || "var(--accent)"}">
    <div class="check ${se.done ? "on" : ""}" data-act="toggleSession" data-key="${esc(se.key)}">${ic("check")}</div>
    <div class="grow"><div class="t"><span>${s?.icon || ""} ${esc(s?.name || "")}</span>${se.kind === "final" ? `<span class="pill final">${t("final_review")}</span>` : ""}</div><div class="s">${what}</div></div>
    <div class="mins">${fmtMin(se.minutes)}</div>
    ${se.done ? "" : `<button class="btn icon sm ghost play" data-act="focusFor" data-subject="${se.subjectId}" data-lecture="${(se.lectureIds || [])[0] || (se.revisionIds || [])[0] || ""}" title="${t("start_focus")}">${ic("play")}</button>`}</div>`;
}

function viewSchedule() {
  const s = D.settings;
  if (!SCHED.length) {
    return `<div class="page-head"><div><h1>${t("nav_schedule")}</h1><p>${t("schedule_sub")}</p></div></div>
      <div class="empty"><div class="art">🗓️</div><h3>${t("schedule_empty")}</h3><button class="btn primary" data-act="addExam">${ic("plus")}${t("add_exam")}</button></div>`;
  }
  const all = SCHED.flatMap((d) => d.sessions.filter((x) => x.kind !== "exam"));
  const doneN = all.filter((x) => x.done).length;
  const max = Math.max(...SCHED.map((d) => d.total), 1);
  const today = todayStr(), tomorrow = ymd(new Date(Date.now() + 864e5));
  return `<div class="page-head"><div><h1>${t("nav_schedule")}</h1><p>${t("schedule_sub")}</p></div><div class="spacer"></div>
      <button class="btn" data-act="redistribute" title="${t("missed_hint")}">${ic("calendar")}${t("redistribute")}</button></div>
    ${missedBanner()}
    <div class="sched-top stagger">
      <div class="card"><div class="label muted" style="font-size:12px">${t("daily_budget")}</div><div style="font-size:26px;font-weight:800">${fmtMin(s.dailyMinutes)}</div>
        <input type="range" min="30" max="720" step="30" value="${s.dailyMinutes}" id="budgetRange" style="margin-top:8px"></div>
      <div class="card"><div class="label muted" style="font-size:12px">${t("progress")}</div><div style="font-size:26px;font-weight:800">${doneN} / ${all.length} <span class="muted" style="font-size:13px">${t("sessions")}</span></div>
        <div class="progress" style="margin-top:12px"><i data-w="${all.length ? doneN / all.length * 100 : 0}%"></i></div></div>
      <div class="card"><div class="heat">${SCHED.map((d, i) => `<i style="--i:${i};height:${d.sessions.some((x) => x.kind === "exam") ? 100 : Math.max(4, d.total / max * 100)}%" class="${d.sessions.some((x) => x.kind === "exam") ? "exam" : ""}" title="${d.date} · ${fmtMin(d.total)}"></i>`).join("")}</div></div>
    </div>
    <div class="stagger">${SCHED.map((d) => {
      const dt = parseAt(d.date);
      const label = d.date === today ? t("today") : d.date === tomorrow ? t("tomorrow") : L.wd[d.weekday];
      return `<div class="day ${d.date === today ? "today" : ""}"><div class="d"><div class="wd">${label}</div><div class="dn">${dt.getDate()}</div><div class="mo">${fmt(dt, { month: "short" })}</div></div>
        <div class="ss">${d.sessions.map(sessionHTML).join("")}${d.rest && !d.sessions.length ? `<div class="rest-day">☕ ${t("rest_day")}</div>` : ""}${!d.rest && !d.sessions.length ? `<div class="rest-day">—</div>` : ""}</div></div>`;
    }).join("")}</div>`;
}

// ── settings
function themeCard(id, name, on) {
  return `<div class="theme-card ${on ? "on" : ""}" data-act="setTheme" data-id="${id}" data-theme="${id}">
    <div class="pv" style="background:var(--bg)"><div class="sb" style="background:var(--bg2);border-inline-end:1px solid var(--border)"></div>
    <div class="mn"><i style="background:linear-gradient(90deg,var(--accent),var(--accent2));width:70%"></i><i style="background:var(--surface2)"></i><i style="background:var(--surface2);width:55%"></i></div></div>
    <div class="nm" style="background:var(--surface);color:var(--text)"><span>${name}</span>${on ? `<span style="color:var(--accent)">✓</span>` : ""}</div></div>`;
}

const SET_TABS = [["account", "user"], ["look", "palette"], ["study", "clock"], ["files", "db"], ["sync", "link"], ["system", "zap"]];
function viewSettings() {
  const s = D.settings, tab = st.setTab || "account";
  const body = {
    account: () => `<div class="card set-wide"><h3>${ic("user")}${t("settings_profile")}</h3>
        <div class="prof-top"><button class="prof-av" data-act="editAvatar" title="${t("acc_change_avatar")}">${avatarHTML(58)}<span>${ic("edit")}</span></button>
          <div class="field" style="flex:1;margin:0"><label>${t("your_name")}</label><input class="input" id="setName" value="${esc(s.userName)}"></div></div>
        <div id="setProfile"></div>
        <p class="muted" style="font-size:12px;margin:10px 0 0">🔒 ${t("acc_local")}</p></div>`,
    look: () => `<div class="card"><h3>${ic("globe")}${t("settings_lang")}</h3>
        <div class="lang-cards"><div class="lang-card ${s.lang === "ar" ? "on" : ""}" data-act="setLang" data-v="ar"><b>العربية</b><span class="muted">Arabic</span></div><div class="lang-card ${s.lang === "en" ? "on" : ""}" data-act="setLang" data-v="en"><b>English</b><span class="muted">الإنجليزية</span></div></div></div>
      <div class="card"><h3>${ic("zap")}${t("settings_motion")}</h3>
        <div class="set-row"><span>${t("animations")}</span><div class="switch ${s.animations ? "on" : ""}" data-act="toggleAnim"></div></div>
        <div class="set-row"><span>${t("click_sounds")}</span><div class="switch ${s.sounds !== false ? "on" : ""}" data-act="toggleSounds"></div></div></div>
      <div class="card" style="grid-column:1/-1"><h3>${ic("palette")}${t("settings_theme")}</h3><div class="themes">${THEMES.map(([id, n]) => themeCard(id, n, s.theme === id)).join("")}</div></div>`,
    study: () => `<div class="card"><h3>${ic("clock")}${t("settings_study")}</h3>
        <div class="field"><label>${t("daily_hours")}: <b id="hrsLbl">${fmtMin(s.dailyMinutes)}</b></label><input type="range" min="30" max="720" step="30" value="${s.dailyMinutes}" id="setHours"></div>
        <div class="field" style="margin:0"><label>${t("rest_days")}</label><div class="chips">${L.wd.map((w, i) => `<div class="chip ${s.restDays.includes(i) ? "on" : ""}" data-act="toggleRest" data-i="${i}">${w}</div>`).join("")}</div></div></div>
      <div class="card pc-only"><h3>${ic("file")}${t("office_title")}</h3>
        <div class="set-row"><span>${t("office_convert_lbl")}<small class="muted rm-sub">${t("office_convert_hint")}</small></span><div class="switch ${s.officeConvert !== false ? "on" : ""}" data-act="toggleOffice"></div></div></div>
      <div class="card"><h3>${ic("bell")}${t("nav_alerts")}</h3><p class="muted" style="margin-top:0">${t("alerts_sub")}</p>
        <button class="btn" data-act="nav" data-v="alerts" data-tab="1">${ic("bell")}${t("nav_alerts")}</button></div>`,
    files: () => `<div class="card pc-only"><h3>${ic("download")}${t("settings_watch")}</h3>
        <div class="set-row"><span>${t("watch_on")}</span><div class="switch ${s.watchEnabled !== false ? "on" : ""}" data-act="toggleWatch"></div></div>
        <div class="field" style="margin-top:8px"><label>${t("watch_folder")}</label><div class="path" id="watchPath">…</div></div>
        <div style="display:flex;gap:8px"><button class="btn sm" data-act="pickWatchFolder">${ic("folder")}${t("change")}</button><button class="btn sm ghost" data-act="resetWatchFolder">${t("default_downloads")}</button></div></div>
      <div class="card pc-only"><h3>${ic("db")}${t("settings_data")}</h3>
        <div class="field"><label>${t("data_folder")}</label><div class="path" id="dataPath">…</div></div>
        <button class="btn sm" data-act="openDataDir">${ic("folder")}${t("open")}</button></div>
      ${backupCard()}`,
    sync: () => Sync.cardHTML(),
    system: () => `${Updater.cardHTML()}${systemCard()}
      <div class="card"><h3>${ic("sparkle")}${t("tour_replay")}</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="startTour">${ic("sparkle")}${t("tour_replay")}</button><button class="btn sm ghost" data-act="rerunSetup">${t("rerun_setup")}</button></div></div>`,
  };
  return `<div class="page-head"><div><h1>${t("nav_settings")}</h1></div></div>
  <div class="hub-tabs">${SET_TABS.map(([k, i]) => `<button class="${k === tab ? "on" : ""}" data-act="setTab" data-k="${k}">${ic(i)}<span>${t("set_tab_" + k)}</span></button>`).join("")}</div>
  <div class="settings stagger">${(body[tab] || body.account)()}</div>`;
}

// the account fields are level-aware and live: every change saves and re-words the app
const saveAccount = debounce((v) => saveSettings({ level: v.level, university: v.university || "", college: v.college || "", department: v.department || "", stage: v.stage || 0, section: v.section || "", branch: v.branch || "" }).then(renderSidebar), 400);
new MutationObserver(() => {
  const box = $("#setProfile");
  if (!box || box.dataset.ready) return;
  box.dataset.ready = 1;
  const s = D.settings;
  const v = { level: s.level || "university", university: s.university, college: s.college, department: s.department, stage: s.stage, section: s.section, branch: s.branch };
  bindProfile(box, v, async (val, what) => {
    if (what !== "level") return saveAccount(val);
    await saveSettings({ level: val.level, stage: val.stage || 0, branch: val.branch || "" }); // wording changes right away
    applyPrefs(); renderAll(false); // every label on screen follows the new level
    toast(t("level_changed"));
  });
}).observe(document.getElementById("main"), { childList: true });

// settings inputs are bound after render
document.addEventListener("input", (e) => {
  const id = e.target.id;
  if (id === "setHours" || id === "budgetRange") {
    const v = +e.target.value;
    if ($("#hrsLbl")) $("#hrsLbl").textContent = fmtMin(v);
    saveBudget(v);
  } else if (id === "setName") {
    saveProfile();
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "qLecSel") { st.qLecture = e.target.value; renderMain(false); }
  // absence limits changed: refresh the ring / warning once the field is left
  if (e.target.dataset.trk === "warnAt" || e.target.dataset.trk === "limit") setTimeout(() => { renderMain(false); renderSidebar(); }, 50);
});
const saveBudget = debounce(async (v) => { await saveSettings({ dailyMinutes: v }); SCHED = await api("get_schedule"); if (st.view === "schedule") renderMain(false); renderSidebar(); }, 350);
const saveProfile = debounce(() => saveSettings({ userName: $("#setName").value.trim() }).then(renderSidebar), 500);

/** Avatar picker (emoji or the name's initial, plus a colour). */
function avatarForm() {
  const s = D.settings;
  let av = s.avatar || "", col = s.avatarColor || COLORS[0];
  const m = openModal(`<h2>${t("acc_change_avatar")}</h2><div style="text-align:center;margin:6px 0 14px" id="afPrev">${avatarHTML(88)}</div>
    <div class="av-opts"><button class="av-opt ${av ? "" : "on"}" data-av="">${esc((s.userName || "A").charAt(0))}</button>${AVATARS.map((a) => `<button class="av-opt ${av === a ? "on" : ""}" data-av="${a}">${a}</button>`).join("")}</div>
    <div style="text-align:center;margin-bottom:12px">${PHOTO_BTN()}</div>
    <div class="swatches av-cols">${COLORS.map((c) => `<div class="swatch ${c === col ? "on" : ""}" data-c="${c}" style="background:${c}"></div>`).join("")}</div>
    <div class="actions"><button class="btn" id="afNo">${t("cancel")}</button><button class="btn primary" id="afOk">${ic("check")}${t("save")}</button></div>`);
  const paint = () => ($("#afPrev", m).innerHTML = avatarHTML(88, { ...s, avatar: av, avatarColor: col }));
  $$(".av-opt", m).forEach((b) => (b.onclick = () => { $$(".av-opt", m).forEach((x) => x.classList.toggle("on", x === b)); av = b.dataset.av; paint(); }));
  $$(".swatch", m).forEach((b) => (b.onclick = () => { $$(".swatch", m).forEach((x) => x.classList.toggle("on", x === b)); col = b.dataset.c; paint(); }));
  $(".av-photo", m).onclick = async () => { const p = await pickPhoto(); if (p) { av = p; $$(".av-opt", m).forEach((x) => x.classList.remove("on")); paint(); } };
  $("#afNo", m).onclick = closeModal;
  $("#afOk", m).onclick = async () => { await saveSettings({ avatar: av, avatarColor: col }); closeModal(); renderMain(false); renderSidebar(); };
}

async function saveSettings(patch) {
  D.settings = { ...D.settings, ...patch };
  await api("save_settings", { settings: D.settings });
}

// ───────────────────────── modals ─────────────────────────
// Modals stack: a confirm or image viewer opened from a question window sits on top of it.
function openModal(html, cls = "", tag = "") {
  const root = $("#modalRoot");
  const back = document.createElement("div");
  back.className = "modal-back";
  if (tag) back.dataset.tag = tag;
  back.innerHTML = `<div class="modal ${cls}">${html}</div>`;
  root.appendChild(back);
  back.addEventListener("mousedown", (e) => { if (e.target === back) closeModal(); });
  if (!tag) setTimeout(() => $(".modal input:not([type=color]), .modal select", back)?.focus(), 60);
  return $(".modal", back);
}
function closeModal() {
  const root = $("#modalRoot");
  const back = [...root.children].filter((b) => !b.classList.contains("closing")).pop();
  if (!back) return;
  if (back.dataset.tag === "question") { st.questionId = null; st.qSolution = false; }
  if (back.dataset.tag === "wifi") api("wifi_stop"); // the phone link only lives while this window is open
  $(".modal", back).classList.add("closing");
  back.classList.add("closing");
  setTimeout(() => back.remove(), anim() ? 200 : 0);
}
/** Opens what a reminder points at: "lecture:<id>", "subject:<id>" or "focus". */
function goTarget(target) {
  const [kind, id] = String(target).split(/:(.*)/s);
  closeModal();
  if (typeof Reader !== "undefined" && Reader.isOpen()) Reader.close();
  if (kind === "focus") { st.view = "focus"; return renderAll(true); }
  const l = kind === "lecture" ? D.lectures.find((x) => x.id === id) : null;
  const sid = l ? l.subjectId : id;
  if (!subj(sid)) return;
  st.view = "subject"; st.subjectId = sid; st.tab = "lectures";
  renderAll(true);
  if (l) openDrawer(l.id, "files");
}

function confirmBox(msg, detail, yes) {
  return new Promise((res) => {
    const m = openModal(`<h2>${esc(msg)}</h2>${detail ? `<p class="muted">${esc(detail)}</p>` : ""}<div class="actions"><button class="btn" id="cNo">${t("cancel")}</button><button class="btn primary" id="cYes" style="background:var(--danger);box-shadow:none">${yes ? esc(yes) : ic("trash") + t("delete")}</button></div>`);
    $("#cNo", m).onclick = () => { closeModal(); res(false); };
    $("#cYes", m).onclick = () => { closeModal(); res(true); };
  });
}

function subjectForm(s) {
  const v = s || { name: "", code: "", color: COLORS[D.subjects.length % COLORS.length], icon: EMOJIS[D.subjects.length % EMOJIS.length] };
  const m = openModal(`<h2>${t(s ? "edit_subject" : "add_subject")}</h2>
    <div class="field"><label>${t("subject_name")}</label><input class="input" id="fName" value="${esc(v.name)}"></div>
    <div class="field"><label>${t("subject_code")}</label><input class="input" id="fCode" value="${esc(v.code)}"></div>
    <div class="field"><label>${t("color")}</label><div class="swatches">${COLORS.map((c) => `<div class="swatch ${c === v.color ? "on" : ""}" data-c="${c}" style="background:${c}"></div>`).join("")}</div></div>
    <div class="field"><label>${t("icon")}</label><div class="emojis">${EMOJIS.map((e) => `<div class="emoji ${e === v.icon ? "on" : ""}">${e}</div>`).join("")}</div></div>
    <div class="actions"><button class="btn" id="fCancel">${t("cancel")}</button><button class="btn primary" id="fSave">${ic("check")}${t(s ? "save" : "add")}</button></div>`);
  let color = v.color, icon = v.icon;
  $$(".swatch", m).forEach((el) => (el.onclick = () => { $$(".swatch", m).forEach((x) => x.classList.remove("on")); el.classList.add("on"); color = el.dataset.c; }));
  $$(".emoji", m).forEach((el) => (el.onclick = () => { $$(".emoji", m).forEach((x) => x.classList.remove("on")); el.classList.add("on"); icon = el.textContent; }));
  $("#fCancel", m).onclick = closeModal;
  const submit = async () => {
    const name = $("#fName", m).value.trim();
    if (!name) return $("#fName", m).focus();
    const saved = await api("upsert_subject", { subject: { ...(s || {}), id: s?.id || "", name, code: $("#fCode", m).value.trim(), color, icon, files: [] } });
    closeModal();
    await refresh();
    if (!s) { st.view = "subject"; st.subjectId = saved.id; st.tab = "lectures"; }
    renderAll(!s);
  };
  $("#fSave", m).onclick = submit;
  m.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
}

function lectureForm(subjectId, l) {
  const next = Math.max(0, ...lecturesOf(subjectId).map((x) => x.number)) + 1;
  const m = openModal(`<h2>${t(l ? "edit_lecture" : "add_lecture")}</h2>
    <div class="row"><div class="field" style="flex:0 0 90px"><label>${t("lecture_no")}</label><input class="input" type="number" min="1" id="fNum" value="${l?.number || next}"></div>
    <div class="field"><label>${t("lecture_title")}</label><input class="input" id="fTitle" value="${esc(l?.title || "")}"></div></div>
    <div class="field"><label>${t("lecture_date")}</label><input class="input" type="date" id="fDate" value="${esc(l?.date || todayStr())}"></div>
    <div class="actions"><button class="btn" id="fCancel">${t("cancel")}</button><button class="btn primary" id="fSave">${ic("check")}${t(l ? "save" : "add")}</button></div>`);
  setTimeout(() => $("#fTitle", m).focus(), 80);
  $("#fCancel", m).onclick = closeModal;
  const submit = async () => {
    const title = $("#fTitle", m).value.trim();
    if (!title) return $("#fTitle", m).focus();
    const base = l || { id: "", subjectId, notes: "", formulas: "", done: false, status: "new", files: [], links: [] };
    const saved = await api("upsert_lecture", { lecture: { ...base, title, number: +$("#fNum", m).value || next, date: $("#fDate", m).value } });
    closeModal();
    await refresh();
    renderAll(false);
    if (!l) openDrawer(saved.id, "files");
  };
  $("#fSave", m).onclick = submit;
  m.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
}

function examForm(e, presetSubject) {
  if (!D.subjects.length) return toast(t("need_subject_first"), true);
  const d = e ? parseAt(e.at) : new Date(Date.now() + 14 * 864e5);
  let diff = e?.difficulty || 3;
  const m = openModal(`<h2>${t(e ? "edit_exam" : "add_exam")}</h2>
    <div class="field"><label>${t("exam_subject")}</label><select class="input" id="fSubj">${D.subjects.map((s) => `<option value="${s.id}" ${(e?.subjectId || presetSubject || st.subjectId) === s.id ? "selected" : ""}>${s.icon} ${esc(s.name)}</option>`).join("")}</select></div>
    <div class="field"><label>${t("exam_title")}</label><input class="input" id="fTitle" value="${esc(e?.title || t("exam_default"))}"></div>
    <div class="row"><div class="field"><label>${t("exam_date")}</label><input class="input" type="date" id="fDate" value="${ymd(d)}"></div>
    <div class="field"><label>${t("exam_time")}</label><input class="input" type="time" id="fTime" value="${e ? pad(d.getHours()) + ":" + pad(d.getMinutes()) : "09:00"}"></div></div>
    <div class="field"><label>${t("exam_lectures")} <span class="muted" id="fLecCount"></span></label><div class="chips" id="fLecs"></div></div>
    <div class="field"><label>${t("difficulty")}</label><div id="fDiff">${stars(diff)}</div></div>
    <div class="field"><label>${t("location")}</label><input class="input" id="fLoc" value="${esc(e?.location || "")}"></div>
    <div class="actions"><button class="btn" id="fCancel">${t("cancel")}</button><button class="btn primary" id="fSave">${ic("check")}${t(e ? "save" : "add")}</button></div>`);
  // which lectures the exam covers (none selected = all of them)
  let sel = new Set(e?.lectureIds || []);
  const drawLecs = () => {
    const lecs = lecturesOf($("#fSubj", m).value);
    $("#fLecs", m).innerHTML = `<div class="chip ${sel.size ? "" : "on"}" data-all="1">${t("all_lectures")}</div>` +
      lecs.map((l) => `<div class="chip ${sel.has(l.id) ? "on" : ""}" data-id="${l.id}">${l.number}. ${esc(l.title)}</div>`).join("");
    $("#fLecCount", m).textContent = `(${t("lectures_selected", { n: sel.size || lecs.length })})`;
  };
  drawLecs();
  $("#fSubj", m).onchange = () => { sel = new Set(); drawLecs(); };
  $("#fLecs", m).onclick = (ev) => {
    const c = ev.target.closest(".chip");
    if (!c) return;
    if (c.dataset.all) sel.clear();
    else sel.has(c.dataset.id) ? sel.delete(c.dataset.id) : sel.add(c.dataset.id);
    drawLecs();
  };
  $("#fDiff", m).onclick = (ev) => {
    const s = ev.target.closest(".st");
    if (!s) return;
    diff = +s.dataset.v;
    $$(".st", m).forEach((x) => x.classList.toggle("on", +x.dataset.v <= diff));
  };
  $("#fCancel", m).onclick = closeModal;
  $("#fSave", m).onclick = async () => {
    const at = `${$("#fDate", m).value}T${$("#fTime", m).value || "09:00"}`;
    try {
      await api("upsert_exam", { exam: { id: e?.id || "", subjectId: $("#fSubj", m).value, title: $("#fTitle", m).value.trim() || t("exam_default"), at, difficulty: diff, location: $("#fLoc", m).value.trim(), lectureIds: [...sel] } });
      closeModal();
      await refresh();
      renderAll(false);
    } catch (err) { toast(String(err), true); }
  };
}

function openViewer(path, kind, name, page) {
  if (kind === "pdf") {
    const file = allFiles().find((f) => f.path === path) || { id: path, path, name };
    return Reader.open(file, page);
  }
  if (kind !== "image") return api("open_file", { path }).catch((e) => toast(String(e), true));
  // images: browse every photo of the same lecture / subject with ← →
  const owner = D.lectures.find((l) => l.files.some((f) => f.path === path)) || D.subjects.find((s) => s.files.some((f) => f.path === path));
  const label = albumLabel(name);
  const imgs = kind === "image" && owner ? owner.files.filter((f) => f.kind === "image" && albumLabel(f.name) === label) : [];
  let idx = Math.max(0, imgs.findIndex((f) => f.path === path));
  const seen = () => {
    if (!owner || !imgs.length) return;
    Prog.set(albumKey(owner.id, name), idx + 1, imgs.length);
    clearTimeout(openViewer.t);
    openViewer.t = setTimeout(() => renderMain(false), 200);
  };
  seen();
  const src = esc(fileSrc(path)) + (kind === "pdf" && page ? `#page=${page}` : "");
  const m = openModal(`<div class="vh"><span>${ic(kind === "pdf" ? "file" : "image")}</span><b id="vName">${esc(name)}</b>
    ${page ? `<span class="pill" style="background:var(--glow);color:var(--text)">${t("page_n", { n: page })}</span>` : ""}
    ${imgs.length > 1 ? `<span class="muted" id="vCount">${idx + 1} / ${imgs.length}</span>` : ""}
    <button class="btn sm" data-act="openExternal" data-path="${esc(path)}" id="vExt">${ic("external")}${t("open_external")}</button>
    <button class="btn icon sm ghost" id="vClose">${ic("x")}</button></div>
    <div class="vb">${kind === "pdf" ? `<iframe src="${src}"></iframe>` : `<img src="${src}" alt="" id="vImg">${imgs.length > 1 ? `<button class="nav-arrow prev" id="vPrev">${ic("chev")}</button><button class="nav-arrow next" id="vNext">${ic("chev")}</button>` : ""}`}</div>`, "viewer");
  $("#vClose", m).onclick = closeModal;
  if (imgs.length > 1) {
    const show = (d) => {
      idx = (idx + d + imgs.length) % imgs.length;
      const f = imgs[idx], img = $("#vImg", m);
      img.src = fileSrc(f.path);
      img.animate([{ opacity: 0, transform: `translateX(${d * (document.dir === "rtl" ? -30 : 30)}px)` }, { opacity: 1, transform: "none" }], { duration: anim() ? 280 : 0, easing: "ease-out" });
      $("#vName", m).textContent = f.name;
      $("#vCount", m).textContent = `${idx + 1} / ${imgs.length}`;
      $("#vExt", m).dataset.path = f.path;
      seen();
    };
    const rtl = document.dir === "rtl";
    $("#vPrev", m).onclick = () => show(-1);
    $("#vNext", m).onclick = () => show(1);
    const key = (e) => {
      if (!document.body.contains(m)) return document.removeEventListener("keydown", key);
      if (e.key === "ArrowRight") show(rtl ? -1 : 1);
      if (e.key === "ArrowLeft") show(rtl ? 1 : -1);
    };
    document.addEventListener("keydown", key);
  }
}

// ───────────────────────── toast & confetti ─────────────────────────
function toast(msg, err) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.innerHTML = `<span class="dot"></span>${esc(msg)}`;
  $("#toasts").appendChild(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, 2600);
}

function confetti() {
  if (!anim()) return;
  const c = $("#confetti"), x = c.getContext("2d");
  c.width = innerWidth; c.height = innerHeight;
  const cs = getComputedStyle(document.documentElement);
  const cols = [cs.getPropertyValue("--accent"), cs.getPropertyValue("--accent2"), "#fbbf24", "#34d399", "#f472b6", "#60a5fa"];
  const P = Array.from({ length: 180 }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight / 2, vx: (Math.random() - .5) * 18, vy: -Math.random() * 18 - 6,
    r: Math.random() * 6 + 4, c: cols[Math.floor(Math.random() * cols.length)], a: Math.random() * 6, va: (Math.random() - .5) * .3,
  }));
  const t0 = performance.now();
  (function f(now) {
    x.clearRect(0, 0, c.width, c.height);
    for (const p of P) {
      p.vy += .45; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); x.restore();
    }
    if (now - t0 < 3200) requestAnimationFrame(f); else x.clearRect(0, 0, c.width, c.height);
  })(t0);
}

// ───────────────────────── actions ─────────────────────────
const after = async (msg) => {
  await refresh();
  renderAll(false);
  if (st.questionId) questionDetail(st.questionId);
  if (msg) toast(msg);
};
const Actions = {
  nav: (el) => {
    const v = el.dataset.v;
    // a sidebar section reopens on its last-used page; a tab goes exactly where it says
    st.view = el.dataset.tab ? v : groupLast[v] || v;
    st.lectureId && closeDrawer();
    renderAll(!el.dataset.tab); $("#main").scrollTop = 0;
  },
  openSubject: (el) => { st.view = "subject"; st.subjectId = el.dataset.id; st.tab = "lectures"; st.filter = "all"; renderAll(true); $("#main").scrollTop = 0; },
  subjTab: (el) => { st.tab = el.dataset.t; renderMain(false); $$(".view .tabs + *, .view .tabs ~ *").forEach((x) => anim() && x.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "ease-out" })); },
  drawerTab: (el) => { st.dtab = el.dataset.t; renderDrawer(false); $(".drawer-body")?.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: anim() ? 280 : 0, easing: "ease-out" }); },
  addSubject: () => subjectForm(),
  editSubject: (el) => subjectForm(subj(el.dataset.id)),
  deleteSubject: async (el) => {
    if (!(await confirmBox(t("confirm_delete"), t("confirm_delete_subject")))) return;
    await api("delete_subject", { id: el.dataset.id });
    st.view = "subjects";
    after(t("deleted"));
  },
  addLecture: () => lectureForm(st.subjectId),
  editLecture: (el) => { const l = D.lectures.find((x) => x.id === el.dataset.id); lectureForm(l.subjectId, l); },
  deleteLecture: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("delete_lecture", { id: el.dataset.id });
    closeDrawer();
    after(t("deleted"));
  },
  openLecture: (el) => openDrawer(el.dataset.id, "files"),
  openLectureFromAnywhere: (el) => {
    const l = D.lectures.find((x) => x.id === el.dataset.id);
    st.view = "subject"; st.subjectId = l.subjectId; st.tab = "lectures";
    renderAll(true);
    openDrawer(l.id, "notes");
  },
  closeDrawer: () => closeDrawer(),
  // summary sheet
  cheatAdd: () => cheatForm(st.subjectId),
  cheatEdit: (el) => cheatForm(st.subjectId, D.cheats.find((c) => c.id === el.dataset.id)),
  cheatDel: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("delete_cheat", { id: el.dataset.id });
    after(t("deleted"));
  },
  cheatPrint: () => printCheat(subj(st.subjectId)),
  cheatKind: (el) => { st.cheatKind = el.dataset.k; renderMain(false); },
  cheatAuto: () => { st.cheatAuto = st.cheatAuto === false; renderMain(false); },
  openCheat: (el) => { st.view = "subject"; st.subjectId = el.dataset.id; st.tab = "cheat"; renderAll(true); $("#main").scrollTop = 0; },
  openLectureTab: (el) => openDrawer(el.dataset.id, el.dataset.t),
  addSelToCheat: () => {
    const ta = $("#drawerRoot textarea[data-autosave]");
    const text = ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() : "";
    const l = D.lectures.find((x) => x.id === st.lectureId);
    if (!text) return toast(t("select_text_first"), true);
    cheatForm(l.subjectId, null, { text, lectureId: l.id, kind: /[=√∑∫]/.test(text) ? "formula" : "definition", source: `${l.number}. ${l.title} · ${t("notes")}` });
  },
  // past questions
  qAdd: () => questionForm(st.subjectId),
  qOpen: (el) => { st.qSolution = false; questionDetail(el.dataset.id); },
  qEdit: (el) => { const q = D.questions.find((x) => x.id === el.dataset.id); questionForm(q.subjectId, q); },
  qDel: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("delete_question", { id: el.dataset.id });
    closeModal();
    after(t("deleted"));
  },
  qKind: (el) => { st.qKind = el.dataset.k; renderMain(false); },
  qLecture: (el) => { st.qLecture = st.qLecture === el.dataset.id ? "" : el.dataset.id; renderMain(false); },
  qLinked: (el) => {
    const l = D.lectures.find((x) => x.id === el.dataset.id);
    closeDrawer();
    st.view = "subject"; st.subjectId = l.subjectId; st.tab = "questions"; st.qLecture = l.id; st.qKind = "all";
    renderAll(true);
  },
  cycleStatus: async (el) => {
    const l = D.lectures.find((x) => x.id === el.dataset.id);
    const i = STATUS.findIndex(([k]) => k === l.status);
    Actions.setStatus({ dataset: { id: l.id, s: STATUS[(i + 1) % STATUS.length][0] } });
  },
  setStatus: async (el) => {
    const l = D.lectures.find((x) => x.id === el.dataset.id);
    const status = el.dataset.s;
    await api("upsert_lecture", { lecture: { ...l, status, done: status === "mastered" } });
    if (status === "mastered" && l.status !== "mastered") confetti();
    after();
  },
  lecFilter: (el) => { st.filter = el.dataset.f; renderMain(false); },
  startRec: (el) => startRec(JSON.parse(el.dataset.target)),
  stopRec: () => Rec.active && Rec.mr.stop(),
  addLink: async (el) => {
    const url = $("#lnUrl").value.trim();
    if (!url) return $("#lnUrl").focus();
    el.disabled = true;
    try {
      await api("add_link", { lectureId: el.dataset.id, url, title: $("#lnTitle").value.trim() });
      after(t("link_added"));
    } catch (e) { toast(String(e), true); el.disabled = false; }
  },
  removeLink: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("remove_link", { lectureId: el.dataset.lecture, linkId: el.dataset.id });
    after(t("deleted"));
  },
  openUrl: (el) => api("open_url", { url: el.dataset.url }).catch((e) => toast(String(e), true)),
  openLectureDir: async (el) => api("open_file", { path: await api("target_dir", { target: JSON.parse(el.dataset.target) }) }),
  renameFile: (el) => {
    const m = openModal(`<h2>${t("rename")}</h2><div class="field"><input class="input" id="rnName" value="${esc(el.dataset.name)}"></div>
      <div class="actions"><button class="btn" id="rnNo">${t("cancel")}</button><button class="btn primary" id="rnYes">${ic("check")}${t("save")}</button></div>`);
    const save = async () => {
      const name = $("#rnName", m).value.trim();
      if (!name) return;
      await api("rename_file", { target: JSON.parse(el.dataset.target), fileId: el.dataset.id, name });
      closeModal(); after();
    };
    $("#rnNo", m).onclick = closeModal;
    $("#rnYes", m).onclick = save;
    m.addEventListener("keydown", (e) => e.key === "Enter" && save());
  },
  pickFiles: async (el) => {
    try {
      const added = await api("pick_files", { target: JSON.parse(el.dataset.target) });
      if (added.length) after(t("imported", { n: added.length }));
    } catch (e) { toast(String(e), true); }
  },
  viewFile: (el) => openViewer(el.dataset.path, el.dataset.kind, el.dataset.name),
  openExternal: (el) => api("open_file", { path: el.dataset.path }).catch((e) => toast(String(e), true)),
  revealFile: (el) => api("reveal_file", { path: el.dataset.path }).catch((e) => toast(String(e), true)),
  removeFile: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("remove_file", { target: JSON.parse(el.dataset.target), fileId: el.dataset.id });
    after(t("deleted"));
  },
  addExam: (el) => examForm(null, el.dataset.subject),
  editExam: (el) => examForm(D.exams.find((e) => e.id === el.dataset.id)),
  deleteExam: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("delete_exam", { id: el.dataset.id });
    after(t("deleted"));
  },
  toggleSession: async (el) => {
    el.classList.toggle("on");
    await api("toggle_session", { key: el.dataset.key });
    after();
  },
  setLang: async (el) => { await saveSettings({ lang: el.dataset.v }); applyPrefs(); renderAll(true); },
  setTheme: async (el) => {
    await saveSettings({ theme: el.dataset.id });
    vt(() => { applyPrefs(); renderMain(false); renderSidebar(); });
  },
  toggleRest: async (el) => {
    const i = +el.dataset.i, r = new Set(D.settings.restDays);
    r.has(i) ? r.delete(i) : r.add(i);
    await saveSettings({ restDays: [...r].sort() });
    SCHED = await api("get_schedule");
    el.classList.toggle("on");
  },
  toggleAnim: async (el) => { await saveSettings({ animations: !D.settings.animations }); el.classList.toggle("on"); applyPrefs(); },
  toggleSounds: async (el) => { await saveSettings({ sounds: D.settings.sounds === false }); el.classList.toggle("on"); if (D.settings.sounds) Sound.done(); },
  editAvatar: () => avatarForm(),
  setTab: (el) => { st.setTab = el.dataset.k; renderMain(false); $(".hub-tabs .on")?.scrollIntoView({ inline: "center", block: "nearest" }); },
  setStage: async (el) => {
    const n = +el.dataset.n, v = D.settings.stage === n ? 0 : n;
    await saveSettings({ stage: v });
    $$("[data-act=setStage]").forEach((c) => c.classList.toggle("on", +c.dataset.n === v));
    renderSidebar();
  },
  openDataDir: async () => api("open_file", { path: await api("data_dir") }),
  rerunSetup: () => Onboard.open(),
};

// fill async bits of the settings page
new MutationObserver(async () => {
  const el = $("#dataPath");
  if (el && el.textContent === "…") el.textContent = await api("data_dir");
  const wp = $("#watchPath");
  if (wp && wp.textContent === "…") wp.textContent = await api("watch_info");
  if ($(".bk-card") && BK.list === null) { BK.list = []; bkRefreshList(); }
}).observe(document.getElementById("main"), { childList: true });

// boot() runs from index.html once every script (reader, focus) is loaded
