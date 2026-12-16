"use strict";
/* Skills: things learned on one's own (programming, a language…). One count-up timer per skill,
   only one running at a time, and a single track of milestones (1, 5, 10, 25… hours).
   The running state lives in the data (runningSince), so it survives a restart and syncs. */

const SK_MILES = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
const SK_PRESET_ICONS = ["💻", "🗣️", "🎨", "🎸", "📚", "🏋️", "✏️", "✍️"];
const SK_ICONS = ["💻", "🗣️", "🎨", "🎸", "🎹", "📚", "🏋️", "✏️", "✍️", "🧠", "📷", "🎬", "🧮", "🌍", "♟️", "🍳", "🎤", "🧵", "🔧", "🚀", "🎯", "🧘", "⚽", "🕌"];

const Skills = {
  sel: "",     // the skill shown on the page
  timer: 0,

  list: () => D.skills || [],
  sessions: () => D.skillSessions || [],
  get: (id) => (D.skills || []).find((s) => s.id === id),
  running: () => (D.skills || []).find((s) => s.runningSince > 0),
  current() {
    const l = this.list();
    return l.find((s) => s.id === this.sel) || this.running() || l[0];
  },

  /** Minutes on the clock right now for a running skill (0 when stopped). */
  liveMin: (s) => (s?.runningSince ? Math.max(0, Date.now() - s.runningSince) / 60000 : 0),

  stats(s) {
    const mine = this.sessions().filter((x) => x.skillId === s.id);
    const day0 = new Date(new Date().toDateString()).getTime();
    const wk = new Date(day0);
    wk.setDate(wk.getDate() - ((wk.getDay() + 1) % 7)); // the week starts on Saturday
    const live = this.liveMin(s);
    let total = live, today = live, week = live, recent = 0;
    const days = new Set(), since14 = day0 - 13 * 864e5;
    for (const x of mine) {
      total += x.minutes;
      if (x.start >= day0) today += x.minutes;
      if (x.start >= wk.getTime()) week += x.minutes;
      if (x.start >= since14) recent += x.minutes;
      days.add(new Date(x.start).toDateString());
    }
    if (live) days.add(new Date().toDateString());
    // pace: minutes a day over the last two weeks (or since the skill was added, if newer)
    const span = Math.max(1, Math.min(14, Math.ceil((Date.now() - Math.min(s.created || Date.now(), ...mine.map((x) => x.start))) / 864e5)));
    return { total, today, week, days: days.size, pace: (recent + live) / span, count: mine.length };
  },

  /** Where the student is on the milestone track. */
  miles(totalMin) {
    const h = totalMin / 60;
    const next = SK_MILES.findIndex((m) => h < m);
    if (next < 0) return { h, done: true, i: SK_MILES.length };
    const prev = next ? SK_MILES[next - 1] : 0;
    return { h, i: next, prev, next: SK_MILES[next], frac: (h - prev) / (SK_MILES[next] - prev) };
  },

  // ── timer
  boot() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
  },
  tick() {
    if (!D) return;
    const r = this.running();
    const pill = $("#skillPill");
    if (pill) {
      pill.classList.toggle("show", !!r);
      if (r) {
        $(".sp-i", pill).textContent = r.icon || "⏱️";
        $(".sp-t", pill).textContent = clock(this.liveMin(r) * 60000);
        pill.style.setProperty("--c", r.color || "var(--accent)");
        pill.title = r.name;
      }
    }
    if (r) this.checkMilestone(r);
    if (st.view === "skills") this.paint();
  },

  /** Cheap per-second update of the page (no re-render). */
  paint() {
    const s = this.current();
    if (!s || !$("#skHero")) return;
    const live = this.liveMin(s);
    const S = this.stats(s);
    const big = $("#skTime");
    if (s.runningSince) {
      big.textContent = clock(live * 60000);
      // the arc fills once an hour, the dot goes round once a minute
      const ms = live * 60000;
      $("#skArc").style.strokeDashoffset = SK_C * (1 - (ms % 3600000) / 3600000);
      $("#skDot").style.transform = `rotate(${(ms % 60000) / 60000 * 360}deg)`;
    }
    $("#skToday").textContent = fmtMin(Math.round(S.today));
    $("#skWeek").textContent = fmtMin(Math.round(S.week));
    $("#skDays").textContent = S.days;
    $("#skTotal") && ($("#skTotal").textContent = hoursText(S.total));
    const m = this.miles(S.total);
    const tr = $("#skTrack");
    if (tr && !m.done && +tr.dataset.i === m.i) {
      $(".sk-fill", tr).style.width = trackPct(m) + "%";
      $("#skNext").innerHTML = S.total < 1 && !s.runningSince ? `<b>${t("sk_first")}</b>` : nextText(m, S);
    } else if (tr && +tr.dataset.i !== m.i) renderMain(false); // a milestone was just passed
  },

  async start(id) {
    const other = this.running();
    if (other && other.id === id) return;
    // the other one ran for hours: let the student correct it before it is saved
    if (other && this.liveMin(other) > 4 * 60) {
      const minutes = await this.askLong(this.liveMin(other));
      if (minutes === undefined) return;
      await api("skill_stop", { id: other.id, minutes });
    }
    await api("skill_start", { id });
    this.sel = id;
    await refresh();
    if (other) toast(t("sk_switched", { s: other.name }));
    Sound.toggle?.();
    renderAll(false);
  },

  async stop(id) {
    const s = this.get(id);
    if (!s?.runningSince) return;
    const live = this.liveMin(s);
    let minutes = null;
    if (live > 4 * 60) {
      minutes = await this.askLong(live);
      if (minutes === undefined) return; // closed: keep it running
    }
    const x = await api("skill_stop", { id, minutes });
    await refresh();
    if (x) toast(t("sk_saved", { m: fmtMin(Math.round(x.minutes)), s: s.name }));
    else toast(t("sk_short"));
    this.checkMilestone(this.get(id));
    renderAll(false);
  },

  /** The timer ran for hours: count it all, or enter the real time. Resolves minutes / null (all) / undefined (closed). */
  askLong(live) {
    return new Promise((res) => {
      let done = false;
      const fin = (v) => { if (done) return; done = true; closeModal(); res(v); };
      const h = Math.floor(live / 60), mm = Math.floor(live % 60);
      const m = openModal(`<div class="sk-long"><div class="sk-long-ic">⏰</div>
        <h2>${t("sk_long_t", { t: fmtMin(Math.floor(live)) })}</h2><p class="muted">${t("sk_long_b")}</p>
        <div class="row"><div class="field"><label>${t("sk_hours")}</label><input class="input" type="number" min="0" max="24" id="lgH" value="${Math.min(h, 2)}"></div>
        <div class="field"><label>${t("sk_minutes")}</label><input class="input" type="number" min="0" max="59" id="lgM" value="${h >= 2 ? 0 : mm}"></div></div>
        <div class="actions"><button class="btn" id="lgAll">${t("sk_keep_all")}</button><button class="btn primary" id="lgSave">${ic("check")}${t("save")}</button></div></div>`);
      $("#lgAll", m).onclick = () => fin(null);
      $("#lgSave", m).onclick = () => fin(Math.max(0, (+$("#lgH", m).value || 0) * 60 + (+$("#lgM", m).value || 0)));
      // closing the window by clicking outside leaves the timer running
      const back = m.parentElement;
      new MutationObserver((_, o) => { if (!back.isConnected || back.classList.contains("closing")) { o.disconnect(); fin(undefined); } }).observe(back.parentElement, { childList: true, subtree: true, attributes: true });
    });
  },

  /** Celebrate once when a milestone is passed (remembered per skill on this device). */
  checkMilestone(s) {
    if (!s) return;
    const key = "muthakir-skill-miles";
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(key) || "{}"); } catch {}
    const h = this.stats(s).total / 60;
    const reached = SK_MILES.filter((m) => h >= m).pop() || 0;
    if (!(s.id in seen)) { seen[s.id] = reached; localStorage.setItem(key, JSON.stringify(seen)); return; } // first look: no party for old time
    if (reached > seen[s.id]) {
      seen[s.id] = reached;
      localStorage.setItem(key, JSON.stringify(seen));
      confetti();
      toast(reached >= 10000 ? t("sk_all_done") : t("sk_reached", { h: reached === 1 && skAr() ? "أول ساعة" : skHours(reached), s: s.name }));
      Sound.done?.();
    }
  },
};

const SK_C = 2 * Math.PI * 128;
const skAr = () => D?.settings.lang !== "en";
/** "ساعة / ساعتين / 5 ساعات / 25 ساعة" — Arabic counts change the word. */
const skHours = (n) => (!skAr() ? `${n.toLocaleString("en")} h` : n === 1 ? "ساعة" : n === 2 ? "ساعتين" : n <= 10 ? `${n} ساعات` : `${n.toLocaleString("en")} ساعة`);
const skDays = (n) => (!skAr() ? `${n} days` : n === 2 ? "يومين" : n <= 10 ? `${n} أيام` : `${n} يوم`);
const clock = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};
/** "37س 12د" for totals, whole hours once it gets big. */
const hoursText = (min) => (min >= 6000 ? `${Math.floor(min / 60).toLocaleString("en")}${t("h")}` : fmtMin(Math.round(min)));
const trackPct = (m) => {
  const w = trackWindow(m.i);
  const at = w.indexOf(m.next);
  return Math.min(100, ((at - 1 + m.frac) / (w.length - 1)) * 100);
};
/** Five stops around where the student is: the one just passed, the next, and what follows. */
function trackWindow(i) {
  const all = [0, ...SK_MILES];
  const from = Math.min(i, all.length - 5); // all[i] is the stop just passed
  return all.slice(from, from + 5);
}
function nextText(m, S) {
  const left = (m.next - m.h) * 60;
  let eta = "";
  if (S.pace >= 1) {
    const d = Math.ceil(left / S.pace);
    eta = d <= 1 ? t("sk_eta_today") : t("sk_eta", { d: skDays(d) });
  }
  return `<b>${t("sk_next", { t: fmtMin(Math.ceil(left)), h: m.next === 1 && skAr() ? "أول ساعة" : skHours(m.next) })}</b>${eta ? `<span>${eta}</span>` : ""}`;
}

// ── the page
function viewSkills() {
  const list = Skills.list();
  const head = `<div class="page-head"><div><h1>${t("nav_skills")}</h1><p>${t("sk_sub")}</p></div></div>`;
  if (!list.length) return head + skillsEmpty();
  const s = Skills.current();
  Skills.sel = s.id;
  const S = Skills.stats(s);
  const m = Skills.miles(S.total);
  const on = !!s.runningSince;
  const col = s.color || "var(--accent)";
  const w = m.done ? [] : trackWindow(m.i);
  return `${head}
  <div class="sk-tabs">${list.map((x) => `<button class="sk-tab ${x.id === s.id ? "on" : ""} ${x.runningSince ? "live" : ""}" data-act="skSel" data-id="${x.id}" style="--c:${x.color}"><span>${x.icon}</span>${esc(x.name)}${x.runningSince ? `<i class="sk-live-dot"></i>` : ""}</button>`).join("")}
    <button class="sk-tab add" data-act="skNew" title="${t("sk_new")}">${ic("plus")}</button></div>
  <div class="card sk-hero ${on ? "on" : ""}" id="skHero" style="--c:${col}">
    <div class="sk-glow"></div>
    <button class="btn icon sm ghost sk-more" data-act="skMenu" data-id="${s.id}" title="…">⋯</button>
    <div class="sk-ring">
      <svg viewBox="0 0 300 300"><circle cx="150" cy="150" r="128" class="sk-ring-bg"/>
        <circle id="skArc" cx="150" cy="150" r="128" class="sk-ring-arc" style="opacity:${on || (!m.done && m.frac > 0.004) || m.done ? 1 : 0}" stroke-dasharray="${SK_C}" stroke-dashoffset="${on ? SK_C * (1 - (Skills.liveMin(s) % 60) / 60) : SK_C * (1 - (m.done ? 1 : m.frac))}"/></svg>
      <div class="sk-dot-wrap" id="skDot"><i></i></div>
      <div class="sk-center">
        <div class="sk-emoji">${s.icon}</div>
        <div class="sk-name">${esc(s.name)}</div>
        ${on ? `<div class="sk-time" id="skTime">${clock(Skills.liveMin(s) * 60000)}</div><div class="sk-state"><i></i>${t("sk_running")}</div>`
          : `<div class="sk-time idle" id="skTotal">${hoursText(S.total)}</div><div class="sk-state idle">${t("sk_idle")}</div>`}
      </div>
    </div>
    <button class="sk-go ${on ? "stop" : ""}" data-act="${on ? "skStop" : "skStart"}" data-id="${s.id}">${on ? ic("stop") + t("sk_stop") : ic("play") + t("sk_start")}</button>
    <div class="sk-stats">
      <div><b id="skToday">${fmtMin(Math.round(S.today))}</b><span>${t("sk_today")}</span></div>
      <div><b id="skWeek">${fmtMin(Math.round(S.week))}</b><span>${t("sk_week")}</span></div>
      <div><b id="skDays">${S.days}</b><span>${t("sk_days")}</span></div>
    </div>
    ${m.done ? `<div class="sk-master">${t("sk_all_done")}</div>` : `
    <div class="sk-track" id="skTrack" data-i="${m.i}">
      <div class="sk-rail"><div class="sk-fill" style="width:${trackPct(m)}%"></div></div>
      ${w.map((v, k) => `<div class="sk-stop ${m.h >= v ? "done" : ""} ${v === m.next ? "next" : ""}" style="--x:${(k / (w.length - 1)) * 100}%">
        <i>${m.h >= v && v ? ic("check") : ""}</i><span>${v ? v.toLocaleString("en") : "0"}</span></div>`).join("")}
    </div>
    <div class="sk-next" id="skNext">${S.total < 1 && !on ? `<b>${t("sk_first")}</b>` : nextText(m, S)}</div>`}
  </div>`;
}

function skillsEmpty() {
  const names = t("sk_presets").split("|");
  return `<div class="card sk-empty">
    <div class="sk-empty-art"><span>🌱</span></div>
    <h2>${t("sk_empty_t")}</h2><p class="muted">${t("sk_empty_b")}</p>
    <div class="sk-presets">${names.map((n, i) => `<button class="sk-preset" data-act="skQuick" data-n="${esc(n)}" data-i="${SK_PRESET_ICONS[i]}" style="--i:${i}"><span>${SK_PRESET_ICONS[i]}</span>${esc(n)}</button>`).join("")}
      <button class="sk-preset other" data-act="skNew" style="--i:${names.length}">${ic("plus")}${t("sk_custom")}</button></div>
  </div>`;
}

function skillForm(s) {
  const n = Skills.list().length;
  const v = s || { name: "", color: COLORS[n % COLORS.length], icon: SK_ICONS[n % SK_ICONS.length] };
  const m = openModal(`<h2>${t(s ? "sk_edit" : "sk_new")}</h2>
    <div class="field"><label>${t("sk_name")}</label><input class="input" id="skN" value="${esc(v.name)}" placeholder="${t("sk_name_ph")}"></div>
    <div class="field"><label>${t("color")}</label><div class="swatches">${COLORS.map((c) => `<div class="swatch ${c === v.color ? "on" : ""}" data-c="${c}" style="background:${c}"></div>`).join("")}</div></div>
    <div class="field"><label>${t("icon")}</label><div class="emojis">${SK_ICONS.map((e) => `<div class="emoji ${e === v.icon ? "on" : ""}">${e}</div>`).join("")}</div></div>
    <div class="actions"><button class="btn" id="skC">${t("cancel")}</button><button class="btn primary" id="skS">${ic("check")}${t(s ? "save" : "add")}</button></div>`);
  let color = v.color, icon = v.icon;
  $$(".swatch", m).forEach((el) => (el.onclick = () => { $$(".swatch", m).forEach((x) => x.classList.remove("on")); el.classList.add("on"); color = el.dataset.c; }));
  $$(".emoji", m).forEach((el) => (el.onclick = () => { $$(".emoji", m).forEach((x) => x.classList.remove("on")); el.classList.add("on"); icon = el.textContent; }));
  $("#skC", m).onclick = closeModal;
  const submit = async () => {
    const name = $("#skN", m).value.trim();
    if (!name) return $("#skN", m).focus();
    const saved = await api("upsert_skill", { skill: { id: s?.id || "", name, color, icon, created: 0, runningSince: 0 } });
    closeModal();
    Skills.sel = saved.id;
    await refresh();
    renderAll(false);
  };
  $("#skS", m).onclick = submit;
  m.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
}

function skillMenu(id) {
  const s = Skills.get(id);
  if (!s) return;
  const row = (act, icon, label, cls = "") => `<button class="me-row ${cls}" data-k="${act}">${ic(icon)}<span>${label}</span></button>`;
  const m = openModal(`<div class="sk-menu-head"><span>${s.icon}</span><b>${esc(s.name)}</b></div>
    ${row("time", "clock", t("sk_add_time"))}${row("log", "calendar", t("sk_log"))}${row("edit", "edit", t("sk_edit"))}${row("del", "trash", t("sk_delete"), "danger")}`, "me-menu sk-menu");
  $$(".me-row", m).forEach((b) => (b.onclick = async () => {
    closeModal();
    const k = b.dataset.k;
    if (k === "edit") skillForm(s);
    if (k === "time") skillAddTime(s);
    if (k === "log") skillLog(s);
    if (k === "del" && (await confirmBox(t("sk_delete_q"), s.name))) {
      await api("delete_skill", { id });
      Skills.sel = "";
      after(t("deleted"));
    }
  }));
}

function skillAddTime(s) {
  const m = openModal(`<h2>${s.icon} ${t("sk_add_time")}</h2><p class="muted">${t("sk_add_time_b")}</p>
    <div class="row"><div class="field"><label>${t("sk_hours")}</label><input class="input" type="number" min="0" max="24" id="atH" value="1"></div>
    <div class="field"><label>${t("sk_minutes")}</label><input class="input" type="number" min="0" max="59" step="5" id="atM" value="0"></div></div>
    <div class="field"><label>${t("sk_date")}</label><input class="input" type="date" id="atD" value="${todayStr()}" max="${todayStr()}"></div>
    <div class="actions"><button class="btn" id="atC">${t("cancel")}</button><button class="btn primary" id="atS">${ic("check")}${t("add")}</button></div>`);
  $("#atC", m).onclick = closeModal;
  $("#atS", m).onclick = async () => {
    const min = (+$("#atH", m).value || 0) * 60 + (+$("#atM", m).value || 0);
    if (min <= 0 || min > 1440) return $("#atH", m).focus();
    const d = parseAt($("#atD", m).value) || new Date();
    const start = d.toDateString() === new Date().toDateString() ? Date.now() - min * 60000 : d.getTime() + 12 * 3600000;
    await api("add_skill_time", { skillId: s.id, start, minutes: min });
    closeModal();
    await after(t("sk_saved", { m: fmtMin(min), s: s.name }));
    Skills.checkMilestone(Skills.get(s.id));
  };
}

function skillLog(s) {
  const rows = Skills.sessions().filter((x) => x.skillId === s.id).sort((a, b) => b.start - a.start);
  const m = openModal(`<h2>${s.icon} ${t("sk_log")}</h2>
    <div class="sk-log">${rows.map((x) => `<div class="fl" data-id="${x.id}"><span class="dot" style="background:${s.color}"></span><span class="grow">${fmt(new Date(x.start), { weekday: "short", day: "numeric", month: "short" })}</span><span class="muted">${fmt(new Date(x.start), { hour: "2-digit", minute: "2-digit" })}</span><b>${fmtMin(Math.round(x.minutes))}</b><button class="btn icon sm ghost danger" data-del="${x.id}">${ic("trash")}</button></div>`).join("") || `<p class="muted" style="text-align:center;padding:20px">${t("sk_log_empty")}</p>`}</div>
    <div class="actions"><button class="btn" id="lgX">${t("close")}</button></div>`, "sk-log-modal");
  $("#lgX", m).onclick = closeModal;
  $$("[data-del]", m).forEach((b) => (b.onclick = async () => {
    await api("delete_skill_session", { id: b.dataset.del });
    b.closest(".fl").remove();
    await refresh();
    renderAll(false);
  }));
}

Object.assign(Actions, {
  skSel: (el) => { Skills.sel = el.dataset.id; renderMain(false); },
  skNew: () => skillForm(),
  skQuick: async (el) => {
    const saved = await api("upsert_skill", { skill: { id: "", name: el.dataset.n, icon: el.dataset.i, color: COLORS[Skills.list().length % COLORS.length], created: 0, runningSince: 0 } });
    Skills.sel = saved.id;
    await refresh();
    renderAll(true);
  },
  skStart: (el) => Skills.start(el.dataset.id),
  skStop: (el) => Skills.stop(el.dataset.id),
  skMenu: (el) => skillMenu(el.dataset.id),
  openSkills: () => { const r = Skills.running(); if (r) Skills.sel = r.id; st.view = "skills"; renderAll(true); },
});
