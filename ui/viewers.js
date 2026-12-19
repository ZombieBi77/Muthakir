"use strict";
/* Everything opens inside the app: Word, PowerPoint and video get their own viewers here
   (PDF has reader.js, photos the image viewer in app.js). Each one remembers where the
   student stopped and counts the reading time. */

const baseOpenViewer = openViewer;
// eslint-disable-next-line no-global-assign
openViewer = function (path, kind, name, page, q) {
  const file = allFiles().find((f) => f.path === path);
  if (!file) return baseOpenViewer(path, kind, name, page, q);
  if (/\.(docx?|rtf|pptx?|ppsx?)$/i.test(name)) return openOffice(file);
  if (kind === "video") return VideoView.open(file, page || null); // page = second, when coming from a note in the search
  return baseOpenViewer(path, kind, name, page, q); // PDF reader / photo viewer
};

/** Word / PowerPoint: an exact PDF through Office when it is installed, else our own viewer. */
async function openOffice(file) {
  const busy = document.createElement("div");
  busy.className = "prep-busy";
  busy.innerHTML = `<div class="spinner"></div><b>${t("preparing")}</b><span class="muted">${esc(file.name)}</span>`;
  document.body.appendChild(busy);
  const done = () => busy.remove();
  try {
    if (D.settings.officeConvert !== false) {
      try {
        const pdf = await api("office_to_pdf", { fileId: file.id, path: file.path });
        done();
        return Reader.open({ id: file.id, path: pdf, name: file.name }); // same id → same notes and position
      } catch { /* no Office here: use the built-in viewer */ }
    }
    if (/\.docx$/i.test(file.name)) { const html = await api("docx_html", { fileId: file.id, path: file.path }); done(); return DocView.open(file, html); }
    if (/\.(pptx|ppsx)$/i.test(file.name)) { const deck = await api("pptx_deck", { fileId: file.id, path: file.path }); done(); return SlideView.open(file, deck); }
    throw new Error(t("old_office"));
  } catch (e) {
    done();
    toast(String(e.message || e), true);
    api("open_file", { path: file.path }).catch(() => {}); // last resort: the program installed on the PC
  }
}

/** Shared frame of the full-screen viewers. */
function viewerShell(id, file, extra, body) {
  $("#" + id)?.remove();
  const el = document.createElement("div");
  el.id = id;
  el.className = "fv";
  el.innerHTML = `<div class="fv-bar" data-tauri-drag-region><span class="fv-ic">${ic("file")}</span><b class="fv-name" title="${esc(file.name)}">${esc(file.name)}</b><span class="fv-pos muted" id="${id}Pos"></span>
      <span style="flex:1"></span>${ReadTimer.chipHTML()}${extra}
      ${file.linkId ? `<button class="btn sm ghost" data-act="ytExternal" data-url="${esc(file.path)}">${ic("external")}${t("yt_open")}</button>` : `<button class="btn sm ghost" data-act="openExternal" data-path="${esc(file.path)}">${ic("external")}${t("open_original")}</button>`}
      <button class="btn icon sm" data-fv-close>${ic("x")}</button>${winBtns()}</div>${body}`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("on"));
  return el;
}
function closeViewer(el, file) {
  ReadTimer.stop();
  el.classList.remove("on");
  setTimeout(() => el.remove(), 250);
  renderAll(false);
  Prog.askDone(file);
}

// ── Word, built-in
const DocView = {
  open(file, html) {
    const el = viewerShell("docview", file, "", `<div class="doc-scroll" id="docScroll"><article class="doc-page" id="docPage">${html}</article></div>`);
    $$("img[data-src]", el).forEach((img) => (img.src = fileSrc(img.dataset.src)));
    const sc = $("#docScroll", el), pos = $("#docviewPos", el);
    const pct = () => { const max = sc.scrollHeight - sc.clientHeight; return max <= 4 ? 100 : Math.min(100, Math.round(sc.scrollTop / max * 100)); };
    const saved = Prog.get(file.id);
    // pictures change the height as they load: restore once things settle
    setTimeout(() => { if (saved && saved.total === 100 && !saved.done) sc.scrollTop = (sc.scrollHeight - sc.clientHeight) * saved.pos / 100; pos.textContent = pct() + "%"; }, 350);
    sc.addEventListener("scroll", () => { const p = pct(); pos.textContent = p + "%"; Prog.set(file.id, p, 100); ReadTimer.touch(p); });
    this.key = (e) => { if (e.key === "Escape" && document.body.contains(el) && !$("#modalRoot").children.length) { e.stopPropagation(); this.close(el, file); } };
    document.addEventListener("keydown", this.key, true);
    $("[data-fv-close]", el).onclick = () => this.close(el, file);
    ReadTimer.start(file.id);
  },
  close(el, file) { document.removeEventListener("keydown", this.key, true); closeViewer(el, file); },
};

// ── PowerPoint, built-in
const isDark = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return false; const n = parseInt(m[1], 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 140; };
function slideHTML(s, deck) {
  const ink = isDark(s.bg) || s.bgImage ? (isDark(s.bg) ? "#f5f6fa" : "#1b1e2e") : "#1b1e2e";
  const fs = (pt) => `calc(${(pt / deck.w * 100).toFixed(3)}cqw * var(--fit, 1))`;
  const items = s.items.map((it) => {
    const box = `left:${it.x}%;top:${it.y}%;width:${it.w}%;height:${it.h}%;`;
    if (it.kind === "shape") return it.geom === "line"
      ? `<i class="sl-line" style="left:${it.x}%;top:${it.y}%;width:${Math.max(it.w, 0.12)}%;height:${Math.max(it.h, 0.2)}%;background:${it.fill}"></i>`
      : `<i class="sl-shape ${it.geom}" style="${box}${it.fill ? `background:${it.fill};` : ""}${it.line ? `border:.12cqw solid ${it.line};` : ""}"></i>`;
    if (it.kind === "image") return `<img class="sl-img" style="${box}" src="${esc(fileSrc(it.src))}" alt="">`;
    if (it.kind === "table") return `<div class="sl-box" style="${box}font-size:${fs(14)}"><table class="sl-tbl">${it.rows.map((r) => `<tr>${r.map((c) => `<td dir="auto">${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
    const just = it.anchor === "ctr" ? "center" : it.anchor === "b" ? "flex-end" : "flex-start";
    const paras = it.paras.map((p) => {
      const align = { ctr: "center", r: "right", l: "left", just: "justify" }[p.align] || (it.title ? "" : "");
      const runs = p.runs.map((r) => (r.br ? "<br>" : `<span style="${r.sz ? `font-size:${fs(r.sz)};` : ""}${r.color ? `color:${r.color};` : ""}${r.b ? "font-weight:700;" : ""}${r.i ? "font-style:italic;" : ""}">${esc(r.t)}</span>`)).join("");
      return `<p dir="${p.rtl ? "rtl" : "auto"}" style="${align ? `text-align:${align};` : ""}${p.lvl ? `margin-inline-start:${p.lvl * 1.3}em;` : ""}">${p.bullet ? `<span class="sl-bul">•</span>` : ""}${runs || "&nbsp;"}</p>`;
    }).join("");
    return `<div class="sl-box ${it.title ? "sl-title" : ""} ${it.geom || ""}" style="${box}justify-content:${just};font-size:${fs(it.sz || 18)};${it.fill ? `background:${it.fill};` : ""}${it.line ? `border:.12cqw solid ${it.line};` : ""}${it.fill && isDark(it.fill) !== isDark(s.bg) ? `color:${isDark(it.fill) ? "#f5f6fa" : "#1b1e2e"};` : ""}">${paras}</div>`;
  }).join("");
  return `<div class="sl" style="aspect-ratio:${deck.w} / ${deck.h};background:${s.bg || "#fff"}${s.bgImage ? ` center/cover url('${esc(fileSrc(s.bgImage)).replace(/'/g, "%27")}')` : ""};color:${ink}">${items}</div>`;
}

const SlideView = {
  open(file, deck) {
    const saved = Prog.get(file.id);
    this.i = saved && !saved.done ? Math.min(deck.slides.length, Math.max(1, Math.round(saved.pos))) - 1 : 0;
    this.deck = deck; this.file = file;
    const el = (this.el = viewerShell("slideview", file, "", `<div class="sv">
        <div class="sv-side" id="svSide">${deck.slides.map((s, i) => `<div class="sv-th" data-i="${i}"><span>${i + 1}</span>${slideHTML(s, deck)}</div>`).join("")}</div>
        <div class="sv-main"><div class="sv-stage" id="svStage"></div>
          <div class="sv-nav"><button class="btn" id="svPrev">${ic("chev")}${t("prev")}</button><span class="muted" id="svNote"></span><button class="btn primary" id="svNext">${t("next")}${ic("chev")}</button></div></div></div>`));
    $("#svSide", el).addEventListener("click", (e) => { const th = e.target.closest(".sv-th"); if (th) this.go(+th.dataset.i); });
    $("#svPrev", el).onclick = () => this.go(this.i - 1);
    $("#svNext", el).onclick = () => this.go(this.i + 1);
    $("[data-fv-close]", el).onclick = () => this.close();
    this.key = (e) => {
      if (!document.body.contains(el) || $("#modalRoot").children.length) return;
      const rtl = document.dir === "rtl";
      if (["ArrowDown", "PageDown", " ", rtl ? "ArrowLeft" : "ArrowRight"].includes(e.key)) { e.preventDefault(); this.go(this.i + 1); }
      else if (["ArrowUp", "PageUp", rtl ? "ArrowRight" : "ArrowLeft"].includes(e.key)) { e.preventDefault(); this.go(this.i - 1); }
      else if (e.key === "Escape") { e.stopPropagation(); this.close(); }
    };
    document.addEventListener("keydown", this.key, true);
    ReadTimer.start(file.id);
    this.go(this.i, true);
  },
  go(i, first) {
    const n = this.deck.slides.length;
    i = Math.max(0, Math.min(n - 1, i));
    const dir = i >= this.i ? 1 : -1;
    this.i = i;
    const s = this.deck.slides[i], stage = $("#svStage", this.el);
    stage.innerHTML = slideHTML(s, this.deck);
    if (!first && anim()) stage.firstElementChild.animate([{ opacity: 0, transform: `translateY(${dir * 18}px)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
    // text that does not fit its box is shrunk a little, like PowerPoint's own autofit
    const sl = stage.firstElementChild;
    for (let fit = 1; fit > 0.55; fit -= 0.07) {
      sl.style.setProperty("--fit", fit);
      if (!$$(".sl-box", sl).some((b) => b.scrollHeight > b.clientHeight + 4)) break;
    }
    $$(".sv-th", this.el).forEach((th, j) => th.classList.toggle("on", j === i));
    $(".sv-th.on", this.el)?.scrollIntoView({ block: "nearest" });
    $("#slideviewPos", this.el).textContent = t("slide_of", { a: i + 1, b: n });
    $("#svNote", this.el).textContent = s.skipped ? t("slides_skipped", { n: s.skipped }) : "";
    $("#svPrev", this.el).disabled = i === 0;
    $("#svNext", this.el).disabled = i === n - 1;
    Prog.set(this.file.id, i + 1, n);
    ReadTimer.touch(i + 1);
  },
  close() { document.removeEventListener("keydown", this.key, true); closeViewer(this.el, this.file); },
};

// ── video, played in the app: resumes where it stopped, with notes tied to the moment
const VideoView = {
  notes() { return (D.videoNotes || []).filter((n) => n.fileId === this.file.id).sort((a, b) => a.time - b.time); },
  open(file, startAt) {
    this.file = file; this.pending = null; this.blocked = null;
    const el = (this.el = viewerShell("videoview", file, `<button class="btn sm ghost" id="vvToggle">${ic("note")}${t("vn_title")}</button>`, `<div class="vv-wrap">
        <div class="vv">${file.linkId ? "" : `<video id="vvVideo" controls autoplay playsinline crossorigin="anonymous" src="${esc(fileSrc(file.path))}"></video>`}<div class="vv-marks" id="vvMarks"></div>
          <div class="vv-ctl" id="vvCtl"><button data-by="-10" title="${t("vv_back")}">−10</button><button data-pp title="${t("vv_play")}">${ic("play")}</button><button data-by="10" title="${t("vv_fwd")}">+10</button>
            <span class="sep"></span><span class="muted">${t("vv_speed")}</span>${[0.75, 1, 1.25, 1.5, 2].map((r) => `<button data-rate="${r}" class="${r === 1 ? "on" : ""}">${r}×</button>`).join("")}</div></div>
        <aside class="vn" id="vnPanel">${file.list ? YTSide.html() : ""}<div class="vn-head"><b>${ic("note")} ${t("vn_title")}</b><span class="count" id="vnCount"></span></div>
          <div class="vn-new"><textarea id="vnText" rows="2" placeholder="${t("vn_ph")}"></textarea>
            <div class="vn-new-b"><span class="vn-at" id="vnAt"></span><span style="flex:1"></span>
              ${file.linkId ? "" : `<button class="btn sm" id="vnShot">${ic("image")}${t("vn_shot")}</button>`}<button class="btn sm primary" id="vnAdd">${ic("plus")}${t("add")}</button></div></div>
          <div class="vn-list" id="vnList"></div></aside></div>`));
    const resumeAt = startAt ?? ((p) => (p && !p.done && p.pos > 5 ? p.pos : ytStart(file.path)))(Prog.get(file.id));
    const v = (this.v = file.linkId ? new YTPlayer($(".vv", el), file, resumeAt) : $("#vvVideo", el)), pos = $("#videoviewPos", el), saved = Prog.get(file.id), txt = $("#vnText", el);
    let last = 0;
    v.addEventListener("loadedmetadata", () => {
      if (file.linkId) { /* the player was already told where to start */ }
      else if (startAt != null && startAt < v.duration) v.currentTime = startAt; // came from a note / the search
      else if (saved && !saved.done && saved.pos > 5 && saved.pos < v.duration - 5) v.currentTime = saved.pos;
      this.renderNotes();
    });
    v.addEventListener("timeupdate", () => {
      pos.textContent = `${fmtClock(v.currentTime)} / ${fmtClock(v.duration || 0)}`;
      if (!v.paused) ReadTimer.playing(); // watching counts as study time
      if (v.duration && Math.abs(v.currentTime - last) >= 5) { last = v.currentTime; Prog.set(this.file.id, Math.floor(v.currentTime), Math.floor(v.duration || 0)); }
      // light up the note we are at
      const cur = this.notes().filter((n) => n.time <= v.currentTime + 0.5).pop();
      $$(".vn-item", el).forEach((x) => x.classList.toggle("now", !!cur && x.dataset.id === cur.id));
    });
    v.addEventListener("ended", () => v.duration && Prog.set(this.file.id, Math.floor(v.duration), Math.floor(v.duration)));
    if (file.list) {
      YTSide.wire(el);
      v.addEventListener("playlist", () => { YTSide.fill(el, v.playlist, file.linkId); YTSide.mark(el, v.video); });
    }
    if (file.linkId) v.addEventListener("videochange", () => { // the next video of a playlist may play
      if (this.blocked === "?") this.blocked = v.video; // the blocked one only now told its name
      else if (this.blocked && v.video !== this.blocked) { this.blocked = null; ReadTimer.hold(false); }
    });
    if (file.linkId) v.addEventListener("videochange", () => { // the playlist moved on: notes and position of the new video
      if (file.list) this.file = linkFile([...D.lectures, ...D.subjects].flatMap((x) => x.links || []).find((k) => k.id === file.linkId), v.video);
      const name = ytMem.get("title", v.video) || this.file.name;
      this.file.name = name;
      $(".fv-name", el).textContent = $(".fv-name", el).title = name;
      $("[data-act=ytExternal]", el).dataset.url = this.file.path;
      last = 0;
      YTSide.mark(el, v.video);
      this.renderNotes();
    });
    // some containers (e.g. certain .mkv) cannot be played by the built-in player
    v.addEventListener("error", () => { if (file.linkId) { this.blocked = v.video || "?"; ReadTimer.hold(true); return ytProblem(el, this.file, v.code); } if (!v.error) return; /* Android reports a false start, then plays */ this.close(true); toast(t("video_fallback"), true); api("open_file", { path: file.path }).catch(() => {}); });

    // writing a note: the video waits, and the note keeps the moment the writing started
    const begin = () => { if (!this.pending) { this.pending = { time: v.currentTime, wasPlaying: !v.paused, shot: null }; v.pause(); this.paintPending(); } };
    txt.addEventListener("focus", begin);
    txt.addEventListener("input", begin);
    txt.addEventListener("blur", () => { if (this.pending && !txt.value.trim() && !this.pending.shot) this.cancel(); });
    txt.addEventListener("keydown", (e) => {
      e.stopPropagation(); // typing must not trigger the player's own shortcuts
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); this.add(); }
      else if (e.key === "Escape") { txt.value = ""; this.cancel(); txt.blur(); }
    });
    $("#vnAdd", el).onclick = () => this.add();
    if ($("#vnShot", el)) $("#vnShot", el).onclick = () => { begin(); this.shot(); };
    // our own small controls, the same for files and YouTube
    const ctl = $("#vvCtl", el), paintPlay = () => ($("[data-pp]", ctl).innerHTML = v.paused ? ic("play") : "❚❚");
    v.addEventListener("play", paintPlay);
    v.addEventListener("pause", paintPlay);
    ctl.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.by) v.currentTime = Math.max(0, Math.min((v.duration || 1e9) - 1, v.currentTime + +b.dataset.by));
      else if (b.dataset.rate) { v.playbackRate = +b.dataset.rate; $$("[data-rate]", ctl).forEach((x) => x.classList.toggle("on", x === b)); }
      else if (v.paused) v.play().catch(() => {}); else v.pause();
    };
    $("#vvToggle", el).onclick = () => $(".vv-wrap", el).classList.toggle("no-notes");
    $("#vnList", el).addEventListener("click", (e) => this.onList(e));
    $("#vvMarks", el).addEventListener("click", (e) => { const m = e.target.closest("i"); if (m) this.seek(+m.dataset.t); });
    this.key = (e) => {
      if (!document.body.contains(el) || $("#modalRoot").children.length || e.target.closest("textarea, input")) return;
      if (e.key === "Escape") { e.stopPropagation(); this.close(); }
      else if (e.key.toLowerCase() === "n" || e.key === "ى") { e.preventDefault(); txt.focus(); }
    };
    document.addEventListener("keydown", this.key, true);
    $("[data-fv-close]", el).onclick = () => this.close();
    ReadTimer.start(file.id);
    this.renderNotes();
  },
  seek(tm) { this.v.currentTime = tm; this.v.play().catch(() => {}); },
  paintPending() {
    const p = this.pending, at = $("#vnAt", this.el);
    at.innerHTML = p ? `${ic("clock")}${t("vn_at", { t: fmtClock(p.time) })}${p.shot ? ` · <b>📷 ${t("vn_shot_ready")}</b>` : ""}` : "";
  },
  cancel() { const p = this.pending; this.pending = null; this.paintPending(); if (p && p.wasPlaying) this.v.play().catch(() => {}); },
  /** A JPEG of the frame on screen (the board, the teacher's screen…). */
  shot() {
    const v = this.v;
    try {
      const k = Math.min(1, 1280 / (v.videoWidth || 1280)), c = document.createElement("canvas");
      c.width = Math.round((v.videoWidth || 1280) * k); c.height = Math.round((v.videoHeight || 720) * k);
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
      this.pending.shot = c.toDataURL("image/jpeg", 0.85).split(",")[1];
      this.paintPending();
      $("#vnText", this.el).focus();
    } catch { toast(t("vn_shot_fail"), true); }
  },
  async add() {
    const p = this.pending, txt = $("#vnText", this.el), text = txt.value.trim();
    if (!p || (!text && !p.shot)) return txt.focus();
    try {
      const n = await api("upsert_video_note", { note: { id: "", fileId: this.file.id, time: Math.floor(p.time), text }, image: p.shot });
      (D.videoNotes ||= []).push(n);
      txt.value = "";
      this.cancel(); // clears the pending note and lets the video go on
      this.renderNotes(n.id);
      Sound.click();
    } catch (e) { toast(String(e), true); }
  },
  renderNotes(flashId) {
    const list = this.notes(), dur = this.v.duration || 0;
    $("#vnCount", this.el).textContent = list.length || "";
    $("#vnList", this.el).innerHTML = list.length ? list.map((n) => `<div class="vn-item ${n.id === flashId ? "flash" : ""}" data-id="${n.id}">
        <button class="vn-time" data-seek="${n.time}">${ic("play")}${fmtClock(n.time)}</button>
        <div class="vn-body">${n.image ? `<img src="${esc(fileSrc(n.image))}" alt="" data-seek="${n.time}">` : ""}${n.text ? `<p dir="auto">${esc(n.text)}</p>` : ""}</div>
        <div class="vn-acts"><button data-do="cheat" title="${t("vn_to_cheat")}">${ic("sigma")}</button><button data-do="edit" title="${t("edit")}">${ic("edit")}</button><button data-do="del" title="${t("delete")}">${ic("trash")}</button></div></div>`).join("")
      : `<div class="vn-empty"><div style="font-size:30px">📝</div>${t("vn_empty")}</div>`;
    // one tick per note on a strip under the video
    $("#vvMarks", this.el).innerHTML = dur ? list.map((n) => `<i style="left:${Math.min(100, n.time / dur * 100)}%" data-t="${n.time}" title="${fmtClock(n.time)} — ${esc(n.text.slice(0, 60))}"></i>`).join("") : "";
  },
  async onList(e) {
    const seek = e.target.closest("[data-seek]");
    if (seek) return this.seek(+seek.dataset.seek);
    const b = e.target.closest("[data-do]"), item = e.target.closest(".vn-item");
    if (!b || !item) return;
    const n = D.videoNotes.find((x) => x.id === item.dataset.id);
    if (b.dataset.do === "del") {
      if (!(await confirmBox(t("confirm_delete")))) return;
      await api("delete_video_note", { id: n.id });
      D.videoNotes = D.videoNotes.filter((x) => x.id !== n.id);
      this.renderNotes();
    } else if (b.dataset.do === "cheat") {
      const o = fileOwner(this.file.id);
      await api("upsert_cheat", { item: { id: "", subjectId: o.subject.id, lectureId: o.lecture?.id || "", kind: "note", text: n.text || t("vn_shot"), source: `${this.file.name.replace(/\.[^.]+$/, "")} · ${fmtClock(n.time)}` } });
      await refresh();
      toast(t("vn_added_cheat"));
    } else {
      const body = $(".vn-body", item);
      body.innerHTML = `<textarea rows="3">${esc(n.text)}</textarea>`;
      const ta = $("textarea", body);
      ta.focus();
      const save = async () => { const text = ta.value.trim(); if (text !== n.text) { await api("upsert_video_note", { note: { ...n, text }, image: null }); n.text = text; } this.renderNotes(); };
      ta.addEventListener("keydown", (ev) => { ev.stopPropagation(); if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); ta.blur(); } });
      ta.addEventListener("blur", save, { once: true });
    }
  },
  close(failed) {
    const el = this.el, file = this.file;
    document.removeEventListener("keydown", this.key, true);
    this.v?.pause();
    this.v?.destroy?.();
    if (failed) { ReadTimer.cur = null; clearInterval(ReadTimer.tick); el.remove(); return; }
    closeViewer(el, file);
  },
};
