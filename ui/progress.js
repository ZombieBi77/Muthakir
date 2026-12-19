"use strict";
/* "Where was I?" — remembers where the student stopped in every file, counts the time
   actually spent reading, and offers to continue from the same place. */

const albumLabel = (name) => name.replace(/\.[^.]+$/, "").replace(/\s*\(\d+\)$/, "").trim();
/** Key of the album a photo belongs to (photos posted together share one position). */
const albumKey = (ownerId, name) => `alb:${ownerId}|${albumLabel(name)}`;
const fmtClock = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? h + ":" + pad(m) : m}:${pad(s % 60)}`; };

/** A file with where it lives: { f, subject, lecture }. */
function fileOwner(fileId) {
  for (const l of D.lectures) { const f = l.files.find((x) => x.id === fileId); if (f) return { f, lecture: l, subject: subj(l.subjectId) }; }
  for (const s of D.subjects) { const f = (s.files || []).find((x) => x.id === fileId); if (f) return { f, lecture: null, subject: s }; }
  return linkOwner(fileId); // a YouTube link
}

const Prog = {
  get(key) { return (D.progress || {})[key] || null; },
  /** Progress of a file; photos use their album's. */
  of(f, ownerId) {
    if (f.kind === "image") return this.get(albumKey(ownerId || fileOwner(f.id)?.lecture?.id || fileOwner(f.id)?.subject?.id, f.name));
    return this.get(f.id) || (D.reading && D.reading[f.id] ? { pos: D.reading[f.id], total: 0 } : null);
  },
  _save: {},
  set(key, pos, total, extra = {}) {
    D.progress ||= {};
    D.progress[key] = { ...(D.progress[key] || {}), pos, total, updated: Date.now(), ...extra };
    clearTimeout(this._save[key]); // page turns come fast: one small write when they settle
    this._save[key] = setTimeout(() => api("set_progress", { key, pos, total, done: extra.done ?? null, asked: extra.asked ?? null }).catch(() => {}), extra.done !== undefined || extra.asked !== undefined ? 0 : 900);
  },
  pct(p) { return !p ? 0 : p.done ? 100 : p.total ? Math.min(100, Math.round(p.pos / p.total * 100)) : 0; },
  /** Short status of a file for lists: "صفحة 23 من 80", "خلصته ✓", … */
  label(f, p = this.of(f)) {
    if (!p) return "";
    if (p.done) return t("finished");
    if (f.kind === "video") return t("vid_at", { t: fmtClock(p.pos) });
    if (f.kind === "image") return t("photo_of", { a: p.pos, b: p.total });
    if (!p.total) return t("page_n", { n: p.pos });
    if (p.total === 100 && /\.(docx?|rtf)$/i.test(f.name)) return `${Math.round(p.pos)}%`; // the built-in Word reader scrolls, so it keeps a percentage
    return t(/\.(pptx?|ppsx?)$/i.test(f.name) ? "slide_of" : "pg_of", { a: Math.round(p.pos), b: p.total });
  },
  /** Small bar + text shown beside a file. */
  html(f, ownerId) {
    const p = this.of(f, ownerId);
    if (!p) return `<span class="rpg none">${t("not_opened")}</span>`;
    return `<span class="rpg ${p.done ? "done" : ""}"><i><b style="width:${this.pct(p)}%"></b></i>${this.label(f, p)}</span>`;
  },
  /** The files the student was reading most recently (unfinished first is not needed: newest wins). */
  recent(n, subjectId) {
    const out = [];
    for (const [key, p] of Object.entries(D.progress || {})) {
      if (p.done) continue;
      if (key.startsWith("alb:")) {
        if (p.pos >= p.total) continue; // looked through to the end
        const [ownerId, label] = key.slice(4).split("|");
        const lecture = D.lectures.find((l) => l.id === ownerId) || null;
        const subject = lecture ? subj(lecture.subjectId) : subj(ownerId);
        const imgs = ((lecture || subject)?.files || []).filter((x) => x.kind === "image" && albumLabel(x.name) === label);
        const f = imgs[Math.min(imgs.length, Math.max(1, p.pos)) - 1];
        if (f && subject && (!subjectId || subject.id === subjectId) && !isArchived(subject)) out.push({ f, lecture, subject, p, album: label });
        continue;
      }
      const o = fileOwner(key);
      if (o && o.subject && (!subjectId || o.subject.id === subjectId) && !isArchived(o.subject)) out.push({ ...o, p });
    }
    return out.sort((a, b) => b.p.updated - a.p.updated).slice(0, n);
  },
  /** Reached the end → ask once whether it is finished. */
  askDone(f) {
    const p = this.get(f.id);
    if (!p || p.done || p.asked || !p.total || p.pos < p.total) return;
    const o = fileOwner(f.id);
    const m = openModal(`<div style="text-align:center"><div style="font-size:46px">🎉</div><h2>${t("done_q", { n: esc(f.name.replace(/\.[^.]+$/, "")) })}</h2>
      <p class="muted">${t("done_q_sub")}</p>
      <div class="actions" style="justify-content:center"><button class="btn" id="dqNo">${t("done_no")}</button><button class="btn primary" id="dqYes">${ic("check")}${t("done_yes")}</button></div></div>`);
    $("#dqNo", m).onclick = () => { closeModal(); this.set(f.id, p.pos, p.total, { asked: true }); };
    $("#dqYes", m).onclick = async () => {
      closeModal();
      this.set(f.id, p.total, p.total, { done: true, asked: true });
      // a lecture whose files are all finished becomes "mastered"
      const l = o?.lecture;
      if (l && l.status !== "mastered" && l.files.filter((x) => x.kind !== "image").every((x) => (x.id === f.id) || this.get(x.id)?.done)) {
        await api("upsert_lecture", { lecture: { ...l, status: "mastered", done: true } });
        await refresh();
      }
      confetti(); Sound.done();
      renderAll(false);
    };
  },
};

/** Counts reading time only while the student is really there: the app in front and some
    movement in the last two minutes. Saved as a "read" session of the subject. */
const IDLE_MS = 180000;      // no sign of life this long = the student left the desk
const IDLE_VIDEO_MS = 2400000; // a playing lecture video may run 40 min without a touch
const ReadTimer = {
  cur: null,
  start(fileId) {
    this.stop();
    const o = fileOwner(fileId);
    if (!o || !o.subject) return;
    // opening a lecture's file means it is no longer "not started"
    if (o.lecture && (o.lecture.status || "new") === "new") {
      o.lecture.status = "studying";
      api("upsert_lecture", { lecture: { ...o.lecture } }).then(() => renderSidebar()).catch(() => {});
    }
    // secs: kept time; pend: time since the last sign of life, kept only if the student was really there
    this.cur = { fileId, subjectId: o.subject.id, lectureId: o.lecture?.id || "", t0: Date.now(), secs: 0, pend: 0, last: Date.now(), playAt: 0, paused: false, idle: false, from: 0, to: 0 };
    this.tick = setInterval(() => {
      const c = this.cur;
      if (!c) return;
      const playing = Date.now() - c.playAt < 3000;
      if (!c.idle && Date.now() - c.last > (playing ? IDLE_VIDEO_MS : IDLE_MS)) { c.idle = true; c.lost = c.pend; c.pend = 0; } // away: drop the empty minutes
      if (c.paused || c.idle || c.held || document.hidden || !document.hasFocus()) return this.paint();
      if (Focus.phase === "study" && !Focus.paused && Focus.subjectId === c.subjectId) return this.paint(); // the focus timer already counts this
      c.pend++;
      this.paint();
    }, 1000);
    this.paint();
  },
  /** Any sign of life (scroll, key, page turn); `pos` records the pages covered. */
  touch(pos) {
    const c = this.cur;
    if (!c) return;
    c.last = Date.now();
    c.secs += c.pend; c.pend = 0;
    if (c.idle) { c.idle = false; this.welcomeBack(c); }
    if (pos) { c.from = c.from ? Math.min(c.from, pos) : pos; c.to = Math.max(c.to, pos); }
  },
  /** A video that can't play here (blocked by its owner) counts nothing. */
  hold(on) {
    const c = this.cur;
    if (!c || c.held === on) return;
    c.held = on;
    if (on) c.pend = 0;
    this.paint();
  },
  /** A playing video counts as being there, up to IDLE_VIDEO_MS. */
  playing() { if (this.cur) this.cur.playAt = Date.now(); },
  toggle() {
    const c = this.cur;
    if (!c) return;
    c.paused = !c.paused;
    if (!c.paused) { c.last = Date.now(); c.idle = false; }
    toast(t(c.paused ? "rt_paused_toast" : "rt_resumed_toast"));
    this.paint();
  },
  welcomeBack(c) {
    const lost = c.lost || 0;
    c.lost = 0;
    if (lost < 60) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<span class="dot"></span>${esc(t("rt_back", { m: Math.round(lost / 60) }))}<button class="btn sm ghost">${t("rt_count_it")}</button>`;
    $("button", el).onclick = () => { if (this.cur === c) c.secs += lost; el.remove(); this.paint(); };
    $("#toasts").appendChild(el);
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, 7000);
  },
  /** Small clock + pause button for the viewer bars. */
  chipHTML() {
    return `<div class="rt-chip" id="rtChip"><button data-act="rtToggle" id="rtBtn">${ic("pause")}</button><span id="rtTime">0:00</span><small id="rtState"></small></div>`;
  },
  paint() {
    const c = this.cur, chip = $("#rtChip");
    if (!c || !chip) return;
    const state = c.paused || c.held ? "paused" : c.idle ? "idle" : "";
    chip.className = "rt-chip " + state;
    $("#rtTime").textContent = fmtClock(c.secs + c.pend);
    $("#rtState").textContent = state ? t("rt_" + state) : "";
    const b = $("#rtBtn");
    b.innerHTML = c.paused ? ic("play") : ic("pause");
    b.title = t(c.paused ? "rt_resume" : "rt_pause");
  },
  async stop() {
    const c = this.cur;
    this.cur = null;
    clearInterval(this.tick);
    if (!c) return;
    if (!c.idle && !c.paused && !c.held) c.secs += c.pend; // closing the file is a sign of life
    if (c.secs < 60) return; // under a minute is a peek, not reading
    const minutes = Math.round(c.secs / 6) / 10;
    try {
      await api("add_focus", { session: { id: "", subjectId: c.subjectId, lectureId: c.lectureId, start: c.t0, minutes, kind: "read", fileId: c.fileId, from: Math.round(c.from), to: Math.round(c.to) } });
      D.focus.push({ subjectId: c.subjectId, lectureId: c.lectureId, start: c.t0, minutes, kind: "read", fileId: c.fileId, from: c.from, to: c.to });
      Focus.week = null;
    } catch {}
  },
};
Object.assign(Actions, { rtToggle: () => ReadTimer.toggle() });
["mousemove", "keydown", "wheel", "pointerdown"].forEach((ev) => document.addEventListener(ev, () => ReadTimer.touch(), { capture: true, passive: true }));

// ── "continue" in three places: home, inside a subject, and the "my day" card
function resumeChip(o, compact) {
  const { f, p, lecture } = o;
  const title = o.album || f.name.replace(/\.[^.]+$/, ""); // an album is named after the set, not one photo
  return `<div class="resume ${compact ? "compact" : ""}" data-act="resumeFile" data-id="${f.id}">
    <span class="resume-ic" style="background:${EXT_COLORS[f.kind] || EXT_COLORS.other}">${ic(f.kind === "video" ? "play" : f.kind === "image" ? "image" : "file")}</span>
    <div class="resume-t"><b title="${esc(title)}">${esc(title)}</b>
      <span class="muted">${compact ? "" : `${o.subject.icon} ${esc(o.subject.name)}${lecture ? " · " + lecture.number + ". " + esc(lecture.title) : ""} · `}${Prog.label(f, p)}</span>
      <i class="resume-bar"><b style="width:${Prog.pct(p)}%"></b></i></div>
    <span class="btn sm primary">${ic("play")}${t("resume")}</span></div>`;
}
/** Home: the last files the student was reading. */
function continueCard() {
  const list = Prog.recent(3);
  if (!list.length) return "";
  return `<div class="card" style="margin-top:16px"><div class="section-title" style="margin-top:0">${ic("book")}${t("resume_title")}</div>${list.map((o) => resumeChip(o)).join("")}</div>`;
}
/** Inside a subject: the last file opened there. */
function resumeBanner(s) {
  const o = Prog.recent(1, s.id)[0];
  return o ? `<div class="resume-banner"><span class="muted">${t("was_reading")}</span>${resumeChip(o, true)}</div>` : "";
}

Object.assign(Actions, {
  resumeFile: (el) => { const o = fileOwner(el.dataset.id); if (o) o.f.linkId ? VideoView.open(o.f) : openViewer(o.f.path, o.f.kind, o.f.name); },
  toggleOffice: async (el) => { await saveSettings({ officeConvert: D.settings.officeConvert === false }); el.classList.toggle("on"); },
});
