"use strict";
/* Alarm: a full-screen ringing card with a looping tone, snooze and stop.
   Rung by the focus timer (study / break over) and by review alarms from Rust. */

const ALARM_TONES = {
  // [frequency, start offset s, length s] — one bar, repeated every `every` seconds
  bell: { every: 2.2, type: "sine", notes: [[880, 0, 1.4], [1108.7, 0.18, 1.3], [1318.5, 0.36, 1.6]] },
  chime: { every: 2.6, type: "triangle", notes: [[659.3, 0, 0.9], [784, 0.3, 0.9], [987.8, 0.6, 1.1], [784, 0.9, 1.4]] },
  digital: { every: 1.4, type: "square", notes: [[1046.5, 0, 0.11], [1046.5, 0.2, 0.11], [1046.5, 0.4, 0.11], [1046.5, 0.6, 0.11]] },
};

const Alarm = {
  active: null,
  recent: {},
  loop: null,
  started: 0,

  /** r: { kind: "focus" | "break" | "alarm" | "study" | "snooze" | "test", title, body, subjectId } */
  ring(r) {
    const now = Date.now();
    if (this.recent[r.kind] && now - this.recent[r.kind] < 20000 && r.kind !== "test") return; // JS + Rust may both ring the same moment
    this.recent[r.kind] = now;
    if (this.active) this.close(true);
    this.active = r;
    this.render();
    this.play();
  },

  bar(vol) {
    const tone = ALARM_TONES[D.settings.alarmTone] || ALARM_TONES.bell;
    tone.notes.forEach(([f, at, len]) => Sound.note(f, f * 0.995, len, vol, at, tone.type));
  },
  play() {
    const tone = ALARM_TONES[D.settings.alarmTone] || ALARM_TONES.bell;
    const max = Math.max(0.02, Math.min(1, D.settings.alarmVolume ?? 0.7)) * 0.32;
    this.started = Date.now();
    const step = () => {
      const t = (Date.now() - this.started) / 1000;
      if (t > 90) return this.silence(); // never ring forever
      this.bar(max * Math.min(1, 0.3 + t / 25)); // starts soft, grows over ~20 s
    };
    step();
    clearInterval(this.loop);
    this.loop = setInterval(step, tone.every * 1000);
  },
  silence() {
    clearInterval(this.loop);
    this.loop = null;
    $("#alarm")?.classList.add("silent");
  },

  render() {
    const r = this.active, s = r.subjectId ? subj(r.subjectId) : null;
    const now = new Date();
    const acts = {
      focus: [["alStop", "check", "al_ok", "primary"], ["alSkipBreak", "", "focus_skip", ""]],
      break: [["alNewSession", "play", "al_new_session", "primary"], ["alStop", "", "al_stop", ""]],
    }[r.kind] || [["alStudy", "play", "al_start_study", "primary"], ["alSnooze", "clock", "al_snooze", ""], ["alStop", "", "al_stop", "ghost"]];
    const icon = r.kind === "break" ? "☕" : r.kind === "focus" ? "🎉" : "⏰";
    let el = $("#alarm");
    if (!el) { el = document.createElement("div"); el.id = "alarm"; document.body.appendChild(el); }
    el.className = `al-${r.kind}`;
    el.style.setProperty("--c", s?.color || "var(--accent)");
    el.innerHTML = `<div class="al-card">
      <div class="al-bell"><i></i><i></i><i></i><span>${icon}</span></div>
      <div class="al-time">${pad(now.getHours())}:${pad(now.getMinutes())}</div>
      <h2>${esc(r.title)}</h2>
      ${r.body ? `<p>${esc(r.body)}</p>` : ""}
      <div class="al-btns">${acts.map(([a, i, k, cls]) => `<button class="btn ${cls}" data-act="${a}">${i ? ic(i) : ""}${t(k)}</button>`).join("")}</div>
      <div class="al-hint muted">${t("al_hint")}</div></div>`;
    requestAnimationFrame(() => el.classList.add("on"));
  },

  close(instant) {
    clearInterval(this.loop);
    this.loop = null;
    this.active = null;
    const el = $("#alarm");
    if (!el) return;
    if (instant) return el.remove();
    el.classList.remove("on");
    setTimeout(() => el.remove(), 300);
  },

  /** Schedules the focus timer's end in Rust (rings even while hidden in the tray). */
  scheduleFocus() {
    const f = Focus;
    if (f.phase === "idle" || f.paused) return api("alarm_cancel").catch(() => {});
    const s = subj(f.subjectId);
    const study = f.phase === "study";
    api("alarm_schedule", {
      atMs: f.endAt, kind: study ? "focus" : "break", subjectId: f.subjectId || null,
      title: t(study ? "al_focus_t" : "al_break_t"),
      body: study ? t("al_focus_b", { m: f.preset[0], s: s?.name || "", b: f.preset[1] }) : t("al_break_b"),
    }).catch(() => {});
  },
};

Object.assign(Actions, {
  alStop: () => Alarm.close(),
  alSnooze: () => {
    const r = Alarm.active;
    Alarm.close();
    api("alarm_schedule", { atMs: Date.now() + 5 * 60000, kind: "snooze", title: r.title, body: r.body, subjectId: r.subjectId || null });
    toast(t("al_snoozed"));
  },
  alSkipBreak: () => { Alarm.close(); Focus.skip(); },
  alNewSession: () => { Alarm.close(); st.view = "focus"; renderAll(true); Focus.start(); },
  alStudy: () => {
    const r = Alarm.active;
    Alarm.close();
    // the alarm's subject, else the first unfinished session of today's plan
    const today = SCHED.find((d) => d.date === todayStr());
    const sid = r.subjectId || today?.sessions.find((x) => !x.done && x.subjectId)?.subjectId || Focus.subjectId;
    if (sid && Focus.phase === "idle") { Focus.subjectId = sid; Focus.lectureId = ""; Focus.persist(); }
    st.view = "focus";
    renderAll(true);
  },
});

document.addEventListener("keydown", (e) => {
  if (!Alarm.active) return;
  if (e.key === "Escape" || e.key === " ") { e.preventDefault(); e.stopPropagation(); Alarm.close(); }
}, true);

if (T) T.event.listen("alarm", (e) => Alarm.ring(e.payload));

// ── review alarms list (focus page)
const alarmDays = (a) => {
  if (!a.days?.length || a.days.length === 7) return t("al_every_day");
  const work = [6, 0, 1, 2, 3, 4];
  if (a.days.length === 6 && work.every((d) => a.days.includes(d))) return t("al_workdays");
  return WEEK.filter((d) => a.days.includes(d)).map((d) => L.wd[d]).join("، ");
};

function alarmsCard() {
  const list = [...(D.alarms || [])].sort((a, b) => toMin(a.time) - toMin(b.time));
  return `<div class="card al-list">
    <div class="fw-head"><h3>${ic("bell")} ${t("al_title")}</h3><div style="flex:1"></div>
      <button class="btn sm ghost" data-act="alTest">${ic("play")}${t("al_test")}</button>
      <button class="btn sm primary" data-act="alAdd">${ic("plus")}${t("al_add")}</button></div>
    ${list.length ? `<div class="al-rows">${list.map((a) => { const s = a.subjectId ? subj(a.subjectId) : null; return `<div class="al-row ${a.enabled ? "" : "off"}" style="--c:${s?.color || "var(--accent)"}">
        <div class="al-t" data-act="alEdit" data-id="${a.id}"><b>${a.time}</b><span>${esc(a.label || (s ? s.icon + " " + s.name : t("al_default_label")))}</span><small class="muted">${alarmDays(a)}</small></div>
        <div class="switch ${a.enabled ? "on" : ""}" data-act="alToggle" data-id="${a.id}"></div></div>`; }).join("")}</div>`
      : `<p class="muted" style="margin:6px 0 0">${t("al_empty")}</p>`}
  </div>`;
}

function alarmForm(a) {
  const v = a || { time: "18:00", days: [], label: "", subjectId: "", enabled: true };
  let days = new Set(v.days || []);
  const m = openModal(`<h2>${t(a ? "al_edit" : "al_add")}</h2>
    <input class="input al-pick" type="time" id="alTime" value="${v.time}">
    <div class="field"><label>${t("day")}</label><div class="chips" id="alDays">${WEEK.map((d) => `<div class="chip ${days.has(d) ? "on" : ""}" data-d="${d}">${L.wd[d]}</div>`).join("")}</div>
      <div class="chips" style="margin-top:6px"><div class="chip" data-q="all">${t("al_every_day")}</div><div class="chip" data-q="work">${t("al_workdays")}</div></div>
      <div class="muted" style="font-size:12px;margin-top:4px">${t("al_days_hint")}</div></div>
    <div class="field"><label>${t("al_label")}</label><input class="input" id="alLabel" value="${esc(v.label)}" placeholder="${t("al_label_ph")}"></div>
    <div class="field"><label>${t("subject")}</label><select class="input" id="alSub"><option value="">—</option>${activeSubjects().map((s) => `<option value="${s.id}" ${s.id === v.subjectId ? "selected" : ""}>${s.icon} ${esc(s.name)}</option>`).join("")}</select></div>
    <div class="actions">${a ? `<button class="btn ghost danger" id="alDel" style="margin-inline-end:auto">${ic("trash")}${t("delete")}</button>` : ""}<button class="btn" id="alNo">${t("cancel")}</button><button class="btn primary" id="alOk">${ic("check")}${t("save")}</button></div>`);
  const paint = () => $$("#alDays .chip", m).forEach((c) => c.classList.toggle("on", days.has(+c.dataset.d)));
  $$("#alDays .chip", m).forEach((c) => (c.onclick = () => { const d = +c.dataset.d; days.has(d) ? days.delete(d) : days.add(d); paint(); }));
  $$("[data-q]", m).forEach((c) => (c.onclick = () => { days = new Set(c.dataset.q === "work" ? [6, 0, 1, 2, 3, 4] : []); paint(); }));
  $("#alNo", m).onclick = closeModal;
  if (a) $("#alDel", m).onclick = async () => { await api("delete_alarm", { id: a.id }); closeModal(); after(t("deleted")); };
  $("#alOk", m).onclick = async () => {
    const alarm = { ...(a || {}), id: a?.id || "", time: $("#alTime", m).value || "18:00", days: [...days], label: $("#alLabel", m).value.trim(), subjectId: $("#alSub", m).value, enabled: a ? a.enabled : true };
    try { await api("upsert_alarm", { alarm }); closeModal(); after(t("al_saved", { t: alarm.time })); } catch (e) { toast(String(e), true); }
  };
}

Object.assign(Actions, {
  alAdd: () => alarmForm(null),
  alEdit: (el) => alarmForm(D.alarms.find((a) => a.id === el.dataset.id)),
  alToggle: async (el) => {
    const a = D.alarms.find((x) => x.id === el.dataset.id);
    a.enabled = !a.enabled;
    await api("upsert_alarm", { alarm: a });
    el.classList.toggle("on", a.enabled);
    el.closest(".al-row").classList.toggle("off", !a.enabled);
  },
  alTest: () => Alarm.ring({ kind: "test", title: t("al_test_t"), body: t("al_test_b"), subjectId: "" }),
});
