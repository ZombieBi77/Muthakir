"use strict";
/* Built-in PDF reader (pdf.js, bundled offline): smart dark / sepia modes,
   highlights in 4 colours, side notes, "add to summary", remembers the last page. */

const HL_COLORS = ["#facc15", "#4ade80", "#f472b6", "#60a5fa"];

const Reader = {
  async lib() {
    if (!this._lib) {
      this._lib = await import("./vendor/pdfjs/pdf.min.js");
      this._lib.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.js";
    }
    return this._lib;
  },

  isOpen() { return !!$("#reader"); },

  async open(file, page) {
    if (this.isOpen()) this.close();
    this.file = file;
    this.owner = ownerOf(file);
    this.anns = D.annotations.filter((a) => a.fileId === file.id);
    this.scale = 0;
    this.resetTools();
    this.sideOpen = !MOBILE && this.listed().length > 0; // a phone needs the whole screen for the page
    const startPage = page || D.reading?.[file.id] || 1;
    const el = document.createElement("div");
    el.id = "reader";
    el.className = "reader mode-" + this.mode();
    el.innerHTML = `
      <div class="rd-bar" data-tauri-drag-region>
        <button class="btn icon sm ghost" data-rd="close" title="${t("close")}">${ic("x")}</button>
        <div class="rd-title"><b>${esc(file.name)}</b><span class="muted">${this.owner ? esc(this.owner.label) : ""}</span></div>
        <div class="rd-group"><input id="rdPage" class="input" value="${startPage}"><span class="muted" id="rdTotal">/ …</span></div>
        <div class="rd-group"><button class="btn icon sm ghost" data-rd="zoomOut">−</button><span id="rdZoom" class="muted">100%</span><button class="btn icon sm ghost" data-rd="zoomIn">+</button><button class="btn sm ghost" data-rd="fit">${t("rd_fit")}</button></div>
        ${ReadTimer.chipHTML()}
        <div class="rd-modes">${["light", "sepia", "dark"].map((m) => `<button data-rd="mode" data-m="${m}" title="${t("rd_" + m)}">${{ light: "☀️", sepia: "📜", dark: "🌙" }[m]}</button>`).join("")}</div>
        <button class="btn sm" data-rd="side">${ic("note")}${t("rd_notes")} <span class="cnt" id="rdCnt">${this.listed().length}</span></button>
        <button class="btn icon sm ghost" data-rd="external" title="${t("open_external")}">${ic("external")}</button>
        ${winBtns()}
      </div>
      <div class="rd-main">
        <div class="rd-view"><div class="rd-scroll" id="rdScroll"><div class="rd-pages" id="rdPages"><div class="rd-loading"><div class="spinner"></div>${t("loading")}</div></div></div><div class="rd-tools" id="rdTools"></div></div>
        <aside class="rd-side" id="rdSide"></aside>
      </div>
      <div class="rd-pop" id="rdPop"></div>`;
    document.body.appendChild(el);
    this.el = el;
    this.syncModeButtons();
    this.bind();
    this.bindTools();
    this.renderTools();
    this.renderSide();
    el.classList.toggle("side-open", this.sideOpen);

    try {
      const lib = await this.lib();
      const buf = T ? await T.core.invoke("read_file", { path: file.path }) : await (await fetch(file.path)).arrayBuffer();
      this.doc = await lib.getDocument({
        data: new Uint8Array(buf), cMapUrl: "vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "vendor/pdfjs/standard_fonts/",
      }).promise;
    } catch (e) {
      console.error(e);
      $("#rdPages").innerHTML = `<div class="empty"><div class="art">📄</div><p>${t("rd_error")}</p><button class="btn" data-rd="external">${ic("external")}${t("open_external")}</button></div>`;
      return;
    }
    if (!this.isOpen()) return;
    const first = await this.doc.getPage(1);
    this.base = first.getViewport({ scale: 1 });
    $("#rdTotal").textContent = "/ " + this.doc.numPages;
    this.fitMode = MOBILE || !D.settings.readerZoom; // a phone always opens the whole width
    this.scale = (!MOBILE && D.settings.readerZoom) || this.fitScale();
    this._onResize = debounce(() => this.refit(), 200);
    window.addEventListener("resize", this._onResize);
    this.layout();
    this.goto(Math.min(startPage, this.doc.numPages), false);
    Prog.set(file.id, Math.min(startPage, this.doc.numPages), this.doc.numPages);
    ReadTimer.start(file.id);
    this.fillCrops();
    setTimeout(() => this.refit(), 400); // side panel may still be sliding in
  },

  close() {
    if (!this.el) return;
    this.commitText();
    document.removeEventListener("keydown", this._key, true);
    if (this._sel) document.removeEventListener("selectionchange", this._sel);
    clearTimeout(this._posT);
    window.removeEventListener("resize", this._onResize);
    if (this.file && this.cur) api("set_reading", { fileId: this.file.id, page: this.cur }).catch(() => {});
    const closed = this.file;
    ReadTimer.stop();
    setTimeout(() => { renderAll(false); if (closed) Prog.askDone(closed); }, 300);
    this.observer?.disconnect();
    this.doc?.destroy();
    this.doc = null;
    const el = this.el;
    this.el = null;
    el.classList.add("closing");
    setTimeout(() => el.remove(), anim() ? 220 : 0);
    refresh().then(() => renderAll(false));
  },

  mode() {
    const m = D.settings.readerMode || "auto";
    if (m !== "auto") return m;
    return getComputedStyle(document.documentElement).colorScheme.includes("dark") ? "dark" : "light";
  },
  syncModeButtons() {
    const m = this.mode();
    $$(".rd-modes button", this.el).forEach((b) => b.classList.toggle("on", b.dataset.m === m));
  },

  fitScale() {
    const w = $("#rdScroll").clientWidth - (MOBILE ? 10 : 84); // page padding + room for side-note pins
    return Math.max(0.4, Math.min(3, w / this.base.width));
  },

  // placeholders for every page; real rendering happens lazily when near the viewport
  layout() {
    const box = $("#rdPages");
    box.innerHTML = "";
    this.pages = [];
    const w = this.base.width * this.scale, h = this.base.height * this.scale;
    for (let i = 0; i < this.doc.numPages; i++) {
      const pg = document.createElement("div");
      pg.className = "pg";
      pg.dataset.i = i;
      pg.style.width = w + "px";
      pg.style.height = h + "px";
      pg.innerHTML = `<span class="pg-num">${i + 1}</span>`;
      box.appendChild(pg);
      this.pages.push({ el: pg, rendered: 0 });
    }
    $("#rdZoom").textContent = Math.round(this.scale * 100) + "%";
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((ents) => ents.forEach((e) => {
      const i = +e.target.dataset.i;
      if (e.isIntersecting) this.renderPage(i);
      else this.unrender(i);
    }), { root: $("#rdScroll"), rootMargin: MOBILE ? "700px 0px" : "1400px 0px" });
    this.pages.forEach((p) => this.observer.observe(p.el));
  },

  async renderPage(i) {
    const p = this.pages[i];
    if (!p || p.rendered === this.scale) return;
    const scale = this.scale;
    p.rendered = scale;
    const page = await this.doc.getPage(i + 1);
    if (!this.doc || p.rendered !== scale) return;
    const vp = page.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, MOBILE ? Math.max(1, Math.min(2.2, 2600 / vp.width)) : 4); // phones: sharp, without running out of memory
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = vp.width + "px";
    canvas.style.height = vp.height + "px";
    p.el.style.width = vp.width + "px";
    p.el.style.height = vp.height + "px";
    p.el.style.setProperty("--scale-factor", vp.scale);
    try {
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
    } catch { return; }
    if (p.rendered !== scale) return;
    const tl = document.createElement("div");
    tl.className = "textLayer";
    const hl = document.createElement("div");
    hl.className = "hl-layer";
    const ink = document.createElement("div");
    ink.className = "ink-layer";
    p.el.replaceChildren(canvas, hl, tl, ink, Object.assign(document.createElement("span"), { className: "pg-num", textContent: i + 1 }));
    this.drawAnns(i);
    try {
      const lib = await this.lib();
      await new lib.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: vp }).render();
    } catch (e) { console.warn(e); }
  },

  unrender(i) {
    const p = this.pages[i];
    if (!p || !p.rendered) return;
    if (this.ed?.a.page === i + 1) this.commitText();
    p.rendered = 0;
    p.el.innerHTML = `<span class="pg-num">${i + 1}</span>`;
  },

  drawAnns(i) {
    const p = this.pages[i];
    const layer = $(".hl-layer", p?.el);
    if (!layer) return;
    this.drawOver(i);
    const mine = this.anns.filter((a) => a.page === i + 1 && !a.kind);
    layer.innerHTML = mine.map((a) => a.rects.length
      ? a.rects.map(([x, y, w, h]) => `<div class="hl${a.id === this.fresh ? " new" : ""}" data-ann="${a.id}" style="left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%;background:${a.color}" title="${esc(a.note)}"></div>`).join("")
      : "").join("") + `<div class="pg-notes">${mine.filter((a) => a.note.trim() || !a.rects.length).map((a) => `<button class="pg-note" data-ann="${a.id}" style="--c:${a.color}" title="${esc(a.note)}">${ic("note")}</button>`).join("")}</div>`;
  },

  goto(n, smooth = true) {
    const p = this.pages?.[n - 1];
    if (!p) return;
    $("#rdScroll").scrollTo({ top: p.el.offsetTop - 16, behavior: smooth && anim() ? "smooth" : "auto" });
    this.cur = n;
    $("#rdPage").value = n;
  },

  /** In fit-width mode, follow the available width (side panel toggled, window resized). */
  refit() {
    if (!this.doc || !this.fitMode || this.ed) return; // the keyboard opening also resizes
    const s = this.fitScale();
    if (Math.abs(s - this.scale) > 0.01) this.zoom(s, true);
  },

  zoom(s, fit = false) {
    this.commitText();
    this.fitMode = fit;
    const sc = $("#rdScroll");
    const cur = this.cur || 1, p = this.pages[cur - 1];
    const frac = p ? (sc.scrollTop - p.el.offsetTop) / p.el.offsetHeight : 0;
    this.scale = Math.max(0.4, Math.min(4, s));
    this.layout();
    const np = this.pages[cur - 1];
    sc.scrollTop = np.el.offsetTop + frac * np.el.offsetHeight;
    saveSettings({ readerZoom: fit ? 0 : this.scale });
  },

  onScroll() {
    const sc = $("#rdScroll");
    const mid = sc.scrollTop + sc.clientHeight / 3;
    let n = 1;
    for (const p of this.pages || []) { if (p.el.offsetTop <= mid) n = +p.el.dataset.i + 1; else break; }
    if (n !== this.cur) {
      this.cur = n;
      $("#rdPage").value = n;
      clearTimeout(this._posT);
      this._posT = setTimeout(() => api("set_reading", { fileId: this.file.id, page: n }).catch(() => {}), 1500);
      Prog.set(this.file.id, n, this.doc.numPages);
      ReadTimer.touch(n);
    }
    this.hidePop();
  },

  // ── selection → highlight / note / summary
  onSelect() {
    if (this.ed || (this.tool !== "select" && this.tool !== "hl")) return this.hidePop();
    const sel = getSelection();
    const text = sel?.toString().trim();
    if (!text || sel.rangeCount === 0) return this.hidePop();
    const range = sel.getRangeAt(0);
    const pgEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest(".pg");
    if (!pgEl || !this.el.contains(pgEl)) return this.hidePop();
    const pr = pgEl.getBoundingClientRect();
    const rects = [...range.getClientRects()]
      .filter((r) => r.width > 1 && r.height > 1 && r.bottom > pr.top && r.top < pr.bottom)
      .map((r) => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height]);
    if (!rects.length) return this.hidePop();
    this.pending = { page: +pgEl.dataset.i + 1, rects: mergeRects(rects), text };
    if (this.tool === "hl") return this.addAnn(this.hlColor);
    const last = range.getClientRects()[0];
    const pop = $("#rdPop");
    pop.innerHTML = `${HL_COLORS.map((c, i) => `<button class="dot" style="background:${c}" data-rd="hl" data-c="${c}" title="${t(HL_NAMES[i])}"></button>`).join("")}
      <span class="sep"></span>
      <button data-rd="hlNote" title="${t("rd_add_note")}">${ic("note")}</button>
      <button data-rd="toCheat" title="${t("add_to_summary")}">${ic("sigma")}<span>${t("add_to_summary")}</span></button>
      <button data-rd="copy" title="Copy">⧉</button>`;
    pop.style.left = Math.max(10, Math.min(innerWidth - 330, last.left)) + "px";
    pop.style.top = Math.max(60, last.top - 50) + "px";
    pop.classList.add("show");
  },
  hidePop() { $("#rdPop")?.classList.remove("show"); },

  async addAnn(color, note = "", rects, text, page) {
    const p = this.pending;
    getSelection().removeAllRanges();
    this.hidePop();
    return this.create({ page: page || p.page, rects: rects || p.rects, color, text: text ?? p.text, note });
  },

  focusNote(id) {
    if (!this.sideOpen) { this.sideOpen = true; this.el.classList.add("side-open"); setTimeout(() => this.refit(), 380); }
    const card = $(`.rn[data-id="${id}"]`, this.el);
    if (!card) return;
    card.scrollIntoView({ block: "center", behavior: anim() ? "smooth" : "auto" });
    card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
    setTimeout(() => $("textarea", card)?.focus(), 250);
  },

  renderSide() {
    const all = this.listed(), marks = all.filter((a) => !a.kind);
    if (this.filter && !marks.some((a) => a.color === this.filter)) this.filter = "";
    $("#rdCnt").textContent = all.length;
    const list = all.filter((a) => !this.filter || (!a.kind && a.color === this.filter)).sort((a, b) => a.page - b.page || (a.rects[0]?.[1] || 0) - (b.rects[0]?.[1] || 0));
    $("#rdSide").innerHTML = `
      <div class="rd-side-head"><b>${t("rd_notes")}</b><button class="btn sm primary" data-rd="pageNote">${ic("plus")}${t("rd_page_note")}</button></div>
      ${marks.length ? `<div class="rd-filter">${HL_COLORS.map((c, i) => { const n = marks.filter((a) => a.color === c).length; return n ? `<button data-rd="filter" data-c="${c}" class="${this.filter === c ? "on" : ""}" style="--c:${c}">${t(HL_NAMES[i])} <b>${n}</b></button>` : ""; }).join("")}</div>` : ""}
      ${list.length ? list.map((a) => `<div class="rn" data-id="${a.id}" style="--c:${a.color}">
          <div class="rn-h"><button class="pill" data-rd="gotoAnn" data-p="${a.page}">${t("page_n", { n: a.page })}</button><span style="flex:1"></span>
            <button class="btn icon sm ghost" data-rd="annCheat" data-id="${a.id}" title="${t("add_to_summary")}">${ic("sigma")}</button>
            <button class="btn icon sm ghost danger" data-rd="annDel" data-id="${a.id}" title="${t("delete")}">${ic("trash")}</button></div>
          ${a.text ? `<blockquote dir="auto">${esc(a.text)}</blockquote>` : !a.kind && a.rects.length ? `<img class="rn-crop" data-crop="${a.id}" src="${this.crops[a.id] || ""}" alt="">` : ""}
          ${a.kind === "text" ? "</div>" : `          <textarea class="input" rows="2" placeholder="${t("rd_note_ph")}" data-ann-note="${a.id}">${esc(a.note)}</textarea></div>`}`).join("")
        : `<div class="empty" style="padding:30px 10px"><div class="art">🖍️</div><p>${t("rd_notes_empty")}</p></div>`}`;
    this.fillCrops();
  },

  bind() {
    const el = this.el;
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-rd]");
      const hlEl = e.target.closest("[data-ann]");
      if (!b && hlEl && !e.target.closest("textarea")) return this.focusNote(hlEl.dataset.ann);
      if (!b) return;
      const a = b.dataset.rd;
      if (this.toolAction(a, b)) return;
      if (a === "close") this.close();
      else if (a === "zoomIn") this.zoom(this.scale * 1.15);
      else if (a === "zoomOut") this.zoom(this.scale / 1.15);
      else if (a === "fit") this.zoom(this.fitScale(), true);
      else if (a === "external") api("open_file", { path: this.file.path });
      else if (a === "side") { this.sideOpen = !this.sideOpen; el.classList.toggle("side-open", this.sideOpen); setTimeout(() => this.refit(), 380); }
      else if (a === "mode") {
        await saveSettings({ readerMode: b.dataset.m });
        el.classList.remove("mode-light", "mode-sepia", "mode-dark");
        el.classList.add("mode-" + b.dataset.m);
        this.syncModeButtons();
      }
      else if (a === "hl") this.addAnn(b.dataset.c);
      else if (a === "hlNote") { const n = await this.addAnn(HL_COLORS[0]); this.focusNote(n.id); }
      else if (a === "toCheat") {
        const p = this.pending;
        const c = await addCheat(p.text, this.owner, `${this.file.name} · ${t("page_n", { n: p.page })}`);
        this.addAnn(HL_COLORS[c?.kind === "formula" ? 3 : 1]);
      }
      else if (a === "copy") { navigator.clipboard?.writeText(this.pending.text); this.hidePop(); }
      else if (a === "pageNote") { const n = await this.addAnn("#a78bfa", "", [], "", this.cur || 1); this.focusNote(n.id); }
      else if (a === "gotoAnn") this.goto(+b.dataset.p);
      else if (a === "annDel") {
        const ann = this.anns.find((x) => x.id === b.dataset.id);
        if (ann) this.drop([ann]);
      }
      else if (a === "annCheat") {
        const ann = this.anns.find((x) => x.id === b.dataset.id);
        const text = [ann.text, ann.note].filter((x) => x.trim()).join("\n— ");
        if (text) addCheat(text, this.owner, `${this.file.name} · ${t("page_n", { n: ann.page })}`);
        else toast(t("rd_note_first"), true);
      }
    });
    const saveNote = debounce(async (id, note) => {
      const ann = this.anns.find((x) => x.id === id);
      if (!ann) return;
      ann.note = note;
      await api("upsert_annotation", { ann });
      this.drawAnns(ann.page - 1);
    }, 500);
    el.addEventListener("input", (e) => { const id = e.target.dataset.annNote; if (id) saveNote(id, e.target.value); });
    $("#rdScroll").addEventListener("scroll", () => this.onScroll(), { passive: true });
    $("#rdScroll").addEventListener("mouseup", () => setTimeout(() => this.onSelect(), 10));
    // a finger selects with a long press and drags the handles: no mouseup, only the selection changes
    if (MOBILE) document.addEventListener("selectionchange", (this._sel = debounce(() => { if (this.el && this.tool === "select" && !this.ed) this.onSelect(); }, 450)));
    $("#rdPage").addEventListener("change", (e) => this.goto(Math.max(1, Math.min(this.doc?.numPages || 1, +e.target.value || 1))));
    $("#rdScroll").addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      clearTimeout(this._wz);
      this._wz = setTimeout(() => this.zoom(this.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12)), 40);
    }, { passive: false });
  },
};

/** Merge selection rectangles that sit on the same text line. */
function mergeRects(rs) {
  const out = [];
  rs.sort((a, b) => a[1] - b[1] || a[0] - b[0]).forEach((r) => {
    const l = out[out.length - 1];
    if (l && Math.abs(l[1] - r[1]) < 0.004 && Math.abs(l[3] - r[3]) < 0.006 && r[0] <= l[0] + l[2] + 0.01) {
      const x2 = Math.max(l[0] + l[2], r[0] + r[2]);
      l[0] = Math.min(l[0], r[0]); l[2] = x2 - l[0];
    } else out.push([...r]);
  });
  return out;
}

/** Which lecture / subject / question a file belongs to. */
function ownerOf(file) {
  for (const l of D.lectures) if (l.files.some((f) => f.id === file.id)) return { subjectId: l.subjectId, lectureId: l.id, label: `${subj(l.subjectId)?.name || ""} › ${l.title}` };
  for (const s of D.subjects) if (s.files.some((f) => f.id === file.id)) return { subjectId: s.id, lectureId: "", label: s.name };
  for (const q of D.questions) if (q.files.concat(q.solutions).some((f) => f.id === file.id)) return { subjectId: q.subjectId, lectureId: q.lectureIds[0] || "", label: `${subj(q.subjectId)?.name || ""} › ${q.title}` };
  return null;
}

/** Add a text snippet to the subject's summary sheet; formulas are recognised by "=" and math symbols. */
async function addCheat(text, owner, source) {
  if (!owner) return toast(t("error"), true);
  const kind = /[=≈≤≥∑∫√±×÷^]|\b(sin|cos|log|ln)\b/.test(text) && text.length < 220 ? "formula" : text.length < 260 ? "definition" : "note";
  const item = await api("upsert_cheat", { item: { id: "", subjectId: owner.subjectId, lectureId: owner.lectureId || "", kind, text: text.trim(), source } });
  D.cheats.push(item);
  toast(t("added_to_summary"));
  return item;
}
