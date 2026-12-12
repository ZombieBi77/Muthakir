"use strict";
/* Focus timer (study / break cycles) tied to a subject, plus weekly statistics. */

const PRESETS = [[25, 5], [45, 10], [50, 10], [90, 15]];

const Focus = {
  phase: "idle",      // idle | study | break
  paused: false,
  endAt: 0,           // ms timestamp when the current phase ends
  left: 0,            // ms left while paused
  activeMs: 0,        // study time actually counted in this block
  lastTick: 0,
  subjectId: "",
  lectureId: "",
  preset: [45, 10],
  week: null,
  weekOffset: 0,

  load() {
    try {
      const s = JSON.parse(localStorage.getItem("muthakir-focus") || "null");
      if (s) Object.assign(this, s);
    } catch {}
    if (this.phase !== "idle" && !this.paused && Date.now() > this.endAt + 60000) this.phase = "idle"; // stale after a long close
    this.lastTick = Date.now();
    setInterval(() => this.tick(), 250);
    const arm = () => (D ? Alarm.scheduleFocus() : setTimeout(arm, 300)); // re-arm after a restart, once data is in
    arm();
  },
  persist() {
    const { phase, paused, endAt, left, activeMs, subjectId, lectureId, preset } = this;
    try { localStorage.setItem("muthakir-focus", JSON.stringify({ phase, paused, endAt, left, activeMs, subjectId, lectureId, preset })); } catch {}
  },

  remaining() { return this.phase === "idle" ? this.preset[0] * 60000 : this.paused ? this.left : Math.max(0, this.endAt - Date.now()); },
  length() { return (this.phase === "break" ? this.preset[1] : this.preset[0]) * 60000; },

  start() {
    if (!this.subjectId) return toast(t("choose_subject"), true);
    this.phase = "study";
    this.paused = false;
    this.activeMs = 0;
    this.endAt = Date.now() + this.preset[0] * 60000;
    this.lastTick = Date.now();
    this.persist();
    Alarm.scheduleFocus();
    this.render();
  },
  pause() {
    if (this.phase === "idle") return;
    if (this.paused) { this.paused = false; this.endAt = Date.now() + this.left; this.lastTick = Date.now(); }
    else { this.paused = true; this.left = Math.max(0, this.endAt - Date.now()); }
    this.persist();
    Alarm.scheduleFocus(); // paused → cancel; resumed → re-arm at the new end
    this.render();
  },
  async stop() {
    if (this.phase === "study") await this.save();
    this.phase = "idle";
    this.paused = false;
    this.persist();
    Alarm.scheduleFocus();
    this.render();
  },
  skip() {
    if (this.phase === "break") { this.phase = "idle"; this.persist(); Alarm.scheduleFocus(); this.render(); }
  },

  async save() {
    const minutes = Math.round(this.activeMs / 6000) / 10;
    this.activeMs = 0;
    if (minutes < 1) return;
    await api("add_focus", { session: { id: "", subjectId: this.subjectId, lectureId: this.lectureId || "", start: Date.now() - minutes * 60000, minutes } });
    toast(t("focus_saved", { m: Math.round(minutes), s: subj(this.subjectId)?.name || "" }));
    await refresh();
    this.week = null;
  },

  tick() {
    const now = Date.now();
    if (this.phase === "study" && !this.paused) this.activeMs += now - this.lastTick;
    this.lastTick = now;
    if (this.phase !== "idle" && !this.paused && now >= this.endAt) this.finishPhase();
    this.paint();
  },

  async finishPhase() {
    const s = subj(this.subjectId);
    if (this.phase === "study") {
      this.phase = "break";
      this.endAt = Date.now() + this.preset[1] * 60000;
      this.persist();
      Alarm.ring({ kind: "focus", title: t("al_focus_t"), body: t("al_focus_b", { m: this.preset[0], s: s?.name || "", b: this.preset[1] }), subjectId: this.subjectId });
      Alarm.scheduleFocus(); // now the break's end
      attention();
      await this.save();
    } else {
      this.phase = "idle";
      this.persist();
      Alarm.ring({ kind: "break", title: t("al_break_t"), body: t("al_break_b"), subjectId: this.subjectId });
      attention();
    }
    this.render();
  },

  // cheap per-tick update of the numbers / ring (no re-render)
  paint() {
    const ms = this.remaining();
    const txt = `${pad(Math.floor(ms / 60000))}:${pad(Math.floor(ms / 1000) % 60)}`;
    const w = $("#focusWidget");
    if (w) {
      w.classList.toggle("show", this.phase !== "idle");
      w.classList.toggle("brk", this.phase === "break");
      w.classList.toggle("paused", this.paused);
      $(".fw-t", w).textContent = txt;
      $(".fw-s", w).textContent = this.phase === "break" ? "☕" : subj(this.subjectId)?.icon || "";
      $(".fw-ring", w).style.setProperty("--p", this.phase === "idle" ? 0 : 1 - ms / this.length());
    }
    const big = $("#fTime");
    if (big) {
      big.textContent = txt;
      const C = 2 * Math.PI * 130;
      const arc = $("#fArc");
      if (arc) arc.style.strokeDashoffset = this.phase === "idle" ? 0 : C * (ms / this.length());
    }
    const title = this.phase === "idle" ? "مُذاكِر — Muthakir" : `${txt} · ${this.phase === "break" ? t("focus_break") : subj(this.subjectId)?.name || ""}`;
    if (document.title !== title) document.title = title;
  },

  render() {
    if (st.view === "focus") renderMain(false);
    this.paint();
  },
};

function attention() {
  if (T) T.window.getCurrentWindow().requestUserAttention(2).catch(() => {});
}

// ── the focus page
function viewFocus() {
  const f = Focus;
  if (!f.week) loadFocusWeek();
  const C = 2 * Math.PI * 130;
  const s = subj(f.subjectId);
  const lecs = f.subjectId ? lecturesOf(f.subjectId) : [];
  const col = f.phase === "break" ? "var(--success)" : s?.color || "var(--accent)";
  return `<div class="page-head"><div><h1>${t("nav_focus")}</h1><p>${t("week_chart")}</p></div></div>
  <div class="focus-grid">
    <div class="card focus-main ${f.phase} ${f.paused ? "paused" : ""}" style="--fc:${col}">
      <div class="f-ring">
        <svg width="300" height="300"><circle cx="150" cy="150" r="130" stroke="var(--surface2)" stroke-width="14" fill="none"/>
          <circle id="fArc" cx="150" cy="150" r="130" stroke="${col}" stroke-width="14" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="0" style="transition:stroke-dashoffset .3s linear"/></svg>
        <div class="f-center"><div class="f-phase">${f.phase === "break" ? "☕ " + t("focus_break") : f.phase === "study" ? (s?.icon || "") + " " + t("focus_study") : t("focus_study")}</div>
          <div id="fTime" class="f-time">--:--</div><div class="muted">${s ? esc(s.name) : ""}</div></div>
      </div>
      <div class="f-btns">
        ${f.phase === "idle" ? `<button class="btn primary big" data-act="fStart">${ic("play")}${t("focus_start")}</button>`
          : `<button class="btn big" data-act="fPause">${f.paused ? ic("play") + t("focus_resume") : "⏸ " + t("focus_pause")}</button>
             ${f.phase === "break" ? `<button class="btn big" data-act="fSkip">${t("focus_skip")}</button>` : `<button class="btn big danger" data-act="fStop">${ic("stop")}${t("focus_stop")}</button>`}`}
      </div>
    </div>
    <div class="card focus-set">
      <div class="field"><label>${t("focus_subject")}</label><div class="f-subjects">${D.subjects.map((x) => `<div class="f-sub ${x.id === f.subjectId ? "on" : ""}" data-act="fSubject" data-id="${x.id}" style="--c:${x.color}">${x.icon} ${esc(x.name)}</div>`).join("") || `<span class="muted">${t("no_subjects")}</span>`}</div></div>
      <div class="field"><label>${t("focus_lecture")}</label><select class="input" id="fLecture" ${f.phase !== "idle" ? "disabled" : ""}><option value="">${t("no_lecture")}</option>${lecs.map((l) => `<option value="${l.id}" ${l.id === f.lectureId ? "selected" : ""}>${l.number}. ${esc(l.title)}</option>`).join("")}</select></div>
      <div class="field"><label>${t("focus_preset")}</label><div class="chips">${PRESETS.map(([a, b]) => `<div class="chip ${f.preset[0] === a && f.preset[1] === b ? "on" : ""}" data-act="fPreset" data-a="${a}" data-b="${b}">${a} / ${b}</div>`).join("")}</div></div>
      <div class="f-stats" id="fStats">${focusStats()}</div>
    </div>
  </div>
  <div id="focusWeek">${focusWeekHTML()}</div>`;
}

async function loadFocusWeek() {
  Focus.week = await api("focus_week", { offset: Focus.weekOffset });
  if (st.view === "focus") { $("#focusWeek").innerHTML = focusWeekHTML(); $("#fStats").innerHTML = focusStats(); growBars(); }
}

function focusStats() {
  const w = Focus.week;
  if (!w) return "";
  return `<div><b>${fmtMin(Math.round(w.today))}</b><span>${t("focus_today")}</span></div>
    <div><b>${fmtMin(Math.round(Focus.weekOffset ? 0 : w.total))}</b><span>${t("focus_week")}</span></div>
    <div><b>🔥 ${w.streak}</b><span>${t("focus_streak")}</span></div>`;
}

function focusWeekHTML() {
  const w = Focus.week;
  if (!w) return `<div class="card" style="margin-top:16px"><div class="spinner" style="margin:20px auto"></div></div>`;
  const order = [6, 0, 1, 2, 3, 4, 5]; // week starts on Saturday
  const start = parseAt(w.start);
  const perDay = [0, 1, 2, 3, 4, 5, 6].map((i) => w.subjects.reduce((a, s) => a + s.days[i], 0));
  const max = Math.max(60, ...perDay);
  const todayIdx = Focus.weekOffset ? -1 : Math.round((new Date(new Date().toDateString()) - start) / 864e5);
  // neglected: the subject furthest behind its planned time (or with the least time when nothing is planned)
  const withPlan = w.subjects.filter((s) => s.planned > 0);
  const neglected = withPlan.length
    ? withPlan.reduce((a, s) => (s.minutes / s.planned < a.minutes / a.planned ? s : a))
    : w.total > 0 && w.subjects.length > 1 ? w.subjects[w.subjects.length - 1] : null;
  const smax = Math.max(1, ...w.subjects.map((s) => Math.max(s.minutes, s.planned)));
  const label = Focus.weekOffset ? t("weeks_ago", { n: Focus.weekOffset }) : t("this_week");
  return `<div class="focus-week">
    <div class="card">
      <div class="fw-head"><h3>${ic("calendar")} ${t("week_chart")}</h3><div style="flex:1"></div>
        <button class="btn icon sm ghost" data-act="fWeek" data-d="1" style="transform:scaleX(var(--flip,1))">${ic("back")}</button>
        <span class="muted" style="min-width:110px;text-align:center">${label}<br><small>${fmt(start, { day: "numeric", month: "short" })}</small></span>
        <button class="btn icon sm ghost" data-act="fWeek" data-d="-1" ${Focus.weekOffset ? "" : "disabled"} style="transform:scaleX(calc(var(--flip,1) * -1))">${ic("back")}</button></div>
      ${w.total ? `<div class="wchart">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<div class="wcol ${i === todayIdx ? "today" : ""}">
          <div class="wbar-wrap"><div class="wtotal">${perDay[i] ? fmtMin(Math.round(perDay[i])) : ""}</div>
            <div class="wbar" style="height:${perDay[i] / max * 100}%;--i:${i}">${w.subjects.filter((s) => s.days[i] > 0).map((s) => `<i style="flex:${s.days[i]};background:${subj(s.subjectId)?.color}" title="${esc(subj(s.subjectId)?.name)} · ${fmtMin(Math.round(s.days[i]))}"></i>`).join("")}</div></div>
          <span>${L.wd[order[i]]}</span></div>`).join("")}</div>` : `<div class="empty" style="padding:30px"><div class="art">⏱️</div><p>${t("no_focus")}</p></div>`}
    </div>
    <div class="card">
      <h3>${ic("book")} ${t("per_subject")}</h3>
      ${w.subjects.filter((s) => w.total || s.planned).map((s) => {
        const sb = subj(s.subjectId);
        return `<div class="fs-row ${neglected && neglected.subjectId === s.subjectId ? "neg" : ""}">
          <div class="fs-n"><span class="dot" style="background:${sb?.color}"></span>${sb?.icon} ${esc(sb?.name)}${neglected && neglected.subjectId === s.subjectId ? `<span class="neg-tag">⚠️ ${t("neglected")}</span>` : ""}</div>
          <div class="fs-bars"><div class="fs-plan" style="width:${s.planned / smax * 100}%"></div><i data-w="${s.minutes / smax * 100}%" style="background:${sb?.color}"></i></div>
          <div class="fs-v"><b>${fmtMin(Math.round(s.minutes))}</b>${s.planned ? `<small class="muted">${t("of_plan", { p: Math.round(s.minutes / s.planned * 100) })}</small>` : ""}</div></div>`;
      }).join("") || `<p class="muted">${t("no_focus")}</p>`}
      ${D.focus.length ? `<h4 style="margin:18px 0 8px">${t("sessions_log")}</h4><div class="f-log">${[...D.focus].sort((a, b) => b.start - a.start).slice(0, 6).map((x) => {
        const sb = subj(x.subjectId);
        return `<div class="fl"><span class="dot" style="background:${sb?.color}"></span><span class="grow">${sb?.icon || ""} ${esc(sb?.name || "")}${x.kind === "read" ? ` <small class="muted">📖 ${esc((fileOwner(x.fileId)?.f.name || "").replace(/\.[^.]+$/, ""))}${x.to ? ` · ${x.from === x.to ? x.to : x.from + "–" + x.to}` : ""}</small>` : ""}</span><span class="muted">${fmt(new Date(x.start), { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span><b>${fmtMin(Math.round(x.minutes))}</b><button class="btn icon sm ghost danger" data-act="fDel" data-id="${x.id}">${ic("trash")}</button></div>`;
      }).join("")}</div>` : ""}
    </div></div>`;
}

Object.assign(Actions, {
  fStart: () => Focus.start(),
  fPause: () => Focus.pause(),
  fStop: () => Focus.stop(),
  fSkip: () => Focus.skip(),
  fSubject: (el) => {
    if (Focus.phase !== "idle") return;
    Focus.subjectId = el.dataset.id; Focus.lectureId = ""; Focus.persist(); renderMain(false);
  },
  fPreset: (el) => {
    Focus.preset = [+el.dataset.a, +el.dataset.b];
    if (Focus.phase === "idle") Focus.persist();
    renderMain(false);
  },
  fWeek: (el) => { Focus.weekOffset = Math.max(0, Focus.weekOffset + +el.dataset.d); Focus.week = null; renderMain(false); },
  fDel: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("delete_focus", { id: el.dataset.id });
    await refresh(); Focus.week = null; renderMain(false);
  },
  focusFor: (el) => {
    if (Focus.phase === "idle") { Focus.subjectId = el.dataset.subject; Focus.lectureId = el.dataset.lecture || ""; Focus.persist(); }
    if (st.lectureId) closeDrawer();
    st.view = "focus";
    renderAll(true);
  },
  openFocus: () => { st.view = "focus"; renderAll(true); },
  redistribute: async () => {
    await api("redistribute");
    await after(t("redistributed"));
  },
  openTracking: (el) => { st.view = "subject"; st.subjectId = el.dataset.id; st.tab = "tracking"; renderAll(true); },
  absAdd: () => absenceForm(st.subjectId),
  absDel: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    const s = subj(st.subjectId);
    s.tracking.absences = s.tracking.absences.filter((a) => a.id !== el.dataset.id);
    await api("save_tracking", { subjectId: s.id, tracking: s.tracking });
    after(t("deleted"));
  },
  grdAdd: async () => {
    const s = subj(st.subjectId);
    s.tracking.grades.push({ id: Math.random().toString(36).slice(2, 10), name: "", score: null, max: 10 });
    await api("save_tracking", { subjectId: s.id, tracking: s.tracking });
    renderMain(false);
    $$(".grd-row input[data-g=name]").pop()?.focus();
  },
  grdDel: async (el) => {
    const s = subj(st.subjectId);
    s.tracking.grades = s.tracking.grades.filter((g) => g.id !== el.dataset.id);
    await api("save_tracking", { subjectId: s.id, tracking: s.tracking });
    renderMain(false);
  },
});

document.addEventListener("change", (e) => {
  if (e.target.id === "fLecture") { Focus.lectureId = e.target.value; Focus.persist(); }
});

function absenceForm(sid) {
  let excused = false;
  const m = openModal(`<h2>${t("add_absence")}</h2>
    <div class="field"><label>${t("absence_date")}</label><input class="input" type="date" id="abDate" value="${todayStr()}"></div>
    <div class="field"><label>${t("absence_note")}</label><input class="input" id="abNote"></div>
    <div class="set-row"><span>${t("excused")}</span><div class="switch" id="abExc"></div></div>
    <div class="actions"><button class="btn" id="abNo">${t("cancel")}</button><button class="btn primary" id="abYes">${ic("check")}${t("add")}</button></div>`);
  $("#abExc", m).onclick = () => { excused = !excused; $("#abExc", m).classList.toggle("on", excused); };
  $("#abNo", m).onclick = closeModal;
  $("#abYes", m).onclick = async () => {
    const s = subj(sid);
    s.tracking.absences.push({ id: Math.random().toString(36).slice(2, 10), date: $("#abDate", m).value || todayStr(), note: $("#abNote", m).value.trim(), excused });
    await api("save_tracking", { subjectId: sid, tracking: s.tracking });
    closeModal();
    await after();
    const a = absenceState(subj(sid));
    if (a.level > 0) toast(`${subj(sid).name}: ${a.msg}`, a.level >= 2);
  };
}
