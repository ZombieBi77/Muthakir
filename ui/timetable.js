"use strict";
/* Weekly class timetable + attendance ("did you attend?") + reminder settings. */

const WEEK = [6, 0, 1, 2, 3, 4, 5];          // Iraqi week: Saturday → Friday
const HOUR_PX = 58;
const CLASS_KINDS = [["lecture", "📖"], ["lab", "🧪"], ["tutorial", "💬"]];
const ATT = [["present", "#10b981", "check"], ["absent", "#ef4444", "x"], ["cancelled", "#64748b", "stop"]];

const classesOn = (wd) => (D.classes || []).filter((c) => c.weekday === wd && subj(c.subjectId) && !isArchived(subj(c.subjectId))).sort((a, b) => toMin(a.start) - toMin(b.start));
/** Classes suspended that day (exam weeks, a holiday)? Each entry is "from/to"; no "to" = still suspended. */
const classesOffOn = (date) => (D.settings.classesOff || []).some((b) => { const [from, to] = b.split("/"); return date >= from && (!to || date < to); });
const classesOffNow = () => (D.settings.classesOff || []).find((b) => b.endsWith("/"));
const attOf = (date, c) => (D.attendance || {})[`${date}|${c.id}`] || "";

/** Classes from the last week that ended and still have no attendance answer. */
function pendingAttendance() {
  const out = [], now = new Date();
  for (let back = 0; back < 7; back++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back), date = ymd(day);
    if (classesOffOn(date)) continue;
    for (const c of classesOn(day.getDay())) {
      if (c.created && ymd(new Date(c.created)) > date) continue;
      if (back === 0 && toMin(c.end) > nowMin()) continue;
      if (!attOf(date, c)) out.push({ c, date, back });
    }
  }
  return out;
}

function attButtons(c, date) {
  const v = attOf(date, c);
  if (v) {
    const [, col, icn] = ATT.find((a) => a[0] === v);
    return `<button class="att-chip" style="--c:${col}" data-act="attSet" data-id="${c.id}" data-date="${date}" data-v="" title="${t("att_undo")}">${ic(icn)}${t("att_" + v)}</button>`;
  }
  return `<div class="att-btns">${ATT.map(([k, col, icn]) => `<button class="att-b" style="--c:${col}" data-act="attSet" data-id="${c.id}" data-date="${date}" data-v="${k}" title="${t("att_" + k)}">${ic(icn)}<span>${t("att_q_" + k)}</span></button>`).join("")}</div>`;
}

function classLine(c, date, isToday) {
  const s = subj(c.subjectId), nm = nowMin(), st0 = toMin(c.start), en = toMin(c.end);
  let state = "";
  if (isToday && nm < st0) state = `<span class="cl-when">${st0 - nm <= 90 ? t("in_min", { n: st0 - nm }) : c.start}</span>`;
  else if (isToday && nm < en) state = `<span class="cl-now"><i></i>${t("class_now")}</span>`;
  else state = attButtons(c, date);
  return `<div class="cl-row" style="--c:${s.color}"><span class="cl-bar"></span>
    <div class="cl-t" data-act="clsSheet" data-id="${c.id}" data-date="${date}" style="cursor:pointer"><b>${s.icon} ${esc(s.name)}</b><span class="muted">${c.start}–${c.end}${c.room ? ` · ${t("room")} ${esc(c.room)}` : ""} · ${t("ck_" + (c.kind || "lecture"))}</span></div>${state}</div>`;
}

/** The next day after today that has classes. */
function nextClassDay() {
  const now = new Date();
  for (let i = 1; i <= 7; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), classes = classesOn(day.getDay());
    if (classes.length) return { day, ahead: i, classes, label: i === 1 ? t("tomorrow") : L.wd[day.getDay()] };
  }
  return null;
}

/** One row per subject of that day: its class times, the last lecture taken and what's still unread. */
function prepRows(next) {
  const seen = new Map();
  for (const c of next.classes) (seen.get(c.subjectId) || seen.set(c.subjectId, []).get(c.subjectId)).push(c);
  return [...seen].map(([sid, cs]) => {
    const s = subj(sid), lecs = lecturesOf(sid), last = lecs[lecs.length - 1];
    const unread = lecs.filter((l) => l.status !== "mastered").length;
    return `<div class="cl-row prep" style="--c:${s.color}"><span class="cl-bar"></span>
      <div class="cl-t"><b>${s.icon} ${esc(s.name)}</b>
        <span class="muted">${cs.map((c) => `${c.start} ${t("ck_" + (c.kind || "lecture"))}`).join(" · ")}</span>
        ${last ? `<span class="prep-last" data-act="openLectureFromAnywhere" data-id="${last.id}">${t("last_lecture")}: ${last.number}. ${esc(last.title)}${unread ? ` <em>${t("unread_n", { n: unread })}</em>` : " ✓"}</span>` : `<span class="muted prep-none">${t("no_lectures_yet")}</span>`}</div>
      ${(() => { const o = Prog.recent(1, sid)[0]; return o
        ? `<button class="btn sm primary" data-act="resumeFile" data-id="${o.f.id}" title="${esc(o.f.name)}">${ic("play")}${t("resume")} · ${Prog.label(o.f, o.p)}</button>`
        : `<button class="btn sm" data-act="focusFor" data-subject="${sid}" data-lecture="${last && last.status !== "mastered" ? last.id : ""}">${ic("play")}${t("study_it")}</button>`; })()}</div>`;
  }).join("");
}

/** Says that classes are suspended, with the way back. */
function classesOffBanner() {
  const b = classesOffNow();
  if (!b) return "";
  return `<div class="cls-off"><span class="co-ic">${ic("pause")}</span><div><b>${t("off_since", { d: fmt(parseAt(b.split("/")[0]), { weekday: "long", day: "numeric", month: "long" }) })}</b>
      <span class="muted">${t("off_sub")}</span></div><button class="btn sm primary" data-act="classesBack">${ic("play")}${t("off_back")}</button></div>`;
}

/** Dashboard card "my day": today's classes with attendance, or the next class day to prepare for. */
function todayClassesCard() {
  const off = classesOffNow();
  const today = off ? [] : classesOn(new Date().getDay());
  const pend = pendingAttendance().filter((p) => p.back > 0);
  const next = off ? null : nextClassDay();
  if (off && !(D.classes || []).length) return "";
  if (!off && !today.length && !pend.length && !next) return "";
  const todayOver = !today.some((c) => toMin(c.end) > nowMin());
  // after the last class (or on a free day) the card turns to what's coming
  const tab = st.dayTab || (next && todayOver && !pend.length ? "next" : "today");
  return `<div class="card today-classes">
    <div class="section-title" style="margin-top:0">${ic("table")}${t("my_day")}<span style="flex:1"></span>
      ${next ? `<div class="day-seg"><button class="${tab === "today" ? "on" : ""}" data-act="dayTab" data-k="today">${t("today")}</button><button class="${tab === "next" ? "on" : ""}" data-act="dayTab" data-k="next">${next.label}</button></div>` : ""}</div>
    ${tab === "next" && next ? `<div class="prep-head">${t("prep_hint", { d: next.label })}</div>${prepRows(next)}`
      : `${off ? classesOffBanner() : today.map((c) => classLine(c, todayStr(), true)).join("") || `<div class="muted" style="padding:6px 0">${t("no_classes_today")}</div>`}
        ${pend.length ? `<div class="pend-title"><span>${t("att_pending", { n: pend.length })}</span>${off ? "" : `<button class="btn sm ghost" data-act="classesOffAsk">${ic("pause")}${t("off_ask")}</button>`}</div>${pend.slice(0, 4).map((p) => `<div class="pend-day">${fmt(parseAt(p.date), { weekday: "long", day: "numeric", month: "short" })}</div>${classLine(p.c, p.date, false)}`).join("")}` : ""}`}
  </div>`;
}

/** The photo of the official timetable, kept beside the grid while filling it in. */
function ttImagePanel() {
  const p = D.timetableImage;
  if (!p || st.ttImgHidden) return "";
  return `<div class="card tt-img"><div class="tt-img-head"><b>${ic("image")} ${t("tt_image")}</b><span style="flex:1"></span>
      <button class="btn icon sm ghost" data-act="ttImgPick" title="${t("change")}">${ic("edit")}</button>
      <button class="btn icon sm ghost danger" data-act="ttImgRemove" title="${t("delete")}">${ic("trash")}</button>
      <button class="btn icon sm ghost" data-act="ttImgToggle" title="${t("tt_image_hide")}">${ic("x")}</button></div>
    <img src="${esc(fileSrc(p))}" alt="" data-act="ttImgOpen"><p class="muted">${t("tt_image_hint")}</p></div>`;
}

/** Saturday of the week being shown (st.ttWeek: 0 = this week, -1 = last week …). */
function ttWeekStart() {
  const n = new Date(), back = (n.getDay() + 1) % 7;
  return new Date(n.getFullYear(), n.getMonth(), n.getDate() - back + 7 * (st.ttWeek || 0));
}

/** A class on a given date: details, attendance for that day, and the way into editing it. */
function classSheet(c, date) {
  const s = subj(c.subjectId), day = parseAt(date), future = date > todayStr();
  openModal(`<div class="cls-sheet" style="--c:${s.color}">
      <div class="cs-top"><span class="cs-emo">${s.icon}</span><div><h2>${esc(s.name)}</h2>
        <p class="muted">${fmt(day, { weekday: "long", day: "numeric", month: "long" })} · ${c.start}–${c.end} · ${t("ck_" + (c.kind || "lecture"))}</p>
        ${c.room || c.teacher ? `<p class="muted">${[c.room ? `${t("room")} ${esc(c.room)}` : "", esc(c.teacher || "")].filter(Boolean).join(" · ")}</p>` : ""}</div></div>
      <div class="cs-att"><b>${t("att_title")}</b>${future ? `<span class="muted">${t("att_future")}</span>` : attButtons(c, date)}</div>
      <div class="actions"><button class="btn ghost" data-act="editClass" data-id="${c.id}" data-close="1">${ic("edit")}${t("edit_class")}</button><span style="flex:1"></span><button class="btn" data-act="closeTop">${t("close")}</button></div></div>`, "cls-modal", "clsheet");
}

function viewTimetable() {
  const ws = ttWeekStart(), wk = st.ttWeek || 0;
  const dateOf = (wd) => ymd(new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + WEEK.indexOf(wd)));
  const wEnd = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 6);
  const all = (D.classes || []).filter((c) => subj(c.subjectId) && !isArchived(subj(c.subjectId)));
  const days = WEEK.filter((wd) => wd !== 5 || classesOn(5).length);
  const starts = all.map((c) => toMin(c.start)), ends = all.map((c) => toMin(c.end));
  const h0 = Math.min(8, Math.floor(Math.min(...starts, 480) / 60)), h1 = Math.max(15, Math.ceil(Math.max(...ends, 900) / 60));
  const hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i);
  const todayWd = wk === 0 ? new Date().getDay() : -1, nm = nowMin(); // "today" only exists in the current week
  const weekMin = all.reduce((a, c) => a + toMin(c.end) - toMin(c.start), 0);
  const pend = pendingAttendance();
  const present = Object.values(D.attendance || {}).filter((v) => v === "present").length;
  const absent = Object.values(D.attendance || {}).filter((v) => v === "absent").length;
  const fmtH = (h) => `${pad(h)}:00`;
  return `<div class="page-head"><div><h1>${t("nav_timetable")}</h1><p>${all.length} ${t("classes_week")} · ${fmtMin(weekMin)}</p></div><div class="spacer"></div>
      <button class="btn" data-act="${D.timetableImage ? "ttImgToggle" : "ttImgPick"}">${ic("image")}${t(D.timetableImage ? "tt_image" : "tt_image_add")}</button>
      ${all.length && !classesOffNow() ? `<button class="btn" data-act="classesOffAsk">${ic("pause")}${t("off_ask")}</button>` : ""}
      <button class="btn primary" data-act="addClass">${ic("plus")}${t("add_class")}</button></div>
    ${all.length && classesOffNow() ? `<div class="card cls-off-card">${classesOffBanner()}</div>` : ""}
    <div class="${ttImagePanel() ? "tt-split" : ""}">${ttImagePanel()}<div class="tt-main">
    ${all.length ? `<div class="tt-top stagger">
        <div class="card tt-stat"><b data-count="${present}">${present}</b><span>${t("att_present")}</span></div>
        <div class="card tt-stat" style="--c:var(--danger)"><b data-count="${absent}">${absent}</b><span>${t("att_absent")}</span></div>
        <div class="card tt-stat" style="--c:var(--warning)"><b data-count="${pend.length}">${pend.length}</b><span>${t("att_waiting")}</span></div>
        <div class="card tt-stat" style="--c:var(--accent2)"><b>${present + absent ? Math.round(present / (present + absent) * 100) : 100}%</b><span>${t("att_rate")}</span></div>
      </div>
      ${pend.length ? `<div class="card tt-pending"><div class="section-title" style="margin-top:0">✋ ${t("att_pending", { n: pend.length })}</div>${pend.map((p) => `<div class="pend-day">${p.back === 0 ? t("today") : fmt(parseAt(p.date), { weekday: "long", day: "numeric", month: "short" })}</div>${classLine(p.c, p.date, false)}`).join("")}</div>` : ""}
      <div class="tt-week"><button class="btn icon sm" data-act="ttWeek" data-d="-1" style="transform:scaleX(var(--flip,1))">${ic("back")}</button>
        <b>${wk === 0 ? t("this_week") : wk === -1 ? t("last_week") : wk === 1 ? t("next_week") : ""}</b><span class="muted">${fmt(ws, { day: "numeric", month: "short" })} – ${fmt(wEnd, { day: "numeric", month: "short" })}</span>
        <button class="btn icon sm" data-act="ttWeek" data-d="1" style="transform:scaleX(calc(var(--flip,1) * -1))">${ic("back")}</button>
        ${wk !== 0 ? `<button class="btn sm ghost" data-act="ttWeek" data-d="0">${t("this_week")}</button>` : ""}</div>
      <div class="card tt-wrap"><div class="tt" style="--cols:${days.length};--hpx:${HOUR_PX}px">
        <div class="tt-corner"></div>
        ${days.map((wd) => { const dt = dateOf(wd), open = dt <= todayStr() && !classesOffOn(dt) && classesOn(wd).some((c) => !attOf(dt, c));
          return `<div class="tt-day ${wd === todayWd ? "today" : ""}"><span>${L.wd[wd]}<small class="tt-date">${+dt.slice(8)}/${+dt.slice(5, 7)}</small></span>${open ? `<button class="tt-allp" data-act="attDay" data-wd="${wd}" data-date="${dt}" title="${t("att_day_all")}">${ic("check")}</button>` : ""}</div>`; }).join("")}
        <div class="tt-hours">${hours.map((h) => `<div>${fmtH(h)}</div>`).join("")}</div>
        ${days.map((wd, di) => `<div class="tt-col ${wd === todayWd ? "today" : ""}" data-act="ttAdd" data-wd="${wd}" data-h0="${h0}" style="height:${hours.length * HOUR_PX}px">
          ${wd === todayWd && nm >= h0 * 60 && nm <= h1 * 60 ? `<div class="tt-now" style="top:${(nm - h0 * 60) / 60 * HOUR_PX}px"></div>` : ""}
          ${classesOn(wd).map((c, i) => {
            const s = subj(c.subjectId), top = (toMin(c.start) - h0 * 60) / 60 * HOUR_PX, h = (toMin(c.end) - toMin(c.start)) / 60 * HOUR_PX;
            const dt = dateOf(wd), att = attOf(dt, c), off = classesOffOn(dt);
            const live = !off && wd === todayWd && nm >= toMin(c.start) && nm < toMin(c.end);
            const ask = !att && !off && (dt < todayStr() || (dt === todayStr() && toMin(c.end) <= nm)); // over, not marked yet
            return `<div class="tt-cls ${live ? "live" : ""} ${att === "absent" ? "missed" : att === "cancelled" ? "cancelled" : off && !att ? "off" : ""}" data-act="clsSheet" data-id="${c.id}" data-date="${dt}" style="top:${top}px;height:${h - 4}px;--c:${s.color};--d:${(di * 3 + i) * 40}ms">
              <b>${s.icon} ${esc(s.name)}</b><span>${c.start}–${c.end}</span>${h > 60 && c.room ? `<span>${ic("pin")}${esc(c.room)}</span>` : ""}
              <em>${CLASS_KINDS.find((k) => k[0] === (c.kind || "lecture"))[1]}</em>${att ? `<i class="tt-att" style="background:${ATT.find((a) => a[0] === att)[1]}">${ic(ATT.find((a) => a[0] === att)[2])}</i>` : ask ? `<i class="tt-att ask">?</i>` : ""}</div>`;
          }).join("")}</div>`).join("")}
      </div></div>
      <p class="muted" style="font-size:12.5px;margin-top:10px">${t("tt_hint")}</p>`
    : `<div class="empty"><div class="art">🗓️</div><h3>${t("tt_empty")}</h3><p style="max-width:460px;margin:0 auto 14px">${t("tt_empty_hint")}</p>
        ${activeSubjects().length ? `<button class="btn primary" data-act="addClass">${ic("plus")}${t("add_class")}</button>` : `<button class="btn primary" data-act="addSubject">${ic("plus")}${t("add_subject")}</button>`}</div>`}
    </div></div>`;
}

function classForm(c, pre = {}) {
  const subs = activeSubjects();
  if (!subs.length) return toast(t("need_subject_first"), true);
  const v = c || { subjectId: pre.subjectId || (st.view === "subject" ? st.subjectId : subs.some((x) => x.id === st.lastClassSubject) ? st.lastClassSubject : subs[0].id), weekday: pre.weekday ?? new Date().getDay(), start: pre.start || "08:30", end: pre.end || "10:00", room: "", kind: "lecture", teacher: "" };
  let wd = v.weekday, kind = v.kind || "lecture";
  const m = openModal(`<h2>${t(c ? "edit_class" : "add_class")}</h2>
    <div class="field"><label>${t("subject")}</label><select class="input" id="cSub">${subs.map((s) => `<option value="${s.id}" ${s.id === v.subjectId ? "selected" : ""}>${s.icon} ${esc(s.name)}</option>`).join("")}</select></div>
    <div class="field"><label>${t("day")}</label><div class="chips" id="cDays">${WEEK.map((d) => `<div class="chip ${d === wd ? "on" : ""}" data-d="${d}">${L.wd[d]}</div>`).join("")}</div></div>
    <div class="row"><div class="field"><label>${t("from")}</label><input class="input" type="time" id="cStart" value="${v.start}"></div>
      <div class="field"><label>${t("to")}</label><input class="input" type="time" id="cEnd" value="${v.end}"></div></div>
    <div class="field"><label>${t("class_kind")}</label><div class="seg" id="cKind">${CLASS_KINDS.map(([k, e]) => `<button class="${k === kind ? "on" : ""}" data-k="${k}">${e} ${t("ck_" + k)}</button>`).join("")}</div></div>
    <div class="row"><div class="field"><label>${t("room")}</label><input class="input" id="cRoom" value="${esc(v.room)}" placeholder="${t("room_ph")}"></div>
      <div class="field"><label>${t("teacher")}</label><input class="input" id="cTeacher" value="${esc(v.teacher)}"></div></div>
    <div class="actions">${c ? `<button class="btn ghost danger" id="cDel" style="margin-inline-end:auto">${ic("trash")}${t("delete")}</button>` : ""}<button class="btn" id="cCancel">${t("cancel")}</button><button class="btn primary" id="cSave">${ic("check")}${t(c ? "save" : "add")}</button></div>`);
  $$("#cDays .chip", m).forEach((el) => (el.onclick = () => { $$("#cDays .chip", m).forEach((x) => x.classList.remove("on")); el.classList.add("on"); wd = +el.dataset.d; }));
  $$("#cKind button", m).forEach((el) => (el.onclick = () => { $$("#cKind button", m).forEach((x) => x.classList.remove("on")); el.classList.add("on"); kind = el.dataset.k; }));
  $("#cStart", m).addEventListener("change", (e) => { // keep the class length when the start moves
    const len = Math.max(30, toMin($("#cEnd", m).value) - toMin(v.start)), s0 = toMin(e.target.value) + len;
    $("#cEnd", m).value = `${pad(Math.min(23, Math.floor(s0 / 60)))}:${pad(s0 % 60)}`; v.start = e.target.value;
  });
  $("#cCancel", m).onclick = closeModal;
  if (c) $("#cDel", m).onclick = async () => { await api("delete_class", { id: c.id }); closeModal(); after(t("deleted")); };
  $("#cSave", m).onclick = async () => {
    const slot = { ...(c || {}), id: c?.id || "", subjectId: $("#cSub", m).value, weekday: wd, start: $("#cStart", m).value, end: $("#cEnd", m).value, room: $("#cRoom", m).value.trim(), kind, teacher: $("#cTeacher", m).value.trim() };
    if (toMin(slot.end) <= toMin(slot.start)) return toast(t("bad_time"), true);
    try { await api("upsert_class", { slot }); st.lastClassSubject = slot.subjectId; closeModal(); after(t("saved")); } catch (e) { toast(String(e), true); }
  };
}

/** Suspend classes from a day on: no class reminders and no attendance questions until they're back. */
function classesOffForm() {
  const oldest = pendingAttendance().pop(); // unanswered days are most likely days without classes
  const m = openModal(`<h2>${t("off_title")}</h2><p class="muted" style="margin-top:0">${t("off_hint")}</p>
    <div class="field"><label>${t("off_from")}</label><input class="input" type="date" id="offFrom" max="${todayStr()}" value="${oldest ? oldest.date : todayStr()}"></div>
    <div class="actions"><button class="btn" id="offCancel">${t("cancel")}</button><button class="btn primary" id="offOk">${ic("pause")}${t("off_ok")}</button></div>`);
  $("#offCancel", m).onclick = closeModal;
  $("#offOk", m).onclick = async () => {
    const from = $("#offFrom", m).value;
    if (!from || from > todayStr()) return toast(t("off_bad_date"), true);
    await saveSettings({ classesOff: [...(D.settings.classesOff || []).filter((b) => !b.endsWith("/")), `${from}/`] });
    closeModal();
    after(t("off_saved"));
  };
}

// ── reminder settings (shown in Settings)
/** Everything that rings or notifies, in one place: study alarms + notification settings. */
function viewAlerts() {
  return `<div class="page-head"><div><h1>${t("nav_alerts")}</h1><p>${t("alerts_sub")}</p></div></div>
    ${alarmsCard()}
    <div style="margin-top:16px">${remindersCard()}</div>`;
}

/** Tray + start-with-Windows (Settings → System). */
function systemCard() {
  const s = D.settings;
  return `<div class="card pc-only"><h3>${ic("zap")}${t("settings_system")}</h3>
    <div class="set-row"><span>${t("rm_tray")}<small class="muted rm-sub">${t("rm_tray_hint")}</small></span><div class="switch ${s.closeToTray !== false ? "on" : ""}" data-act="rmToggle" data-k="closeToTray"></div></div>
    <div class="set-row"><span>${t("rm_autostart")}<small class="muted rm-sub">${t("rm_autostart_hint")}</small></span><div class="switch" id="rmAuto" data-act="rmAutostart"></div></div>
  </div>`;
}

function remindersCard() {
  const s = D.settings, days = s.examReminderDays || [3, 1];
  const on = s.reminders !== false;
  return `<div class="card rm-card"><h3>${ic("bell")}${t("settings_reminders")}</h3>
    <div class="set-row"><span>${t(MOBILE ? "rm_on_phone" : "rm_on")}</span><div class="switch ${on ? "on" : ""}" data-act="rmToggle" data-k="reminders"></div></div>
    <div class="rm-body ${on ? "" : "off"}">
      <div class="set-row"><span>${t("rm_class")}</span><select class="input sm" id="rmLead">${[5, 10, 15, 30].map((n) => `<option value="${n}" ${n === (s.classLead || 10) ? "selected" : ""}>${t("rm_min_before", { n })}</option>`).join("")}</select></div>
      <div class="set-row"><span>${t("rm_study")}</span><div style="display:flex;gap:6px;align-items:center"><input class="input sm" type="time" id="rmStudy" value="${s.studyReminder || ""}"><button class="btn sm ghost" data-act="rmStudyOff" title="${t("bk_off")}">${ic("x")}</button></div></div>
      <div class="set-row"><span>${t("rm_prep")}</span><div style="display:flex;gap:6px;align-items:center"><input class="input sm" type="time" id="rmPrep" value="${s.prepReminder ?? "19:00"}"><button class="btn sm ghost" data-act="rmPrepOff" title="${t("bk_off")}">${ic("x")}</button></div></div>
      <div class="set-row"><span>${t("rm_nudge")}<small class="muted" style="display:block">${t("rm_nudge_sub")}</small></span><div class="switch ${s.studyNudge !== false ? "on" : ""}" data-act="rmToggle" data-k="studyNudge"></div></div>
      <div class="set-row"><span>${t("rm_study_alarm")}</span><div class="switch ${s.studyAlarm !== false ? "on" : ""}" data-act="rmToggle" data-k="studyAlarm"></div></div>
      <div class="set-row"><span>${t("al_tone")}</span><div style="display:flex;gap:6px;align-items:center"><select class="input sm" id="rmTone">${Object.keys(ALARM_TONES).map((k) => `<option value="${k}" ${k === (s.alarmTone || "bell") ? "selected" : ""}>${t("tone_" + k)}</option>`).join("")}</select>
        <button class="btn sm ghost" data-act="alTest" title="${t("al_test")}">${ic("play")}</button></div></div>
      <div class="set-row"><span>${t("al_volume")}</span><input type="range" id="rmVol" min="0.1" max="1" step="0.05" value="${s.alarmVolume ?? 0.7}" style="max-width:160px"></div>
      <div class="set-row"><span>${t("rm_exam")}</span><div class="chips">${[7, 3, 2, 1].map((n) => `<div class="chip ${days.includes(n) ? "on" : ""}" data-act="rmExamDay" data-n="${n}">${t("rm_days_" + (n <= 2 ? n : "n"), { n })}</div>`).join("")}</div></div>
    </div>
    <button class="btn sm" data-act="rmTest" style="margin-top:6px">${ic("bell")}${t("rm_test")}</button>
  </div>`;
}

Object.assign(Actions, {
  addClass: (el) => classForm(null, el?.dataset?.subject ? { subjectId: el.dataset.subject } : {}),
  editClass: (el) => { if (el.dataset.close) closeModal(); classForm(D.classes.find((c) => c.id === el.dataset.id)); },
  ttAdd: (el, e) => { // click an empty spot in a day column → new class at that hour
    const y = e.clientY - el.getBoundingClientRect().top, h = +el.dataset.h0 + Math.floor(y / HOUR_PX);
    classForm(null, { weekday: +el.dataset.wd, start: `${pad(h)}:00`, end: `${pad(h + 1)}:30` });
  },
  classesOffAsk: () => classesOffForm(),
  classesBack: async () => { // the days off stay on record, so they're never asked about
    const now = todayStr(), off = (D.settings.classesOff || []).map((b) => (b.endsWith("/") ? b + now : b));
    await saveSettings({ classesOff: off.filter((b) => { const [from, to] = b.split("/"); return from < to; }) });
    after(t("off_back_saved"));
  },
  dayTab: (el) => { st.dayTab = el.dataset.k; renderMain(false); },
  ttImgPick: async () => {
    const paths = await api("pick_paths", { kind: "image" });
    if (!paths || !paths.length) return;
    try { await api("set_timetable_image", { path: paths[0] }); st.ttImgHidden = false; after(t("saved")); } catch (e) { toast(String(e), true); }
  },
  ttImgRemove: async () => { if (await confirmBox(t("tt_image_remove_q"))) { await api("set_timetable_image", { path: "" }); after(t("deleted")); } },
  ttImgToggle: () => { st.ttImgHidden = !st.ttImgHidden; renderMain(false); },
  ttImgOpen: () => openViewer(D.timetableImage, "image", t("tt_image")),
  clsSheet: (el) => classSheet(D.classes.find((c) => c.id === el.dataset.id), el.dataset.date),
  closeTop: () => closeModal(),
  ttWeek: (el) => { const d = +el.dataset.d; st.ttWeek = d === 0 ? 0 : (st.ttWeek || 0) + d; renderMain(false); },
  attDay: async (el) => { // "I attended everything that day"
    const date = el.dataset.date;
    for (const c of classesOn(+el.dataset.wd)) if (!attOf(date, c)) await api("set_attendance", { date, slotId: c.id, value: "present" });
    after(t("att_saved"));
  },
  attSet: async (el) => {
    const v = el.dataset.v;
    if (el.closest(".cls-sheet")) closeModal();
    await api("set_attendance", { date: el.dataset.date, slotId: el.dataset.id, value: v });
    if (v === "absent") {
      const c = D.classes.find((x) => x.id === el.dataset.id);
      await refresh(); renderAll(false);
      const a = absenceState(subj(c.subjectId));
      toast(a.level ? `⚠️ ${a.msg}` : t("att_saved_absent", { n: a.n }), a.level >= 2);
    } else after(v ? t("att_saved") : t("att_cleared"));
  },
  rmToggle: async (el) => { const k = el.dataset.k; await saveSettings({ [k]: D.settings[k] === false }); el.classList.toggle("on"); if (k === "reminders") $(".rm-body")?.classList.toggle("off"); },
  rmPrepOff: async () => { await saveSettings({ prepReminder: "" }); $("#rmPrep").value = ""; },
  rmStudyOff: async () => { await saveSettings({ studyReminder: "" }); $("#rmStudy").value = ""; },
  rmExamDay: async (el) => {
    const n = +el.dataset.n, s = new Set(D.settings.examReminderDays || [3, 1]);
    s.has(n) ? s.delete(n) : s.add(n);
    await saveSettings({ examReminderDays: [...s].sort((a, b) => b - a) });
    el.classList.toggle("on");
  },
  rmAutostart: async (el) => { const on = await api("autostart_set", { enabled: !el.classList.contains("on") }); el.classList.toggle("on", on); },
  rmTest: async () => { await api("test_notification", { title: t("rm_test_title"), body: t("rm_test_body") }); toast(t("rm_test_sent")); },
});

document.addEventListener("change", async (e) => {
  if (e.target.id === "rmLead") await saveSettings({ classLead: +e.target.value });
  else if (e.target.id === "rmStudy") await saveSettings({ studyReminder: e.target.value });
  else if (e.target.id === "rmPrep") await saveSettings({ prepReminder: e.target.value });
  else if (e.target.id === "rmTone") { await saveSettings({ alarmTone: e.target.value }); Alarm.bar((D.settings.alarmVolume ?? 0.7) * 0.32); }
  else if (e.target.id === "rmVol") { await saveSettings({ alarmVolume: +e.target.value }); Alarm.bar(+e.target.value * 0.32); }
});

// fill the autostart switch once the settings page is on screen
new MutationObserver(async () => {
  const sw = $("#rmAuto");
  if (sw && !sw.dataset.ready) { sw.dataset.ready = 1; sw.classList.toggle("on", !!(await api("autostart_get"))); }
}).observe(document.getElementById("main"), { childList: true });

// keep the "now" line and live class highlight moving
setInterval(() => { if (st.view === "timetable" && !$("#modalRoot").children.length) renderMain(false); }, 60000);

if (T) {
  T.event.listen("reminders", async (e) => {
    for (const r of e.payload) toast(`${r.title}${r.body ? " — " + r.body : ""}`);
    if (e.payload.some((r) => r.kind === "attendance")) { await refresh(); if (st.view === "dashboard" || st.view === "timetable") renderMain(false); }
  });
}
