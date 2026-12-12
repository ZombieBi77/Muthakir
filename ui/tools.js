"use strict";
/* Downloads inbox · offline PDF tools · Wi-Fi drop from the phone */

const rid = () => Math.random().toString(36).slice(2, 10);

/** Same idea as the Rust normaliser: unify Arabic letter forms, drop diacritics, lowercase. */
function norm(s) {
  return String(s || "").normalize("NFKC").replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).toLowerCase();
}

// ───────────────────────── Inbox: new files in Downloads ─────────────────────────
/** Guess subject / lecture / clean title from a downloaded file name. */
function suggest(fileName) {
  const base = fileName.replace(/\.[^.]+$/, "");
  const n = norm(base).replace(/[_\-.()[\]]+/g, " ");
  let best = null, bestScore = 0;
  for (const s of D.subjects) {
    let score = 0;
    if (s.code && n.replace(/\s/g, "").includes(norm(s.code).replace(/\s/g, ""))) score += 5;
    else if (s.code) { const pre = norm(s.code).match(/^[a-z]{3,}/)?.[0]; if (pre && n.includes(pre)) score += 3; } // "PHYS101" ↔ "Physics"
    for (const w of norm(s.name).split(/\s+/).filter((w) => w.length >= 3)) {
      const stem = w.replace(/^ال/, "");
      if (n.includes(stem)) score += stem.length >= 4 ? 2 : 1;
    }
    if (score > bestScore) { bestScore = score; best = s; }
  }
  // "(1)" is the browser's duplicate marker, not a lecture number; "_" counts as a space
  const clean = base.replace(/\s*\(\d+\)\s*$/, "").replace(/_/g, " ");
  const m = /(?:lec(?:ture)?|محاضره|محاضرة|ch(?:apter)?|l)\s*[-#.]?\s*(\d{1,2})(?!\d)/i.exec(clean) || /(?:^|\D)(\d{1,2})(?!\d)/.exec(clean.replace(/[A-Za-z]+\d{3,}/g, ""));
  const number = m ? +m[1] : 0;
  const subject = best || D.subjects[0];
  const lec = subject && number ? lecturesOf(subject.id).find((l) => l.number === number) : null;
  const title = base.replace(/[_]+/g, " ").replace(/\s*\(\d+\)\s*$/, "").replace(/\s{2,}/g, " ").trim();
  return { subjectId: subject?.id || "", lecture: lec ? lec.id : number ? "new" : "general", number, title, name: title + (fileName.match(/\.[^.]+$/)?.[0] || ""), suggested: !!best };
}

const Inbox = {
  items: [],
  push(f) {
    if (!D.subjects.length || this.items.some((x) => x.path === f.path)) return;
    this.items.push({ ...f, ...suggest(f.name), id: rid() });
    this.render();
    Sound.done(); // gentle "new file" ping
  },
  remove(id, ok) {
    const el = $(`.inb[data-id="${id}"]`);
    this.items = this.items.filter((x) => x.id !== id);
    if (!el) return this.render();
    el.classList.add(ok ? "done" : "out");
    setTimeout(() => this.render(), ok ? 900 : 320);
  },
  render() {
    $("#inbox").innerHTML = this.items.map((it) => {
      const s = subj(it.subjectId);
      const ext = (it.name.split(".").pop() || "").toUpperCase().slice(0, 4);
      const subs = [...D.subjects].sort((a, b) => (b.id === it.subjectId) - (a.id === it.subjectId));
      return `<div class="inb" data-id="${it.id}">
        <div class="inb-h"><span class="ext" style="background:${EXT_COLORS[it.kind] || EXT_COLORS.other}">${esc(ext)}</span>
          <div class="grow"><b>${t("inbox_title")}</b><div class="muted nm" title="${esc(it.path)}">${esc(it.name)} · ${fmtSize(it.size)}</div></div>
          <button class="btn icon sm ghost" data-ib="ignore" title="${t("ignore")}">${ic("x")}</button></div>
        <div class="inb-q">${t("inbox_ask")}</div>
        <div class="inb-subs">${subs.map((x) => `<button class="f-sub ${x.id === it.subjectId ? "on" : ""}" data-ib="sub" data-v="${x.id}" style="--c:${x.color}">${x.icon} ${esc(x.name)}${x.id === it.subjectId && it.suggested ? ` <span class="sug">✨</span>` : ""}</button>`).join("")}</div>
        <select class="input" data-ib="lec">
          ${lecturesOf(it.subjectId).map((l) => `<option value="${l.id}" ${l.id === it.lecture ? "selected" : ""}>${l.number}. ${esc(l.title)}</option>`).join("")}
          <option value="new" ${it.lecture === "new" ? "selected" : ""}>➕ ${t("new_lecture_from")}${it.number ? " " + it.number : ""}: ${esc(it.title)}</option>
          <option value="general" ${it.lecture === "general" ? "selected" : ""}>📁 ${t("general_files_opt")}</option>
        </select>
        <input class="input" data-ib="name" value="${esc(it.name)}" title="${t("file_name")}">
        <div class="inb-a"><button class="btn sm ghost" data-ib="ignore">${t("ignore")}</button><div style="flex:1"></div>
          <button class="btn sm" data-ib="copy">${t("copy_keep")}</button><button class="btn sm primary" data-ib="move">${ic("check")}${t("move")}${s ? " → " + s.icon : ""}</button></div>
      </div>`;
    }).join("");
  },
  async run(id, keep) {
    const it = this.items.find((x) => x.id === id);
    const el = $(`.inb[data-id="${id}"]`);
    it.name = $("[data-ib=name]", el).value.trim() || it.name;
    it.lecture = $("[data-ib=lec]", el).value;
    $$("button", el).forEach((b) => (b.disabled = true));
    try {
      let lectureId = it.lecture;
      if (lectureId === "new") {
        const l = await api("upsert_lecture", { lecture: { id: "", subjectId: it.subjectId, title: it.title, number: it.number || 0, date: todayStr(), notes: "", formulas: "", done: false, status: "new", files: [], links: [] } });
        lectureId = l.id;
      }
      await api("import_external", { path: it.path, target: { subjectId: it.subjectId, lectureId: lectureId === "general" ? null : lectureId }, name: it.name, keepOriginal: keep });
      this.remove(id, true);
      after(t("moved_to", { s: subj(it.subjectId)?.name || "" }));
    } catch (e) {
      toast(String(e), true);
      $$("button", el).forEach((b) => (b.disabled = false));
    }
  },
};

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ib]");
  if (!b || b.tagName === "SELECT" || b.tagName === "INPUT") return;
  const id = b.closest(".inb").dataset.id;
  const it = Inbox.items.find((x) => x.id === id);
  if (b.dataset.ib === "ignore") Inbox.remove(id, false);
  else if (b.dataset.ib === "sub") {
    it.subjectId = b.dataset.v;
    const lec = it.number ? lecturesOf(it.subjectId).find((l) => l.number === it.number) : null;
    it.lecture = lec ? lec.id : it.number ? "new" : "general";
    it.suggested = false;
    it.name = $(`.inb[data-id="${id}"] [data-ib=name]`).value;
    Inbox.render();
  } else if (b.dataset.ib === "move") Inbox.run(id, false);
  else if (b.dataset.ib === "copy") Inbox.run(id, true);
});

// ───────────────────────── Library picker ─────────────────────────
/** Pick files already in the app (kind: "pdf" | "image"). Resolves to [{path, name}]. */
function pickLibrary(kind, multi = true) {
  return new Promise((res) => {
    const groups = [];
    for (const s of D.subjects) {
      const g = [];
      s.files.filter((f) => f.kind === kind).forEach((f) => g.push([t("general"), f]));
      lecturesOf(s.id).forEach((l) => l.files.filter((f) => f.kind === kind).forEach((f) => g.push([`${l.number}. ${l.title}`, f])));
      if (g.length) groups.push([s, g]);
    }
    const m = openModal(`<h2>${t("choose_files")}</h2>
      ${groups.length ? `<div class="lib">${groups.map(([s, g]) => `<div class="lib-g"><div class="lib-s"><span class="dot" style="background:${s.color}"></span>${s.icon} ${esc(s.name)}</div>
        ${g.map(([where, f]) => `<label class="lib-f"><input type="${multi ? "checkbox" : "radio"}" name="lib" value="${esc(f.path)}" data-name="${esc(f.name)}">
          ${kind === "image" ? `<img src="${esc(fileSrc(f.path))}" alt="">` : `<span class="ext" style="background:${EXT_COLORS.pdf}">PDF</span>`}
          <span class="grow"><b>${esc(f.name)}</b><small class="muted">${esc(where)}</small></span></label>`).join("")}</div>`).join("")}</div>`
        : `<div class="empty" style="padding:24px"><div class="art">🗂️</div><p>${t("no_files")}</p></div>`}
      <div class="actions"><button class="btn" id="lbNo">${t("cancel")}</button><button class="btn primary" id="lbYes">${ic("check")}${t("choose")}</button></div>`, "wide");
    $("#lbNo", m).onclick = () => { closeModal(); res([]); };
    $("#lbYes", m).onclick = () => {
      const sel = $$("input[name=lib]:checked", m).map((i) => ({ path: i.value, name: i.dataset.name }));
      closeModal();
      res(sel);
    };
  });
}

async function pickFromPC(kind) {
  const paths = await api("pick_paths", { kind });
  return paths.map((p) => ({ path: p, name: p.split(/[\\/]/).pop() }));
}

// ───────────────────────── PDF tools page ─────────────────────────
const PT = {
  tool: "merge", items: [], name: "", target: null, a4: true, enhance: false, busy: false, result: null,
  ex: { path: "", name: "", total: 0, pages: new Set(), thumbs: [] },
};
const TOOLS = [["merge", "📚", "#7c6cff"], ["extract", "✂️", "#f97316"], ["images", "🖼️", "#10b981"]];

function defaultTarget() {
  if (PT.target && subj(PT.target.subjectId)) return PT.target;
  const sid = st.subjectId && subj(st.subjectId) ? st.subjectId : D.subjects[0]?.id;
  return (PT.target = { subjectId: sid || "", lectureId: null });
}

function viewTools() {
  const tool = PT.tool;
  const tg = defaultTarget();
  let body = "";
  if (tool === "extract") body = extractPanel();
  else body = `<div class="pt-src">
      <div class="pt-src-h"><b>${t("sources")}</b><span class="muted" style="font-size:12px">${PT.items.length > 1 ? t("drag_order") : ""}</span><div style="flex:1"></div>
        <button class="btn sm" data-act="ptAddApp">${ic("book")}${t("add_from_app")}</button><button class="btn sm" data-act="ptAddPC">${ic("folder")}${t("add_from_pc")}</button></div>
      ${tool === "images"
        ? `<div class="pt-imgs" id="ptList">${PT.items.map((f, i) => `<div class="pt-img" draggable="true" data-i="${i}" style="--i:${i}"><img src="${esc(fileSrc(f.path))}" alt="" style="${PT.enhance ? "filter:grayscale(1) contrast(1.6) brightness(1.1)" : ""}"><span class="pt-n">${i + 1}</span><button data-act="ptRemove" data-i="${i}">${ic("x")}</button></div>`).join("")}</div>`
        : `<div class="pt-list" id="ptList">${PT.items.map((f, i) => `<div class="pt-row" draggable="true" data-i="${i}" style="--i:${i}"><span class="grip">⋮⋮</span><span class="ext" style="background:${EXT_COLORS.pdf}">PDF</span><span class="grow" title="${esc(f.path)}">${esc(f.name)}</span>
            <button class="btn icon sm ghost" data-act="ptMove" data-i="${i}" data-d="-1">↑</button><button class="btn icon sm ghost" data-act="ptMove" data-i="${i}" data-d="1">↓</button><button class="btn icon sm ghost danger" data-act="ptRemove" data-i="${i}">${ic("x")}</button></div>`).join("")}</div>`}
      ${PT.items.length ? "" : `<div class="pt-empty">${tool === "images" ? "🖼️" : "📄"}<span>${t(tool === "images" ? "need_one" : "need_two")}</span></div>`}
    </div>
    ${tool === "images" ? `<div class="pt-opts"><div class="chips"><div class="chip ${PT.a4 ? "on" : ""}" data-act="ptA4" data-v="1">${t("page_a4")}</div><div class="chip ${PT.a4 ? "" : "on"}" data-act="ptA4" data-v="0">${t("page_orig")}</div></div>
      <div class="set-row" style="flex:1;justify-content:flex-end;gap:10px"><span>${t("scan_look")}</span><div class="switch ${PT.enhance ? "on" : ""}" data-act="ptEnhance"></div></div></div>` : ""}`;
  return `<div class="page-head"><div><h1>${t("nav_tools")}</h1><p>${t("tools_sub")}</p></div></div>
    <div class="pt-tools stagger">${TOOLS.map(([k, e, c]) => `<div class="pt-tool ${tool === k ? "on" : ""}" data-act="ptTool" data-t="${k}" style="--c:${c}"><span class="pt-e">${e}</span><div><b>${t("t_" + k)}</b><span>${t("t_" + k + "_d")}</span></div></div>`).join("")}</div>
    <div class="card pt-panel" style="--c:${TOOLS.find((x) => x[0] === tool)[2]}">
      ${body}
      <div class="pt-out">
        <div class="field"><label>${t("output_name")}</label><input class="input" id="ptName" value="${esc(PT.name || defaultName())}"></div>
        <div class="field"><label>${t("save_to")}</label><div class="row">
          <select class="input" id="ptSubj">${D.subjects.map((s) => `<option value="${s.id}" ${s.id === tg.subjectId ? "selected" : ""}>${s.icon} ${esc(s.name)}</option>`).join("")}</select>
          <select class="input" id="ptLec"><option value="">📁 ${t("general_files_opt")}</option>${lecturesOf(tg.subjectId).map((l) => `<option value="${l.id}" ${l.id === tg.lectureId ? "selected" : ""}>${l.number}. ${esc(l.title)}</option>`).join("")}</select></div></div>
        <button class="btn primary big pt-run" data-act="ptRun" ${PT.busy ? "disabled" : ""}>${PT.busy ? `<span class="spinner sm"></span>${t("working")}` : ic("zap") + t("run_" + tool)}</button>
      </div>
      ${PT.result ? `<div class="pt-result"><div class="check-big sm"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <div class="grow"><b>${t("tool_done", { n: PT.result.pages })}</b><div class="muted">${esc(PT.result.file.name)} · ${fmtSize(PT.result.file.size)}</div></div>
        <button class="btn primary" data-act="ptOpen">${ic("external")}${t("open_result")}</button></div>` : ""}
    </div>`;
}

function defaultName() {
  const s = subj(defaultTarget().subjectId);
  if (PT.tool === "merge") return `${s ? s.name + " - " : ""}${L === I18N.en ? "all handouts" : "الملازم كاملة"}.pdf`;
  if (PT.tool === "extract") return `${(PT.ex.name || "").replace(/\.pdf$/i, "")} - ${L === I18N.en ? "exam pages" : "صفحات الامتحان"}.pdf`;
  return `${L === I18N.en ? "Notebook" : "الدفتر"} ${todayStr()}.pdf`;
}

function extractPanel() {
  const ex = PT.ex;
  if (!ex.path) return `<div class="pt-src"><div class="pt-empty">✂️<span>${t("pick_pdf")}</span>
      <div style="display:flex;gap:8px;margin-top:8px"><button class="btn sm" data-act="ptAddApp">${ic("book")}${t("add_from_app")}</button><button class="btn sm" data-act="ptAddPC">${ic("folder")}${t("add_from_pc")}</button></div></div></div>`;
  return `<div class="pt-src">
    <div class="pt-src-h"><span class="ext" style="background:${EXT_COLORS.pdf}">PDF</span><b class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ex.name)}</b>
      <button class="btn sm ghost" data-act="ptAddApp">${t("change")}</button></div>
    <div class="row" style="align-items:center;margin-bottom:10px"><input class="input" id="ptRange" placeholder="${t("pages_hint")}" value="${esc(rangeText(ex.pages))}" style="flex:2;direction:ltr">
      <span class="muted" style="flex:0 0 auto" id="ptSelN">${t("pages_sel", { n: ex.pages.size })}</span>
      <button class="btn sm" data-act="ptAll" style="flex:0 0 auto">${t("select_all")}</button><button class="btn sm ghost" data-act="ptNone" style="flex:0 0 auto">${t("select_none")}</button></div>
    <div class="pt-thumbs" id="ptThumbs">${Array.from({ length: ex.total }, (_, i) => `<div class="pt-th ${ex.pages.has(i + 1) ? "on" : ""}" data-act="ptPage" data-p="${i + 1}">${ex.thumbs[i] ? `<img src="${ex.thumbs[i]}" alt="">` : `<span class="spinner sm"></span>`}<span class="pt-pn">${i + 1}</span><span class="pt-ck">✓</span></div>`).join("")}</div>
  </div>`;
}

const rangeText = (set) => {
  const a = [...set].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i ? `${a[i]}-${a[j]}` : `${a[i]}`);
    i = j;
  }
  return out.join(", ");
};
const parseRange = (txt, max) => {
  const s = new Set();
  for (const part of txt.split(/[,،\s]+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let p = Math.min(a, b); p <= Math.max(a, b) && p <= max; p++) if (p >= 1) s.add(p);
  }
  return s;
};

async function loadExtract(file) {
  Object.assign(PT.ex, { path: file.path, name: file.name, total: 0, pages: new Set(), thumbs: [] });
  PT.name = "";
  PT.result = null;
  renderMain(false);
  try {
    const lib = await Reader.lib();
    const buf = T ? await T.core.invoke("read_file", { path: file.path }) : await (await fetch(file.path)).arrayBuffer();
    const doc = await lib.getDocument({ data: new Uint8Array(buf), cMapUrl: "vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "vendor/pdfjs/standard_fonts/" }).promise;
    PT.ex.total = doc.numPages;
    renderMain(false);
    for (let i = 1; i <= Math.min(doc.numPages, 400); i++) {
      if (PT.ex.path !== file.path) break; // another file was chosen
      const page = await doc.getPage(i);
      const vp0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 150 / vp0.width });
      const c = document.createElement("canvas");
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      PT.ex.thumbs[i - 1] = c.toDataURL("image/jpeg", 0.7);
      const cell = $(`.pt-th[data-p="${i}"]`);
      if (cell) cell.innerHTML = `<img src="${PT.ex.thumbs[i - 1]}" alt=""><span class="pt-pn">${i}</span><span class="pt-ck">✓</span>`;
    }
    doc.destroy();
  } catch (e) { console.error(e); toast(t("rd_error"), true); }
}

function syncTargetFromUI() {
  const s = $("#ptSubj"), l = $("#ptLec"), n = $("#ptName");
  if (s) PT.target = { subjectId: s.value, lectureId: l?.value || null };
  if (n) PT.name = n.value;
}

document.addEventListener("change", (e) => {
  if (e.target.id === "ptSubj") { PT.target = { subjectId: e.target.value, lectureId: null }; PT.name = ""; renderMain(false); }
  if (e.target.id === "ptLec" || e.target.id === "ptName") syncTargetFromUI();
});
document.addEventListener("input", (e) => {
  if (e.target.id === "ptRange") {
    PT.ex.pages = parseRange(e.target.value, PT.ex.total);
    $$(".pt-th").forEach((c) => c.classList.toggle("on", PT.ex.pages.has(+c.dataset.p)));
    $("#ptSelN").textContent = t("pages_sel", { n: PT.ex.pages.size });
  }
});

// drag to reorder sources
let dragFrom = -1;
document.addEventListener("dragstart", (e) => { const r = e.target.closest?.("#ptList [draggable]"); if (r) { dragFrom = +r.dataset.i; r.classList.add("dragging"); } });
document.addEventListener("dragend", (e) => e.target.closest?.("#ptList [draggable]")?.classList.remove("dragging"));
document.addEventListener("dragover", (e) => { if (dragFrom >= 0 && e.target.closest?.("#ptList")) e.preventDefault(); });
document.addEventListener("drop", (e) => {
  const r = e.target.closest?.("#ptList [draggable]");
  if (dragFrom < 0 || !r) return;
  e.preventDefault();
  const to = +r.dataset.i;
  const [x] = PT.items.splice(dragFrom, 1);
  PT.items.splice(to, 0, x);
  dragFrom = -1;
  syncTargetFromUI();
  renderMain(false);
});

function openTool(tool, items = [], target = null) {
  if (Reader.isOpen()) Reader.close();
  if (st.lectureId) closeDrawer();
  Object.assign(PT, { tool, items: tool === "extract" ? [] : items, name: "", result: null, busy: false });
  if (target) PT.target = target;
  st.view = "tools";
  renderAll(true);
  if (tool === "extract" && items[0]) loadExtract(items[0]);
}

Object.assign(Actions, {
  ptTool: (el) => { syncTargetFromUI(); PT.tool = el.dataset.t; PT.items = []; PT.name = ""; PT.result = null; renderMain(false); },
  ptAddApp: async () => {
    syncTargetFromUI();
    const kind = PT.tool === "images" ? "image" : "pdf";
    const got = await pickLibrary(kind, PT.tool !== "extract");
    if (PT.tool === "extract") { if (got[0]) loadExtract(got[0]); return; }
    PT.items.push(...got.filter((g) => !PT.items.some((x) => x.path === g.path)));
    renderMain(false);
  },
  ptAddPC: async () => {
    syncTargetFromUI();
    const got = await pickFromPC(PT.tool === "images" ? "image" : "pdf");
    if (PT.tool === "extract") { if (got[0]) loadExtract(got[0]); return; }
    PT.items.push(...got.filter((g) => !PT.items.some((x) => x.path === g.path)));
    renderMain(false);
  },
  ptRemove: (el) => { syncTargetFromUI(); PT.items.splice(+el.dataset.i, 1); renderMain(false); },
  ptMove: (el) => {
    syncTargetFromUI();
    const i = +el.dataset.i, j = i + +el.dataset.d;
    if (j < 0 || j >= PT.items.length) return;
    [PT.items[i], PT.items[j]] = [PT.items[j], PT.items[i]];
    renderMain(false);
  },
  ptA4: (el) => { syncTargetFromUI(); PT.a4 = el.dataset.v === "1"; renderMain(false); },
  ptEnhance: () => { syncTargetFromUI(); PT.enhance = !PT.enhance; renderMain(false); },
  ptPage: (el) => {
    const p = +el.dataset.p;
    PT.ex.pages.has(p) ? PT.ex.pages.delete(p) : PT.ex.pages.add(p);
    el.classList.toggle("on");
    $("#ptRange").value = rangeText(PT.ex.pages);
    $("#ptSelN").textContent = t("pages_sel", { n: PT.ex.pages.size });
  },
  ptAll: () => { syncTargetFromUI(); PT.ex.pages = new Set(Array.from({ length: PT.ex.total }, (_, i) => i + 1)); renderMain(false); },
  ptNone: () => { syncTargetFromUI(); PT.ex.pages = new Set(); renderMain(false); },
  ptRun: async () => {
    syncTargetFromUI();
    const target = { subjectId: PT.target.subjectId, lectureId: PT.target.lectureId || null };
    const name = PT.name || defaultName();
    if (PT.tool === "merge" && PT.items.length < 2) return toast(t("need_two"), true);
    if (PT.tool === "images" && !PT.items.length) return toast(t("need_one"), true);
    if (PT.tool === "extract" && (!PT.ex.path || !PT.ex.pages.size)) return toast(t("pick_pdf"), true);
    PT.busy = true; PT.result = null; renderMain(false);
    try {
      if (PT.tool === "merge") PT.result = await api("pdf_merge", { paths: PT.items.map((x) => x.path), target, name });
      else if (PT.tool === "extract") PT.result = await api("pdf_extract", { path: PT.ex.path, pages: [...PT.ex.pages].sort((a, b) => a - b), target, name });
      else PT.result = await api("images_to_pdf", { paths: PT.items.map((x) => x.path), target, name, a4: PT.a4, enhance: PT.enhance });
      await refresh();
      confetti();
    } catch (e) { toast(String(e), true); }
    PT.busy = false;
    renderMain(false);
    renderSidebar();
  },
  ptOpen: () => openViewer(PT.result.file.path, "pdf", PT.result.file.name),
  // entry points from a lecture
  toolImages: (el) => { const l = D.lectures.find((x) => x.id === el.dataset.id); openTool("images", l.files.filter((f) => f.kind === "image").map((f) => ({ path: f.path, name: f.name })), { subjectId: l.subjectId, lectureId: l.id }); },
  toolMerge: (el) => { const l = D.lectures.find((x) => x.id === el.dataset.id); openTool("merge", l.files.filter((f) => f.kind === "pdf").map((f) => ({ path: f.path, name: f.name })), { subjectId: l.subjectId, lectureId: l.id }); },
  toolExtract: (el) => { const f = allFiles().find((x) => x.path === el.dataset.path); const o = ownerOf(f); openTool("extract", [{ path: f.path, name: f.name }], o ? { subjectId: o.subjectId, lectureId: o.lectureId || null } : null); },
  wifiOpen: (el) => wifiOpen(JSON.parse(el.dataset.target)),
  pickWatchFolder: async () => {
    const f = await api("pick_folder");
    if (!f) return;
    $("#watchPath").textContent = await api("set_watch", { enabled: D.settings.watchEnabled, folder: f });
    D.settings.watchFolder = f;
  },
  resetWatchFolder: async () => { $("#watchPath").textContent = await api("set_watch", { enabled: D.settings.watchEnabled, folder: "" }); D.settings.watchFolder = ""; },
  toggleWatch: async (el) => {
    D.settings.watchEnabled = !D.settings.watchEnabled;
    el.classList.toggle("on", D.settings.watchEnabled);
    try { await api("set_watch", { enabled: D.settings.watchEnabled, folder: D.settings.watchFolder || "" }); } catch (e) { toast(String(e), true); }
  },
});

// ───────────────────────── Wi-Fi drop ─────────────────────────
const Wifi = { count: 0 };
async function wifiOpen(target) {
  const s = subj(target.subjectId), l = target.lectureId ? D.lectures.find((x) => x.id === target.lectureId) : null;
  const label = `${s?.name || ""}${l ? " › " + l.number + ". " + l.title : ""}`;
  let info;
  try { info = await api("wifi_start", { target, label }); } catch (e) { return toast(String(e), true); }
  Wifi.count = 0;
  const m = openModal(`<div class="wifi">
      <div class="wifi-qr"><div class="qr-box">${info.qr}</div><div class="scan-line"></div></div>
      <div class="wifi-side">
        <h2>📱 ${t("wifi_title")}</h2>
        <p class="muted">${t("wifi_sub")}</p>
        <div class="wifi-to">${t("wifi_to")}: <b>${s?.icon || ""} ${esc(label)}</b></div>
        <div class="path" style="margin:10px 0">${esc(info.url)}</div>
        <div class="wifi-status"><span class="pulse"></span><span id="wfStatus">${t("wifi_waiting")}</span></div>
        <div class="wifi-got" id="wfGot"></div>
        <div class="muted" style="font-size:11.5px;margin-top:10px">🛡️ ${t("wifi_firewall")}<br>⏱️ ${t("wifi_auto_stop")}</div>
        <div class="actions"><button class="btn primary" id="wfDone">${ic("check")}${t("close")}</button></div>
      </div></div>`, "wide", "wifi");
  $("#wfDone", m).onclick = closeModal;
}
function wifiReceived(file) {
  Wifi.count++;
  const box = $("#wfGot");
  if (box) {
    $("#wfStatus").textContent = t("wifi_got", { n: Wifi.count });
    box.insertAdjacentHTML("afterbegin", `<div class="wg">${file.kind === "image" ? `<img src="${esc(fileSrc(file.path))}" alt="">` : `<span class="ext" style="background:${EXT_COLORS[file.kind] || EXT_COLORS.other}">${esc(file.name.split(".").pop().toUpperCase().slice(0, 4))}</span>`}<span>${esc(file.name)}</span><b>✓</b></div>`);
  }
  toast(t("received", { name: file.name }));
  refreshSoon();
}
const refreshSoon = debounce(async () => { await refresh(); renderAll(false); }, 600);

if (T) {
  T.event.listen("watch-file", (e) => Inbox.push(e.payload));
  T.event.listen("drop-received", (e) => wifiReceived(e.payload));
}
