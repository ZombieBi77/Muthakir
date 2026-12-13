"use strict";
/* Writing on PDF pages: highlighter (text or a dragged area), text boxes, pen, eraser,
   undo, and saving a copy of the PDF with everything on it. The original is never changed.
   Extends Reader (reader.js). Positions are fractions of the page, sizes fractions of its width. */

const HL_NAMES = ["rd_c_key", "rd_c_def", "rd_c_exam", "rd_c_law"]; // same order as HL_COLORS
const INK_COLORS = ["#dc2626", "#1d4ed8", "#15803d", "#111827"];
const TX_FONT = `"Segoe UI", Tahoma, sans-serif`, TX_LINE = 1.45;
const TX_SIZES = [0.014, 0.018, 0.022, 0.028, 0.036, 0.048], PEN_SIZES = [0.002, 0.0035, 0.006, 0.01];
const RD_TOOLS = [["select", "cursor"], ["hl", "marker"], ["text", "text"], ["pen", "pen"], ["erase", "eraser"]];
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const clamp01 = (n) => Math.max(0, Math.min(1, n));

/** Smooth SVG path through the points of a stroke (also used on canvas via Path2D). */
function strokePath(pts, W, H) {
  const p = pts.map(([x, y]) => [x * W, y * H]), f = (n) => n.toFixed(2);
  if (p.length === 1) return `M${f(p[0][0])} ${f(p[0][1])}l0.01 0`;
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) d += `Q${f(p[i][0])} ${f(p[i][1])} ${f((p[i][0] + p[i + 1][0]) / 2)} ${f((p[i][1] + p[i + 1][1]) / 2)}`;
  const l = p[p.length - 1];
  return d + `L${f(l[0])} ${f(l[1])}`;
}

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const k = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - k * dx, py - ay - k * dy);
}

Object.assign(Reader, {
  tool: "select", hlColor: HL_COLORS[0], inkColor: INK_COLORS[0], txSize: MOBILE ? 3 : 2, penSize: 1,

  resetTools() { this.tool = "select"; this.undoStack = []; this.ed = null; this.drag = null; this.filter = ""; this.crops = {}; },

  /** Annotations that belong in the side list (pen strokes live on the page only). */
  listed() { return this.anns.filter((a) => a.kind !== "ink"); },

  setTool(tool) {
    this.commitText();
    this.tool = tool;
    this.hidePop();
    getSelection().removeAllRanges();
    this.renderTools();
  },

  renderTools() {
    const el = $("#rdTools");
    if (!el) return;
    this.el.dataset.tool = this.tool;
    const what = this.ed ? "text" : this.tool;
    const colors = what === "hl" ? HL_COLORS : what === "text" || what === "pen" ? INK_COLORS : [];
    const cur = what === "hl" ? this.hlColor : this.ed ? this.ed.a.color : this.inkColor;
    const undo = `<button data-rd="undo" title="Ctrl+Z" ${this.undoStack.length ? "" : "disabled"}>${ic("undo")}<span>${t("rd_undo")}</span></button>`;
    el.innerHTML = `
      ${colors.length ? `<div class="rt-opts">${colors.map((c, i) => `<button class="rt-c${c === cur ? " on" : ""}" data-rd="color" data-c="${c}" style="--c:${c}">${what === "hl" ? `<span>${t(HL_NAMES[i])}</span>` : ""}</button>`).join("")}
        ${what === "hl" ? "" : `<span class="sep"></span><button data-rd="size" data-d="-1" title="${t("rd_smaller")}">${what === "text" ? "A−" : "−"}</button>
          ${what === "pen" ? `<i class="rt-dot" style="--s:${4 + this.penSize * 4}px;background:${cur}"></i>` : ""}<button data-rd="size" data-d="1" title="${t("rd_bigger")}">${what === "text" ? "A+" : "+"}</button>`}</div>` : ""}
      <div class="rt-row">${RD_TOOLS.map(([k, i]) => `<button data-rd="tool" data-t="${k}" class="${k === this.tool ? "on" : ""}" title="${t("rd_tip_" + k)}">${ic(i)}<span>${t("rd_tool_" + k)}</span></button>`).join("")}
        <span class="sep"></span>${undo}<button data-rd="savePdf" title="${t("rd_tip_save")}">${ic("download")}<span>${t("rd_save_copy")}</span></button></div>`;
  },

  toolAction(a, b) {
    if (a === "tool") this.setTool(b.dataset.t);
    else if (a === "undo") { this.commitText(); this.undo(); }
    else if (a === "savePdf") this.savePdf();
    else if (a === "filter") { this.filter = this.filter === b.dataset.c ? "" : b.dataset.c; this.renderSide(); }
    else if (a === "color") {
      if (this.ed) { this.ed.a.color = b.dataset.c; this.ed.inp.style.color = b.dataset.c; }
      if (!this.ed && this.tool === "hl") this.hlColor = b.dataset.c; else this.inkColor = b.dataset.c;
      this.renderTools();
    } else if (a === "size") {
      const list = this.ed || this.tool === "text" ? TX_SIZES : PEN_SIZES, key = list === TX_SIZES ? "txSize" : "penSize";
      if (this.ed) { const k = TX_SIZES.findIndex((s) => s >= this.ed.a.size - 1e-6); this.txSize = k < 0 ? TX_SIZES.length - 1 : k; }
      this[key] = Math.max(0, Math.min(list.length - 1, this[key] + +b.dataset.d));
      if (this.ed) { this.ed.a.size = list[this[key]]; this.ed.inp.style.fontSize = this.ed.a.size * this.ed.W + "px"; }
      this.renderTools();
    } else return false;
    return true;
  },

  // ── storing
  changed(page) {
    this.drawAnns(page - 1);
    this.fresh = "";
    this.renderSide();
    this.renderTools();
  },
  async create(ann, undoable = true) {
    const fileId = this.file.id;
    const a = await api("upsert_annotation", { ann: { id: "", fileId, rects: [], strokes: [], text: "", note: "", kind: "", size: 0, ...ann } });
    D.annotations.push(a);
    if (this.file?.id !== fileId || !this.el) return a;
    this.anns.push(a);
    this.fresh = a.id; // only the new mark animates in
    if (undoable) this.undoStack.push({ t: "add", id: a.id });
    this.changed(a.page);
    return a;
  },
  async drop(list, undoable = true) {
    const ids = new Set(list.map((a) => a.id));
    this.anns = this.anns.filter((a) => !ids.has(a.id));
    D.annotations = D.annotations.filter((a) => !ids.has(a.id));
    if (undoable) this.undoStack.push({ t: "del", list });
    new Set(list.map((a) => a.page)).forEach((p) => this.changed(p));
    for (const a of list) await api("delete_annotation", { id: a.id });
  },
  async change(a, before) {
    this.undoStack.push({ t: "edit", before });
    this.changed(a.page);
    await api("upsert_annotation", { ann: a });
  },
  async undo() {
    const op = this.undoStack.pop();
    if (!op) return;
    if (op.t === "add") { const a = this.anns.find((x) => x.id === op.id); if (a) await this.drop([a], false); }
    else if (op.t === "del") for (const a of op.list) await this.create(a, false);
    else {
      const a = this.anns.find((x) => x.id === op.before.id);
      if (a) { Object.assign(a, op.before); await api("upsert_annotation", { ann: a }); this.changed(a.page); }
    }
    this.renderTools();
  },

  // ── drawing the pen strokes and text boxes of a page
  drawOver(i) {
    const p = this.pages[i], layer = $(".ink-layer", p?.el);
    if (!layer) return;
    const W = parseFloat(p.el.style.width), H = parseFloat(p.el.style.height);
    const mine = this.anns.filter((a) => a.page === i + 1);
    layer.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${mine.filter((a) => a.kind === "ink").map((a) =>
      a.strokes.map((s) => `<path d="${strokePath(s, W, H)}" stroke="${esc(a.color)}" stroke-width="${a.size * W}"/>`).join("")).join("")}</svg>`;
    mine.filter((a) => a.kind === "text" && a.id !== this.ed?.a.id).forEach((a) => layer.appendChild(this.textEl(a, W)));
    if (this.ed?.a.page === i + 1) layer.appendChild(this.ed.el);
  },
  textEl(a, W) {
    const el = document.createElement("div"), [x, y, w] = a.rects[0];
    el.className = "tx";
    el.dataset.tx = a.id;
    el.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%`;
    el.innerHTML = `<div class="tx-in" dir="auto"></div>`;
    el.firstChild.textContent = a.text;
    el.firstChild.style.cssText = `color:${a.color};font-size:${a.size * W}px`;
    return el;
  },

  // ── text boxes
  editText(a, pageEl) {
    this.commitText();
    const W = parseFloat(pageEl.style.width), el = this.textEl(a, W), inp = el.firstChild;
    $(`.tx[data-tx="${a.id}"]`, pageEl)?.remove();
    el.classList.add("editing");
    inp.contentEditable = "plaintext-only";
    inp.dataset.ph = t("rd_text_ph");
    el.insertAdjacentHTML("beforeend", `<span class="tx-grip" title="${t("rd_move")}">✥</span><span class="tx-size"></span><button class="tx-del" title="${t("delete")}">${ic("trash")}</button>`);
    this.ed = { a, el, inp, W, pageEl, before: structuredClone(a) };
    $(".ink-layer", pageEl).appendChild(el);
    inp.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") this.commitText();
    });
    inp.focus();
    const s = getSelection();
    s.selectAllChildren(inp);
    s.collapseToEnd();
    this.renderTools();
  },
  commitText() {
    const ed = this.ed;
    if (!ed) return;
    this.ed = null;
    const { a, el, inp, pageEl, before } = ed;
    a.text = inp.innerText.replace(/\s+$/, "");
    a.rects[0][3] = r4(el.offsetHeight / parseFloat(pageEl.style.height));
    el.remove();
    if (!a.id) { if (a.text.trim()) this.create(a); else this.renderTools(); return; }
    if (!a.text.trim()) { Object.assign(a, before); this.drop([a]); return; }
    if (JSON.stringify(a) !== JSON.stringify(before)) this.change(a, before);
    else { this.drawAnns(a.page - 1); this.renderTools(); }
  },

  // ── pointer
  at(e, pg) {
    const r = pg.getBoundingClientRect();
    return [clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height)];
  },
  /** Topmost annotation under a point: strokes and text first, then highlights. */
  hit(pg, [x, y], kinds) {
    const W = pg.clientWidth, H = pg.clientHeight, mine = this.anns.filter((a) => a.page === +pg.dataset.i + 1).reverse();
    const inside = (a) => a.rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh);
    const ink = (a) => a.strokes.some((s) => s.some((q, k) => segDist(x * W, y * H, [q[0] * W, q[1] * H], s[k + 1] ? [s[k + 1][0] * W, s[k + 1][1] * H] : [q[0] * W, q[1] * H]) < 9 + a.size * W / 2));
    for (const k of kinds) {
      const a = mine.find((m) => (m.kind || "") === k && (k === "ink" ? ink(m) : inside(m)));
      if (a) return a;
    }
    return null;
  },
  onDown(e) {
    if (e.button !== 0) return;
    const sc = $("#rdScroll"), pg = e.target.closest(".pg"), tx = e.target.closest(".tx"), ed = this.ed;
    // a finger: the browser still moves the focus after this event, so typing starts at the click that follows
    const typing = (fn) => { this.drag = { t: "none" }; if (e.pointerType === "touch") this.tap = fn; else fn(); };
    this.tap = null;
    const grab = (d) => { this.drag = d; sc.setPointerCapture(e.pointerId); };
    if (ed && tx === ed.el) {
      if (e.target.closest(".tx-del")) {
        this.drag = { t: "none" };
        this.ed = null; ed.el.remove();
        if (ed.a.id) { Object.assign(ed.a, ed.before); this.drop([ed.a]); } else this.renderTools();
      } else if (e.target.closest(".tx-grip")) grab({ t: "move", pg: ed.pageEl, from: this.at(e, ed.pageEl), r: [...ed.a.rects[0]] });
      else if (e.target.closest(".tx-size")) grab({ t: "width", pg: ed.pageEl, from: this.at(e, ed.pageEl), r: [...ed.a.rects[0]] });
      return;
    }
    if (ed) { this.commitText(); this.drag = { t: "none" }; return; } // clicking away only finishes the text
    if (!pg || e.target.closest(".pg-notes") || !$(".ink-layer", pg)) return;
    const pt = this.at(e, pg), page = +pg.dataset.i + 1;
    if (tx && (this.tool === "select" || this.tool === "text")) {
      return typing(() => this.editText(this.anns.find((a) => a.id === tx.dataset.tx), pg));
    }
    if (this.tool === "text") {
      const w = MOBILE ? 0.5 : 0.34, x = D.settings.lang === "en" ? Math.min(pt[0], 1 - w) : Math.max(0, pt[0] - w); // Arabic grows leftwards from the click
      const size = TX_SIZES[this.txSize];
      const y = Math.max(0, pt[1] - size * TX_LINE * pg.clientWidth / pg.clientHeight / 2);
      typing(() => this.editText({ id: "", kind: "text", page, rects: [[r4(Math.max(0, x)), r4(y), w, 0]], text: "", color: this.inkColor, size }, pg));
    } else if (this.tool === "pen") {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("stroke", this.inkColor);
      path.setAttribute("stroke-width", PEN_SIZES[this.penSize] * pg.clientWidth);
      $(".ink-layer svg", pg).appendChild(path);
      grab({ t: "pen", pg, page, pts: [pt], path });
      this.onMove(e);
    } else if (this.tool === "erase") {
      grab({ t: "erase", pg, gone: [] });
      this.onMove(e);
    } else if (this.tool === "hl" && e.pointerType === "touch" && e.target.closest(".textLayer span")) {
      // a finger doesn't select by dragging: do it ourselves
      const c = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (c) grab({ t: "sel", pg, c });
    } else if (this.tool === "hl" && !e.target.closest(".textLayer span")) {
      const box = document.createElement("div");
      box.className = "hl-drag";
      box.style.background = this.hlColor;
      pg.appendChild(box);
      grab({ t: "area", pg, page, from: pt, box });
    }
  },
  onMove(e) {
    const d = this.drag;
    if (!d?.pg) return;
    const pt = this.at(e, d.pg), W = d.pg.clientWidth, H = d.pg.clientHeight;
    if (d.t === "pen") {
      if (e.shiftKey) d.pts = [d.pts[0], pt];
      else for (const c of (e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e])) {
        const q = this.at(c, d.pg), l = d.pts[d.pts.length - 1];
        if (Math.hypot((q[0] - l[0]) * W, (q[1] - l[1]) * H) > 2) d.pts.push(q);
      }
      d.path.setAttribute("d", strokePath(d.pts, W, H));
    } else if (d.t === "erase") {
      const a = this.hit(d.pg, pt, ["ink", "text", ""]);
      if (!a) return;
      d.gone.push(a);
      this.anns = this.anns.filter((x) => x !== a);
      this.drawAnns(a.page - 1);
    } else if (d.t === "sel") {
      const c = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (c && c.startContainer.parentElement?.closest(".textLayer")) getSelection().setBaseAndExtent(d.c.startContainer, d.c.startOffset, c.startContainer, c.startOffset);
    } else if (d.t === "area") {
      d.r = [Math.min(d.from[0], pt[0]), Math.min(d.from[1], pt[1]), Math.abs(pt[0] - d.from[0]), Math.abs(pt[1] - d.from[1])];
      d.box.style.cssText += `;left:${d.r[0] * 100}%;top:${d.r[1] * 100}%;width:${d.r[2] * 100}%;height:${d.r[3] * 100}%`;
    } else if (this.ed && (d.t === "move" || d.t === "width")) {
      const r = this.ed.a.rects[0], dx = pt[0] - d.from[0], dy = pt[1] - d.from[1], rtl = D.settings.lang !== "en";
      if (d.t === "move") {
        r[0] = r4(Math.max(0, Math.min(1 - r[2], d.r[0] + dx)));
        r[1] = r4(Math.max(0, Math.min(0.99, d.r[1] + dy)));
      } else if (rtl) { // the free edge is on the left, the right edge stays put
        const right = d.r[0] + d.r[2];
        r[0] = r4(Math.max(0, Math.min(right - 0.06, d.r[0] + dx)));
        r[2] = r4(right - r[0]);
      } else r[2] = r4(Math.max(0.06, Math.min(1 - r[0], d.r[2] + dx)));
      this.ed.el.style.cssText = `left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%`;
    }
  },
  onUp() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.t === "pen") this.create({ kind: "ink", page: d.page, color: this.inkColor, size: PEN_SIZES[this.penSize], strokes: [d.pts.map(([x, y]) => [r4(x), r4(y)])] });
    else if (d.t === "sel") this.onSelect();
    else if (d.t === "erase" && d.gone.length) this.drop(d.gone);
    else if (d.t === "area") {
      d.box.remove();
      if (d.r && d.r[2] * d.pg.clientWidth > 8 && d.r[3] * d.pg.clientHeight > 8) this.create({ page: d.page, color: this.hlColor, rects: [d.r.map(r4)] });
    }
  },
  /** A second finger came down: it's a zoom, not a stroke. */
  cancelDrag() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    d.path?.remove();
    d.box?.remove();
    if (d.gone?.length) { this.anns.push(...d.gone); this.drawAnns(d.gone[0].page - 1); }
    if (d.t === "sel") getSelection().removeAllRanges();
  },
  bindTools() {
    const sc = $("#rdScroll");
    sc.addEventListener("pointerdown", (e) => this.onDown(e));
    sc.addEventListener("pointermove", (e) => this.onMove(e));
    sc.addEventListener("pointerup", () => this.onUp());
    sc.addEventListener("pointercancel", () => { this.tap = null; this.onUp(); });
    sc.addEventListener("mousedown", (e) => { if (this.drag) e.preventDefault(); }); // no text selection while drawing
    $("#rdTools").addEventListener("mousedown", (e) => e.preventDefault()); // keep typing while changing colour
    sc.addEventListener("click", (e) => { // a click on a highlight opens its note
      if (this.tap) { const fn = this.tap; this.tap = null; return fn(); }
      const pg = e.target.closest(".pg");
      if (this.tool !== "select" || !pg || this.ed || e.target.closest(".tx,[data-ann]") || getSelection().toString()) return;
      const a = this.hit(pg, this.at(e, pg), [""]);
      if (a) this.focusNote(a.id);
    });
    this._key = (e) => {
      if ($("#modalRoot").children.length) return;
      if (e.key === "Escape" && this.tool !== "select" && !this.ed) { e.stopPropagation(); this.setTool("select"); }
      else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ" && !e.target.closest("input,textarea,[contenteditable]")) { e.preventDefault(); this.undo(); }
    };
    document.addEventListener("keydown", this._key, true);
  },

  /** Picture of a highlighted area for the side list (scanned pages have no text to quote). */
  async crop(a) {
    if (this.crops[a.id]) return this.crops[a.id];
    const page = await this.doc.getPage(a.page), [x, y, w, h] = a.rects[0];
    const one = page.getViewport({ scale: 1 }), s = Math.min(4, 560 / (w * one.width));
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * one.width * s);
    c.height = Math.ceil(h * one.height * s);
    await page.render({ canvasContext: c.getContext("2d"), viewport: page.getViewport({ scale: s, offsetX: -x * one.width * s, offsetY: -y * one.height * s }) }).promise;
    return (this.crops[a.id] = c.toDataURL("image/jpeg", 0.85));
  },
  async fillCrops() {
    const doc = this.doc;
    for (const img of $$("#rdSide img[data-crop]")) {
      const a = this.anns.find((x) => x.id === img.dataset.crop);
      if (!doc || this.doc !== doc) return;
      if (a) try { img.src = await this.crop(a); } catch (e) { console.warn(e); }
    }
  },

  // ── saving a copy
  /** Draws one text box on a canvas with the same line breaks the screen shows. */
  paintText(ctx, a, W, H) {
    const el = this.textEl(a, W), inp = el.firstChild, host = document.createElement("div");
    host.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;visibility:hidden;direction:ltr`;
    host.appendChild(el);
    document.body.appendChild(host);
    const rtl = getComputedStyle(inp).direction === "rtl", node = inp.firstChild, box = inp.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(inp).paddingLeft), range = document.createRange(), lines = [];
    for (let i = 0; i < a.text.length; i++) {
      if (a.text[i] === "\n") { lines.push(null); continue; }
      range.setStart(node, i); range.setEnd(node, i + 1);
      const r = [...range.getClientRects()].pop(), l = lines[lines.length - 1];
      if (l && (!r || r.width === 0 || Math.abs(r.top - l.top) < 3)) l.s += a.text[i];
      else if (r) lines.push({ top: r.top, s: a.text[i] });
    }
    host.remove();
    ctx.font = `600 ${a.size * W}px ${TX_FONT}`;
    ctx.fillStyle = a.color;
    ctx.direction = rtl ? "rtl" : "ltr";
    ctx.textAlign = rtl ? "right" : "left";
    ctx.textBaseline = "alphabetic";
    const up = ctx.measureText("أg").fontBoundingBoxAscent;
    lines.filter(Boolean).forEach((l) => ctx.fillText(l.s.trim(), rtl ? box.right - pad : box.left + pad, l.top + up));
  },
  async exportPages() {
    const out = [];
    for (const n of [...new Set(this.anns.map((a) => a.page))].sort((x, y) => x - y)) {
      const mine = this.anns.filter((a) => a.page === n), page = await this.doc.getPage(n), vp = page.getViewport({ scale: 1 });
      // page-fraction space (y up) → PDF user space, whatever the rotation or crop
      const o = vp.convertToPdfPoint(0, vp.height), px = vp.convertToPdfPoint(vp.width, vp.height), py = vp.convertToPdfPoint(0, 0);
      const over = mine.filter((a) => a.kind === "ink" || a.kind === "text");
      let overlay = "";
      if (over.length) {
        const s = 2400 / Math.max(vp.width, vp.height), c = document.createElement("canvas");
        c.width = Math.round(vp.width * s); c.height = Math.round(vp.height * s);
        const ctx = c.getContext("2d");
        ctx.lineCap = ctx.lineJoin = "round";
        for (const a of over) {
          if (a.kind === "text") { this.paintText(ctx, a, c.width, c.height); continue; }
          ctx.strokeStyle = a.color;
          ctx.lineWidth = a.size * c.width;
          a.strokes.forEach((q) => ctx.stroke(new Path2D(strokePath(q, c.width, c.height))));
        }
        overlay = c.toDataURL("image/png").split(",")[1];
      }
      const marks = mine.filter((a) => !a.kind);
      out.push({
        page: n, matrix: [px[0] - o[0], px[1] - o[1], py[0] - o[0], py[1] - o[1], o[0], o[1]], overlay,
        rects: marks.flatMap((a) => a.rects.map((rect) => ({ rect, color: a.color }))),
        notes: marks.filter((a) => a.note.trim()).map((a, k) => ({ x: a.rects[0] ? a.rects[0][0] : 0.02, y: a.rects[0] ? a.rects[0][1] : 0.02 + k * 0.04, text: a.note.trim() })),
      });
    }
    return out;
  },
  async savePdf() {
    this.commitText();
    if (!this.anns.length) return toast(t("rd_nothing"), true);
    try {
      const name = this.file.name.replace(/\.[^.]+$/, "") + t("rd_copy_suffix") + ".pdf";
      const saved = await api("annotate_pdf", { path: this.file.path, name, pages: await this.exportPages() });
      if (saved) toast(t("rd_saved") + " " + saved.split(/[\\/]/).pop());
    } catch (e) { console.error(e); toast(t("rd_save_error"), true); }
  },
});
