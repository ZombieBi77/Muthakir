"use strict";
/* Subject page: lectures, files, cheat sheet, past questions, exams, tracking. */

// ── subject detail
function viewSubject() {
  const s = subj(st.subjectId);
  const lec = lecturesOf(s.id);
  const exams = D.exams.filter((e) => e.subjectId === s.id).map((e) => ({ ...e, d: parseAt(e.at) })).sort((a, b) => a.d - b.d);
  const nQ = D.questions.filter((q) => q.subjectId === s.id).length;
  const tabs = [["lectures", "book", lec.length], ["files", "folder", matCount(s)], ["cheat", "sigma", cheatCount(s.id)], ["questions", "flame", nQ], ["exams", "target", exams.length], ["tracking", "user", absenceState(s).n]];
  let body = "";
  if (st.tab === "tracking") body = trackingView(s);
  else if (st.tab === "cheat") body = cheatView(s);
  else if (st.tab === "questions") body = questionsView(s);
  else
  if (st.tab === "lectures") {
    const pr = progressOf(lec);
    const f = st.filter || "all";
    const shown = f === "all" ? lec : lec.filter((l) => l.status === f);
    body = lec.length
      ? `<div class="card syl">
          <div class="syl-top"><div><div class="muted" style="font-size:12px;font-weight:600">${t("syllabus")}</div><div class="syl-pct">${pr.pct}%</div></div>
            <div class="legend">${STATUS.map(([k, c]) => `<span><i style="background:${c}"></i>${t("st_" + k)} <b>${pr.counts[k]}</b></span>`).join("")}</div></div>
          ${stackedBar(pr)}
        </div>
        <div style="display:flex;align-items:center;gap:10px;margin:14px 0 12px;flex-wrap:wrap">
          <div class="chips">${[["all", "var(--accent)"], ...STATUS].map(([k, c]) => `<div class="chip ${f === k ? "on" : ""}" data-act="lecFilter" data-f="${k}" ${f === k && k !== "all" ? `style="background:${c};border-color:${c}"` : ""}>${k === "all" ? t("filter_all") : t("st_" + k)} <span style="opacity:.7">${k === "all" ? lec.length : pr.counts[k]}</span></div>`).join("")}</div>
          <div style="flex:1"></div><button class="btn primary" data-act="addLecture">${ic("plus")}${t("add_lecture")}</button></div>
        <div class="stagger">${shown.map(lectureRow).join("")}</div>`
      : `<div class="empty"><div class="art">📝</div><h3>${t("no_lectures")}</h3><button class="btn primary" data-act="addLecture">${ic("plus")}${t("add_lecture")}</button></div>`;
  } else if (st.tab === "files") {
    body = materialsView(s);
  } else {
    body = `<div style="display:flex;justify-content:flex-end;margin-bottom:12px"><button class="btn primary" data-act="addExam" data-subject="${s.id}">${ic("plus")}${t("add_exam")}</button></div>
      <div class="stagger">${exams.map((e) => examRow(e)).join("") || `<div class="empty"><div class="art">🎯</div><p>${t("no_exams")}</p></div>`}</div>`;
  }
  return `<div class="subj-banner" style="background:${grad(s.color)}">
      <button class="btn icon" data-act="nav" data-v="subjects" title="${t("back")}" style="transform:scaleX(var(--flip,1))">${ic("back")}</button>
      <div class="emo">${s.icon}</div>
      <div style="flex:1"><h1>${esc(s.name)}</h1><div class="sub">${esc(s.code)} ${s.code ? "·" : ""} ${lec.length} ${t("lectures_count")} · ${progressOf(lec).pct}% ✓</div></div>
      <button class="btn" data-act="editSubject" data-id="${s.id}">${ic("edit")}${t("edit")}</button>
      <button class="btn icon" data-act="deleteSubject" data-id="${s.id}" title="${t("delete")}">${ic("trash")}</button>
    </div>
    ${resumeBanner(s)}
    <div class="tabs"><div class="tab-pill"></div>${tabs.map(([k, i, n]) => `<div class="tab ${st.tab === k ? "on" : ""}" data-act="subjTab" data-t="${k}">${ic(i)}${t({ files: "tab_materials", cheat: "tab_cheat", questions: "tab_questions", tracking: "tab_tracking" }[k] || k)} <span style="opacity:.7">${n}</span></div>`).join("")}</div>
    ${body}`;
}

function lectureRow(l) {
  const n = (k) => l.files.filter((f) => tabOfKind(f.kind) === k).length;
  return `<div class="lec" data-act="openLecture" data-id="${l.id}" style="--sc:${stColor(l.status)}">
    <div class="num">${l.number}</div>
    <div class="grow"><div class="t">${esc(l.title)}</div>
      <div class="s">${l.date ? `<span>${ic("calendar")}${fmt(parseAt(l.date), { day: "numeric", month: "short" })}</span>` : ""}${n("files") ? `<span>${ic("file")}${n("files")}</span>` : ""}${n("photos") ? `<span>${ic("image")}${n("photos")}</span>` : ""}${n("audio") ? `<span>${ic("mic")}${n("audio")}</span>` : ""}${l.links?.length ? `<span>${ic("link")}${l.links.length}</span>` : ""}${l.notes.trim() ? `<span>${ic("note")}</span>` : ""}${l.formulas.trim() ? `<span>${ic("sigma")}${l.formulas.trim().split("\n").filter(Boolean).length}</span>` : ""}</div></div>
    ${statusBadge(l)}
    <span class="muted" style="display:flex;transform:scaleX(calc(var(--flip,1) * -1))">${ic("back")}</span>
  </div>`;
}

function filesBlock(files, target) {
  const tg = esc(JSON.stringify(target));
  return `<div class="dropzone" data-act="pickFiles" data-target="${tg}">${ic("upload")}<span><b>${t("add_files")}</b> — ${t("drop_hint")}</span></div>
    ${files.length ? `<div class="files">${files.map((f) => fileTile(f, tg)).join("")}</div>` : `<div class="empty" style="padding:24px"><div class="art">🗂️</div><p>${t("no_files")}</p></div>`}`;
}

function fileTile(f, tg) {
  const ext = (f.name.split(".").pop() || "").toUpperCase().slice(0, 4);
  const thumb = f.kind === "image" ? `<img loading="lazy" src="${esc(fileSrc(f.path))}" alt="">` : `<span class="ext" style="background:${EXT_COLORS[f.kind] || EXT_COLORS.other}">${esc(ext)}</span>`;
  return `<div class="file" data-act="viewFile" data-path="${esc(f.path)}" data-kind="${f.kind}" data-name="${esc(f.name)}">
    <div class="thumb" style="background:color-mix(in srgb, ${EXT_COLORS[f.kind] || EXT_COLORS.other} 12%, var(--surface))">${thumb}</div>
    <div class="nm" title="${esc(f.name)}">${esc(f.name)}</div>
    <div class="sz">${fmtSize(f.size)}${f.id in INDEX ? (INDEX[f.id] ? ` · <span class="idx" title="${t("searchable", { n: INDEX[f.id] })}">${ic("search")}${INDEX[f.id]}</span>` : ` · <span class="idx off" title="${t("not_searchable")}">${ic("search")}—</span>`) : ""}</div>
    <div class="acts">
      ${f.kind === "pdf" ? `<button data-act="toolExtract" data-path="${esc(f.path)}" title="${t("extract_pages_btn")}">✂️</button>` : ""}
      <button data-act="renameFile" data-id="${f.id}" data-name="${esc(f.name)}" data-target="${tg}" title="${t("rename")}">${ic("edit")}</button>
      <button data-act="openExternal" data-path="${esc(f.path)}" title="${t("open_external")}">${ic("external")}</button>
      <button data-act="revealFile" data-path="${esc(f.path)}" title="${t("reveal")}">${ic("folder")}</button>
      <button data-act="removeFile" data-id="${f.id}" data-target="${tg}" title="${t("delete")}">${ic("trash")}</button>
    </div></div>`;
}

// ── exam-night summary sheet
/** Collected items + (optionally) every line of each lecture's formula sheet, grouped by lecture. */
function cheatGroups(sid, withAuto = st.cheatAuto !== false, kind = "all") {
  const lec = lecturesOf(sid);
  const items = D.cheats.filter((c) => c.subjectId === sid);
  const groups = [...lec, { id: "", number: "", title: t("general") }].map((l) => {
    let list = items.filter((c) => (c.lectureId || "") === l.id).sort((a, b) => a.created - b.created);
    if (withAuto && l.id) list = l.formulas.split("\n").map((x) => x.trim()).filter(Boolean).map((text, i) => ({ id: `auto-${l.id}-${i}`, auto: true, kind: "formula", text, lectureId: l.id, source: t("ck_auto") })).concat(list);
    if (kind !== "all") list = list.filter((c) => c.kind === kind);
    return { lecture: l, list };
  });
  return groups.filter((g) => g.list.length);
}
const cheatCount = (sid) => cheatGroups(sid, true).reduce((a, g) => a + g.list.length, 0);

function cheatView(s) {
  const kind = st.cheatKind || "all";
  const groups = cheatGroups(s.id, st.cheatAuto !== false, kind);
  const total = groups.reduce((a, g) => a + g.list.length, 0);
  return `<div class="cheat-head card">
      <div><h3 style="margin:0">${ic("sigma")} ${t("cheat_title")}</h3><div class="muted" style="font-size:13px">${t("cheat_sub")}</div></div>
      <div style="flex:1"></div>
      <button class="btn" data-act="cheatAdd">${ic("plus")}${t("cheat_add")}</button>
      <button class="btn primary" data-act="cheatPrint" ${total ? "" : "disabled"}>${ic("download")}${t("export_pdf")}</button></div>
    <div style="display:flex;gap:10px;align-items:center;margin:14px 0;flex-wrap:wrap">
      <div class="chips">${[["all", "var(--accent)"], ...CK].map(([k, c]) => `<div class="chip ${kind === k ? "on" : ""}" data-act="cheatKind" data-k="${k}" ${kind === k && k !== "all" ? `style="background:${c};border-color:${c}"` : ""}>${k === "all" ? t("filter_all") : t("ck_" + k)}</div>`).join("")}</div>
      <div style="flex:1"></div>
      <span class="muted" style="font-size:13px">${t("include_formulas")}</span><div class="switch ${st.cheatAuto !== false ? "on" : ""}" data-act="cheatAuto"></div></div>
    ${total ? `<div class="cheat-sheet">${groups.map((g) => `<section class="cs-group"><h4>${g.lecture.number ? `<span class="num">${g.lecture.number}</span>` : ""}${esc(g.lecture.title)}</h4>
        ${g.list.map((c) => `<div class="cs-item k-${c.kind}" style="--c:${ckColor(c.kind)}">
          <span class="ck">${t("ck_" + c.kind)}</span>
          <div class="tx ${c.kind === "formula" ? "mono" : ""}">${esc(c.text).replace(/\n/g, "<br>")}</div>
          <div class="src">${esc(c.source || "")}</div>
          ${c.auto ? `<button class="btn icon sm ghost" data-act="openLectureTab" data-id="${c.lectureId}" data-t="formulas" title="${t("edit")}">${ic("edit")}</button>`
            : `<div class="cs-acts"><button class="btn icon sm ghost" data-act="cheatEdit" data-id="${c.id}">${ic("edit")}</button><button class="btn icon sm ghost danger" data-act="cheatDel" data-id="${c.id}">${ic("trash")}</button></div>`}
        </div>`).join("")}</section>`).join("")}</div>`
      : `<div class="empty"><div class="art">🧾</div><h3>${t("cheat_empty")}</h3><p style="max-width:520px;margin:0 auto 14px">${t("cheat_empty_hint")}</p><button class="btn primary" data-act="cheatAdd">${ic("plus")}${t("cheat_add")}</button></div>`}`;
}

function cheatForm(sid, c, preset = {}) {
  let kind = c?.kind || preset.kind || "formula";
  const m = openModal(`<h2>${t(c ? "cheat_edit" : "cheat_add")}</h2>
    <div class="field"><label>${t("cheat_kind")}</label><div class="seg" style="grid-template-columns:repeat(3,1fr)" id="ckSeg">${CK.map(([k, col]) => `<button class="${kind === k ? "on" : ""}" style="--c:${col}" data-k="${k}"><span class="d"></span>${t("ck_" + k)}</button>`).join("")}</div></div>
    <div class="field"><label>${t("cheat_text")}</label><textarea class="input" rows="5" id="ckText">${esc(c?.text || preset.text || "")}</textarea></div>
    <div class="field"><label>${t("cheat_lecture")}</label><select class="input" id="ckLec"><option value="">${t("general")}</option>${lecturesOf(sid).map((l) => `<option value="${l.id}" ${(c?.lectureId || preset.lectureId) === l.id ? "selected" : ""}>${l.number}. ${esc(l.title)}</option>`).join("")}</select></div>
    <div class="actions"><button class="btn" id="ckNo">${t("cancel")}</button><button class="btn primary" id="ckYes">${ic("check")}${t(c ? "save" : "add")}</button></div>`);
  $("#ckSeg", m).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; kind = b.dataset.k; $$("#ckSeg button", m).forEach((x) => x.classList.toggle("on", x === b)); };
  setTimeout(() => $("#ckText", m).focus(), 80);
  $("#ckNo", m).onclick = closeModal;
  $("#ckYes", m).onclick = async () => {
    const text = $("#ckText", m).value.trim();
    if (!text) return $("#ckText", m).focus();
    await api("upsert_cheat", { item: { ...(c || {}), id: c?.id || "", subjectId: sid, lectureId: $("#ckLec", m).value, kind, text, source: c?.source || preset.source || "" } });
    closeModal();
    after(c ? "" : t("added_to_summary"));
  };
}

/** Print-ready (A4, two columns, always light) version of the sheet → "Save as PDF" in the print dialog. */
function printCheat(s) {
  const groups = cheatGroups(s.id, st.cheatAuto !== false, st.cheatKind || "all");
  const root = $("#printRoot");
  root.innerHTML = `<header><div><h1>${s.icon} ${esc(s.name)}</h1><div>${t("cheat_title")}${s.code ? " · " + esc(s.code) : ""}</div></div>
      <div class="meta">${esc(D.settings.userName || "")}<br>${fmt(new Date(), { day: "numeric", month: "long", year: "numeric" })}</div></header>
    <div class="cols">${groups.map((g) => `<section><h2>${g.lecture.number ? g.lecture.number + ". " : ""}${esc(g.lecture.title)}</h2>
      ${g.list.map((c) => `<div class="it k-${c.kind}"><b>${t("ck_" + c.kind)}</b><div class="${c.kind === "formula" ? "mono" : ""}">${esc(c.text).replace(/\n/g, "<br>")}</div></div>`).join("")}</section>`).join("")}</div>
    <footer>مُذاكِر — Muthakir</footer>`;
  document.body.classList.add("printing");
  const done = () => { document.body.classList.remove("printing"); root.innerHTML = ""; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  setTimeout(() => window.print(), 50);
}

// ── attendance + grade calculator
function trackingView(s) {
  const tr = s.tracking;
  const a = absenceState(s);
  const cap = a.lim || a.warn || Math.max(a.n, 1);
  const C = 2 * Math.PI * 52;
  const col = ["var(--success)", "var(--warning)", "#f97316", "var(--danger)", "var(--danger)"][a.level];
  const list = [...tr.absences].sort((x, y) => (y.date > x.date ? 1 : -1));
  return `<div class="trk">
    <div class="card abs-card lv${a.level}">
      <h3>${ic("user")} ${t("absences")}</h3>
      <div class="abs-top">
        <div class="abs-ring"><svg width="124" height="124"><circle cx="62" cy="62" r="52" stroke="var(--surface2)" stroke-width="10" fill="none"/>
          ${a.warn && a.lim ? `<circle cx="62" cy="62" r="52" stroke="color-mix(in srgb, var(--warning) 35%, transparent)" stroke-width="10" fill="none" stroke-dasharray="2 ${C}" stroke-dashoffset="${-C * a.warn / cap}"/>` : ""}
          <circle cx="62" cy="62" r="52" stroke="${col}" stroke-width="10" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - Math.min(1, a.n / cap))}" style="transition:stroke-dashoffset 1s cubic-bezier(.2,.9,.2,1)"/></svg>
          <div><b style="color:${col}">${a.n}</b><span>${a.lim ? "/ " + a.lim : ""}</span></div></div>
        <div style="flex:1">
          <div class="abs-msg" style="color:${col}">${a.msg}</div>
          <div class="row" style="margin-top:12px"><div class="field"><label>${t("warn_at")}</label><input class="input" type="number" min="0" data-trk="warnAt" value="${tr.warnAt || ""}"></div>
            <div class="field"><label>${t("limit_at")}</label><input class="input" type="number" min="0" data-trk="limit" value="${tr.limit || ""}"></div></div>
          <div class="muted" style="font-size:11.5px;margin-top:-6px">${t("limits_hint")}</div>
        </div>
      </div>
      <button class="btn primary" data-act="absAdd" style="width:100%;justify-content:center;margin-top:14px">${ic("plus")}${t("add_absence")}</button>
      <div class="abs-list">${list.length ? list.map((x) => `<div class="abs-row ${x.excused ? "exc" : ""}"><span>${ic("calendar")} ${fmt(parseAt(x.date), { weekday: "short", day: "numeric", month: "short" })}</span>
        <span class="muted grow">${esc(x.note)}</span>${x.excused ? `<span class="pill">${t("excused")}</span>` : ""}
        <button class="btn icon sm ghost danger" data-act="absDel" data-id="${x.id}">${ic("trash")}</button></div>`).join("") : `<div class="muted" style="text-align:center;padding:14px">${t("no_absences")}</div>`}</div>
    </div>
    <div class="card grd-card">
      <h3>${ic("sigma")} ${t("grades")}</h3>
      <div class="grd-head"><span>${t("grade_item")}</span><span>${t("grade_score")}</span><span>${t("grade_max")}</span><span></span></div>
      <div id="grdRows">${tr.grades.map((g) => `<div class="grd-row" data-gid="${g.id}"><input class="input" data-g="name" value="${esc(g.name)}" placeholder="${t("grade_ph")}"><input class="input" type="number" step="0.25" data-g="score" value="${g.score ?? ""}" placeholder="—"><input class="input" type="number" step="0.5" data-g="max" value="${g.max}"><button class="btn icon sm ghost danger" data-act="grdDel" data-id="${g.id}">${ic("trash")}</button></div>`).join("")}</div>
      <button class="btn sm" data-act="grdAdd">${ic("plus")}${t("add_grade")}</button>
      <div class="row grd-set"><div class="field"><label>${t("final_max_lbl")}</label><input class="input" type="number" data-trk="finalMax" value="${tr.finalMax}"></div>
        <div class="field"><label>${t("total_mark")}</label><input class="input" type="number" data-trk="total" value="${tr.total}"></div>
        <div class="field"><label>${t("pass_mark")}</label><input class="input" type="number" data-trk="passMark" value="${tr.passMark}"></div></div>
      <div id="grdCalc">${gradeCalc(tr)}</div>
    </div></div>`;
}

/** What is needed in the final (and remaining items) for a pass and each grade band. */
function gradeCalc(tr) {
  const graded = tr.grades.filter((g) => g.score != null && g.score !== "");
  const earned = graded.reduce((a, g) => a + +g.score, 0);
  const cwMax = tr.grades.reduce((a, g) => a + (+g.max || 0), 0);
  const pendingMax = tr.grades.filter((g) => g.score == null || g.score === "").reduce((a, g) => a + (+g.max || 0), 0);
  const remaining = pendingMax + (+tr.finalMax || 0);
  const total = +tr.total || 100;
  const bands = [tr.passMark || total * 0.5, total * 0.6, total * 0.7, total * 0.8, total * 0.9];
  const passNeed = Math.max(0, bands[0] - earned);
  return `<div class="grd-sum">
      <div><span class="muted">${t("coursework")}</span><b>${+earned.toFixed(2)}<small> / ${+cwMax.toFixed(2)}</small></b></div>
      <div><span class="muted">${t("final_exam")}</span><b>${tr.finalMax}<small> ${t("grade_max")}</small></b></div>
      <div><span class="muted">${t("total_mark")}</span><b>${+(cwMax + (+tr.finalMax || 0)).toFixed(2)}<small> / ${total}</small></b></div></div>
    ${remaining > 0 && passNeed > 0 ? `<div class="grd-need">${t("need_pct", { p: Math.round(passNeed / remaining * 100) })}</div>` : ""}
    <div class="bands">${bands.map((b, i) => {
      const need = b - earned;
      const state = need <= 0 ? "ok" : need > remaining ? "no" : "need";
      const pct = remaining ? Math.min(100, Math.max(0, need / remaining * 100)) : 0;
      return `<div class="band ${state}"><span class="bn">${L.bands[i]} <small class="muted">${+b.toFixed(1)}</small></span>
        <div class="bb"><i data-w="${state === "ok" ? 100 : pct}%"></i></div>
        <b>${state === "ok" ? t("secured") : state === "no" ? t("impossible") : `${+need.toFixed(2)} / ${+remaining.toFixed(2)}`}</b></div>`;
    }).join("")}</div>
    <div class="muted" style="font-size:12px">${t("need_for")}: ${pendingMax ? `${t("not_graded")} (${pendingMax}) + ` : ""}${t("final_exam")} (${tr.finalMax})</div>`;
}

const saveTracking = debounce((sid) => {
  const s = subj(sid);
  if (s) api("save_tracking", { subjectId: sid, tracking: s.tracking }).then(() => renderSidebar());
}, 450);

document.addEventListener("input", (e) => {
  const s = st.view === "subject" && st.tab === "tracking" ? subj(st.subjectId) : null;
  if (!s) return;
  const tr = s.tracking;
  const k = e.target.dataset.trk, g = e.target.dataset.g;
  if (k) tr[k] = k === "warnAt" || k === "limit" ? Math.max(0, parseInt(e.target.value) || 0) : parseFloat(e.target.value) || 0;
  if (g) {
    const item = tr.grades.find((x) => x.id === e.target.closest(".grd-row").dataset.gid);
    item[g] = g === "name" ? e.target.value : e.target.value === "" ? (g === "score" ? null : 0) : parseFloat(e.target.value);
  }
  if (k || g) {
    $("#grdCalc").innerHTML = gradeCalc(tr);
    growBars();
    saveTracking(s.id);
  }
});

// ── past questions archive
function questionsView(s) {
  const all = D.questions.filter((q) => q.subjectId === s.id);
  const kind = st.qKind || "all", lf = st.qLecture || "";
  const list = all.filter((q) => (kind === "all" || q.kind === kind) && (!lf || q.lectureIds.includes(lf))).sort((a, b) => b.created - a.created);
  const lec = lecturesOf(s.id);
  const counts = lec.map((l) => [l, all.filter((q) => q.lectureIds.includes(l.id)).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  const max = counts[0]?.[1] || 1;
  return `<div class="q-top">
      <div class="card q-focus"><h3>${ic("flame")} ${t("q_focus")}</h3>
        ${counts.length ? counts.slice(0, 7).map(([l, n], i) => `<div class="qf-row" data-act="qLecture" data-id="${l.id}"><span class="qf-l">${l.number}. ${esc(l.title)}</span>
          <div class="qf-bar"><i data-w="${n / max * 100}%" style="${i === 0 ? "background:linear-gradient(90deg,#f97316,#ef4444)" : ""}"></i></div><b>${n}</b>${i === 0 ? `<span class="hot">🔥 ${t("q_hot")}</span>` : ""}</div>`).join("")
          : `<p class="muted">${t("q_focus_hint")}</p>`}</div>
      <div class="card q-stats">${qKinds().map(([k, c]) => `<div class="qs" style="--c:${c}"><b>${all.filter((q) => q.kind === k).length}</b><span>${t("q_" + k)}</span></div>`).join("")}</div>
    </div>
    <div style="display:flex;gap:10px;align-items:center;margin:16px 0 12px;flex-wrap:wrap">
      <div class="chips">${[["all", "var(--accent)"], ...qKinds()].map(([k, c]) => `<div class="chip ${kind === k ? "on" : ""}" data-act="qKind" data-k="${k}" ${kind === k && k !== "all" ? `style="background:${c};border-color:${c}"` : ""}>${k === "all" ? t("filter_all") : t("q_" + k)}</div>`).join("")}</div>
      <select class="input" id="qLecSel" style="width:auto;min-height:34px;padding:4px 10px"><option value="">${t("q_all_lectures")}</option>${lec.map((l) => `<option value="${l.id}" ${lf === l.id ? "selected" : ""}>${l.number}. ${esc(l.title)}</option>`).join("")}</select>
      <div style="flex:1"></div><button class="btn primary" data-act="qAdd">${ic("plus")}${t("q_add")}</button></div>
    ${list.length ? `<div class="q-grid stagger">${list.map((q) => {
      const img = q.files.find((f) => f.kind === "image");
      return `<div class="qcard card hover" data-act="qOpen" data-id="${q.id}">
        <div class="qth">${img ? `<img loading="lazy" src="${esc(fileSrc(img.path))}" alt="">` : q.files[0] ? `<span class="ext" style="background:${EXT_COLORS[q.files[0].kind]}">${esc(q.files[0].name.split(".").pop().toUpperCase())}</span>` : `<span style="font-size:34px">❓</span>`}
          <span class="qk" style="background:${qColor(q.kind)}">${t("q_" + q.kind)}</span>${q.solutions.length || q.answer.trim() ? `<span class="qsol">✓ ${t("q_has_solution")}</span>` : ""}</div>
        <div class="qb"><div class="t">${esc(q.title || t("q_untitled"))}</div><div class="muted" style="font-size:12px">${esc(q.year)}</div>
          <div class="qlecs">${q.lectureIds.map((id) => lec.find((l) => l.id === id)).filter(Boolean).map((l) => `<span title="${esc(l.title)}">${l.number}</span>`).join("")}</div></div></div>`;
    }).join("")}</div>`
      : `<div class="empty"><div class="art">🗂️</div><h3>${t("q_empty")}</h3><p style="max-width:480px;margin:0 auto 14px">${t("q_empty_hint")}</p><button class="btn primary" data-act="qAdd">${ic("plus")}${t("q_add")}</button></div>`}`;
}

function questionForm(sid, q) {
  let kind = q?.kind || st.lastQKind || "monthly";
  const sel = new Set(q?.lectureIds || (st.qLecture ? [st.qLecture] : []));
  const m = openModal(`<h2>${t(q ? "q_edit" : "q_add")}</h2>
    <div class="field"><label>${t("q_type")}</label><div class="seg" id="qkSeg">${qKinds().map(([k, c]) => `<button class="${kind === k ? "on" : ""}" style="--c:${c}" data-k="${k}"><span class="d"></span>${t("q_" + k)}</button>`).join("")}</div></div>
    <div class="row"><div class="field"><label>${t("q_year")}</label><input class="input" id="qYear" placeholder="${t("q_year_ph")}" value="${esc(q?.year || st.lastQYear || "")}"></div>
    <div class="field"><label>${t("q_title")}</label><input class="input" id="qTitle" value="${esc(q?.title || "")}"></div></div>
    <div class="field"><label>${t("q_lectures")}</label><div class="chips" id="qLecs">${lecturesOf(sid).map((l) => `<div class="chip ${sel.has(l.id) ? "on" : ""}" data-id="${l.id}">${l.number}. ${esc(l.title)}</div>`).join("") || `<span class="muted">${t("no_lectures")}</span>`}</div></div>
    <div class="actions"><button class="btn" id="qNo">${t("cancel")}</button><button class="btn primary" id="qYes">${ic("check")}${t(q ? "save" : "add")}</button></div>`);
  $("#qkSeg", m).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; kind = b.dataset.k; $$("#qkSeg button", m).forEach((x) => x.classList.toggle("on", x === b)); };
  $("#qLecs", m).onclick = (e) => { const c = e.target.closest(".chip"); if (!c) return; sel.has(c.dataset.id) ? sel.delete(c.dataset.id) : sel.add(c.dataset.id); c.classList.toggle("on"); };
  $("#qNo", m).onclick = closeModal;
  $("#qYes", m).onclick = async () => {
    const year = $("#qYear", m).value.trim();
    st.lastQKind = kind; st.lastQYear = year;
    const saved = await api("upsert_question", { question: { ...(q || { answer: "", files: [], solutions: [] }), id: q?.id || "", subjectId: sid, kind, year, title: $("#qTitle", m).value.trim(), lectureIds: [...sel] } });
    closeModal();
    await refresh();
    renderAll(false);
    questionDetail(saved.id);
  };
}

function questionDetail(id) {
  const q = D.questions.find((x) => x.id === id);
  if (!q) return;
  st.questionId = id;
  const lec = lecturesOf(q.subjectId);
  const tq = esc(JSON.stringify({ subjectId: q.subjectId, lectureId: null, questionId: q.id, solution: false }));
  const ts = esc(JSON.stringify({ subjectId: q.subjectId, lectureId: null, questionId: q.id, solution: true }));
  const tiles = (files, tg) => files.length ? `<div class="files">${files.map((f) => fileTile(f, tg)).join("")}</div>` : "";
  const html = `<div class="qd-head"><span class="qk" style="background:${qColor(q.kind)}">${t("q_" + q.kind)}</span><h2 style="margin:0;flex:1">${esc(q.title || t("q_untitled"))} <span class="muted" style="font-size:14px">${esc(q.year)}</span></h2>
      <button class="btn icon sm ghost" data-act="qEdit" data-id="${q.id}">${ic("edit")}</button><button class="btn icon sm ghost danger" data-act="qDel" data-id="${q.id}">${ic("trash")}</button><button class="btn icon sm ghost" id="qdClose">${ic("x")}</button></div>
    <div class="qlecs big">${q.lectureIds.map((x) => lec.find((l) => l.id === x)).filter(Boolean).map((l) => `<span>${l.number}. ${esc(l.title)}</span>`).join("")}</div>
    <h4>${ic("file")} ${t("q_files")}</h4>
    <div class="dropzone" data-act="pickFiles" data-target="${tq}">${ic("upload")}<span>${t("drop_hint")}</span></div>${tiles(q.files, tq)}
    <div class="sol ${st.qSolution ? "open" : ""}">
      <button class="btn ${st.qSolution ? "" : "primary"}" id="qdSol">${ic("check")}${t(st.qSolution ? "q_hide_solution" : "q_show_solution")}</button>
      <div class="sol-body"><h4>${t("q_solution")}</h4>
        <div class="dropzone" data-act="pickFiles" data-target="${ts}">${ic("upload")}<span>${t("drop_hint")}</span></div>${tiles(q.solutions, ts)}
        <textarea class="input" rows="4" id="qdAns" placeholder="${t("q_answer_ph")}">${esc(q.answer)}</textarea></div>
    </div>`;
  // refresh in place when already open (adding files, toggling the solution)
  const open = $('#modalRoot .modal-back[data-tag="question"]:not(.closing) .modal');
  let m = open;
  if (open) { open.innerHTML = html; open.style.animation = "none"; }
  else m = openModal(html, "wide", "question");
  $("#qdClose", m).onclick = closeModal;
  $("#qdSol", m).onclick = () => { st.qSolution = !st.qSolution; questionDetail(id); };
  const saveAns = debounce(async (v) => { q.answer = v; await api("upsert_question", { question: q }); }, 500);
  $("#qdAns", m).addEventListener("input", (e) => saveAns(e.target.value));
}

