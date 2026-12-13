"use strict";
/* Semesters / study years (with archiving) and the average, the way Iraqi schools and
   universities count it:
   - University, annual or course system (exam instructions no. 134): mark = coursework + final;
     pass 50; passed in the second round → 10 off, never below 50; year average weighted by units;
     graduation average = each year's average × that year's share (10/20/30/40 % for four years…).
   - Bologna track: modules weighted by ECTS; A…E pass, FX 45–49 (needs extra work), F below.
   - School: term = average of the monthly exams; yearly mark (السعي) = (term 1 + mid-year +
     term 2) ÷ 3; final = (السعي + final exam) ÷ 2; exempt with 90+ in a subject, or everyone
     with an 85+ average and nothing under 75. Ministerial years: the ministerial exam. */

const bandIdx = (g) => (g == null ? null : g >= 90 ? 4 : g >= 80 ? 3 : g >= 70 ? 2 : g >= 60 ? 1 : g >= 50 ? 0 : -1);
const BAND_COL = ["#64748b", "#06b6d4", "#3b82f6", "#8b5cf6", "#10b981"];
const bandName = (g) => {
  const i = bandIdx(g);
  if (i == null) return "";
  if (gSys() === "bologna") return `${bologna(g)} · ${i < 0 ? t(g >= 45 ? "gs_fx" : "band_fail") : L.bands[i]}`;
  return i < 0 ? t("band_fail") : L.bands[i];
};
const bandCol = (g) => { const i = bandIdx(g); return i == null ? "var(--muted)" : i < 0 ? (gSys() === "bologna" && g >= 45 ? "#f59e0b" : "var(--danger)") : BAND_COL[i]; };
const bologna = (g) => (g >= 90 ? "A" : g >= 80 ? "B" : g >= 70 ? "C" : g >= 60 ? "D" : g >= 50 ? "E" : g >= 45 ? "FX" : "F");

/** "annual" | "courses" | "bologna" | "school" */
const gSys = () => (isSchool() ? "school" : D.settings.gradeSystem || "annual");
const YEAR_W = { 2: [40, 60], 4: [10, 20, 30, 40], 5: [5, 10, 15, 30, 40], 6: [5, 5, 5, 20, 25, 40] };
const years = () => (YEAR_W[D.settings.studyYears] ? D.settings.studyYears : 4);
const cwMax = () => (gSys() === "bologna" ? 50 : +D.settings.courseworkMax || 40);
const num = (v) => (v == null || v === "" || isNaN(+v) ? null : +v);
const round = (x) => Math.floor(x + 0.5); // a subject's mark: half a mark or more goes up (averages are not rounded)
const credOf = (s) => (isSchool() ? 1 : +s.credits || 1);
const gfmt = (v) => (v == null ? "—" : (+v).toFixed(2).replace(/\.?0+$/, ""));

/** Everything about one subject's mark: { mark, sai, need, exempt, auto } */
function markOf(s, sem, allExempt = false) {
  const m = s.marks || {};
  const ex = num(m.exam);
  if (gSys() !== "school") {
    const cw = num(m.coursework);
    if (cw == null && ex == null) return { mark: num(s.finalGrade), auto: false };
    if (cw == null || ex == null) return { mark: null, auto: true, need: cw != null ? Math.max(0, Math.ceil(50 - cw)) : null };
    let mark = round(Math.min(100, cw + ex));
    if (m.secondRound && mark >= 50 && gSys() !== "bologna") mark = Math.max(50, mark - 10);
    return { mark, auto: true };
  }
  const avg = (...xs) => { const v = xs.map(num).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const t1 = avg(m.t1a, m.t1b), t2 = avg(m.t2a, m.t2b), mid = num(m.mid);
  const any = [m.t1a, m.t1b, m.mid, m.t2a, m.t2b, m.exam].some((x) => num(x) != null);
  if (!any) return { mark: num(s.finalGrade), auto: false };
  const sai = t1 != null && mid != null && t2 != null ? (t1 + mid + t2) / 3 : null;
  if (sem?.ministerial) {
    const share = (+D.settings.ministerialShare || 0) / 100;
    if (ex == null) return { mark: null, sai, auto: true };
    return { mark: round(sai != null && share ? ex * (1 - share) + sai * share : ex), sai, auto: true };
  }
  const exempt = sai != null && (sai >= 90 || allExempt);
  if (ex != null && sai != null) return { mark: round((sai + ex) / 2), sai, auto: true };
  if (exempt) return { mark: round(sai), sai, exempt: true, auto: true };
  return { mark: null, sai, auto: true, need: sai != null ? Math.max(0, Math.ceil(100 - sai)) : null };
}

/** School: 85+ average of the yearly marks and none under 75 → exempt from every final. */
function generalExempt(subs, sem) {
  if (gSys() !== "school" || sem?.ministerial || !subs.length) return null;
  const sais = subs.map((s) => markOf(s, sem).sai);
  if (sais.some((x) => x == null)) return null;
  const avg = sais.reduce((a, b) => a + b, 0) / sais.length;
  return avg >= 85 && Math.min(...sais) >= 75 ? avg : null;
}

/** Average of a group of subjects, weighted by units (schools: plain). */
function avgOf(subs, sem) {
  const all = generalExempt(subs, sem) != null;
  const done = subs.map((s) => ({ s, m: markOf(s, sem, all).mark })).filter((x) => x.m != null);
  const w = done.reduce((a, x) => a + credOf(x.s), 0);
  return { avg: w ? done.reduce((a, x) => a + x.m * credOf(x.s), 0) / w : null, credits: w, graded: done.length, total: subs.length };
}


/** Annual/courses: each year's average, then the graduation average from the years' shares
 *  (so far = the years done, scaled to 100 %). Bologna: all modules by ECTS. */
function gradOf() {
  const sys = gSys();
  if (sys === "bologna") {
    const a = avgOf(D.subjects);
    const ects = 60 * years();
    return { ...a, ects, left: Math.max(0, ects - a.credits) };
  }
  const W = YEAR_W[years()];
  const stages = W.map((w, i) => {
    const subs = D.subjects.filter((s) => semOf(s)?.stage === i + 1);
    return { n: i + 1, w, subs, ...avgOf(subs) };
  });
  const done = stages.filter((x) => x.avg != null);
  const wDone = done.reduce((a, x) => a + x.w, 0);
  const avg = wDone ? done.reduce((a, x) => a + x.avg * x.w, 0) / wDone : null;
  return { avg, stages, wDone, unstaged: D.subjects.some((s) => !semOf(s)?.stage && markOf(s, semOf(s)).mark != null) };
}

function heroHTML() {
  const sys = gSys();
  const C = 2 * Math.PI * 62;
  let main, label, chips = [], hint;
  if (sys === "school") {
    const cur = [...D.semesters].filter((m) => !m.archived).sort((a, b) => b.created - a.created)[0];
    const subs = cur ? D.subjects.filter((s) => s.semesterId === cur.id) : [];
    const a = avgOf(subs, cur);
    main = a.avg; label = t("gs_year_avg") + (cur ? ` · ${esc(cur.name)}` : "");
    chips.push(`<span>${ic("check")}${t("gpa_graded", { n: a.graded, t: a.total })}</span>`);
    const ge = generalExempt(subs, cur);
    if (ge != null) chips.push(`<span style="color:var(--success)">🎉 ${t("gs_exempt_all", { v: gfmt(ge) })}</span>`);
    hint = t(cur?.ministerial ? "gs_hint_min" : "gs_hint_school");
  } else if (sys === "bologna") {
    const g = gradOf();
    main = g.avg; label = t("gs_cgpa");
    chips.push(`<span>${ic("check")}${t("gpa_graded", { n: g.graded, t: g.total })}</span>`, `<span>${ic("book")}${t("gs_ects_n", { n: gfmt(g.credits), t: g.ects })}</span>`);
    hint = t("gs_hint_bologna");
  } else {
    const g = gradOf();
    main = g.avg; label = t(g.wDone >= 100 ? "gs_grad" : "gs_grad_sofar");
    chips.push(...g.stages.map((x) => `<span title="${t("gs_weight_t", { w: x.w })}">${t("stage_n", { n: t("ord_" + x.n) })} <small class="muted">${x.w}%</small> <b style="color:${bandCol(x.avg)}">${gfmt(x.avg)}</b></span>`));
    if (g.unstaged) chips.push(`<span style="color:var(--warning,#f59e0b)">${t("gs_set_stage")}</span>`);
    hint = t("gs_hint_uni", { cw: cwMax(), ex: 100 - cwMax() });
  }
  const pct = main == null ? 0 : main / 100;
  return `<div class="card gpa-hero">
      <div class="gpa-ring"><svg width="150" height="150" viewBox="0 0 150 150"><circle cx="75" cy="75" r="62" stroke="var(--surface2)" stroke-width="12" fill="none"/>
        <circle cx="75" cy="75" r="62" stroke="url(#gpaG)" stroke-width="12" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-dash="${C * (1 - pct)}" transform="rotate(-90 75 75)"/>
        <defs><linearGradient id="gpaG"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent2)"/></linearGradient></defs></svg>
        <div class="gpa-v"><b>${main == null ? "—" : main.toFixed(2)}</b><span>/ 100</span></div></div>
      <div class="gpa-info"><div class="muted">${label}</div>
        <h2 style="color:${bandCol(main)}">${main == null ? t("gpa_none") : bandName(main)}</h2>
        <div class="gpa-chips">${chips.join("")}</div>
        ${sys === "school" ? "" : targetHTML()}
        <p class="muted" style="font-size:12.5px;margin:8px 0 0">${hint}</p></div>
    </div>`;
}

/** "What do I need?": the average the remaining years (or ECTS) must bring for a target. */
function targetHTML() {
  return `<div class="gs-target"><span>${t("gs_target")}</span><input class="input sm" type="number" min="50" max="100" step="0.5" id="gsTarget" value="${st.gsTarget ?? ""}" placeholder="${t("gs_target_ph")}"><b id="gsNeed">${needText(st.gsTarget)}</b></div>`;
}
function needText(target) {
  target = num(target);
  if (target == null) return "";
  const g = gradOf();
  let need;
  if (gSys() === "bologna") {
    if (!g.left) return t("gs_target_over");
    need = (target * g.ects - (g.avg || 0) * g.credits) / g.left;
  } else {
    const left = 100 - g.wDone;
    if (left <= 0) return t("gs_target_over");
    need = (target * 100 - (g.avg || 0) * g.wDone) / left;
  }
  if (need > 100) return t("gs_target_imp");
  if (need <= 50) return t("gs_target_easy");
  return t("gs_target_res", { v: need.toFixed(2) });
}

function viewSemesters() {
  const sems = [...(D.semesters || [])].sort((a, b) => b.created - a.created);
  const sys = gSys();
  const head = sys === "school" ? "" : `
      <div class="seg">${["annual", "courses", "bologna"].map((k) => `<button class="${sys === k ? "on" : ""}" data-act="gsSys" data-k="${k}">${t("gs_" + k)}</button>`).join("")}</div>
      <select class="input sm" data-gs="studyYears" title="${t("gs_years")}" style="width:auto">${[2, 4, 5, 6].map((n) => `<option value="${n}" ${years() === n ? "selected" : ""}>${t("gs_years_n", { n })}</option>`).join("")}</select>
      ${sys === "bologna" ? "" : `<select class="input sm" data-gs="courseworkMax" title="${t("gs_cw_share")}" style="width:auto">${[30, 40, 50].map((n) => `<option value="${n}" ${cwMax() === n ? "selected" : ""}>${t("gs_cw_of", { n })}</option>`).join("")}</select>`}`;
  return `<div class="page-head"><div><h1>${t("nav_semesters")}</h1><p>${sems.length} ${t("semesters_n")} · ${D.subjects.length} ${t("stat_subjects")}</p></div><div class="spacer"></div>
      <div class="gs-head">${head}<button class="btn primary" data-act="semNew">${ic("plus")}${t(sys === "courses" || sys === "bologna" ? "gs_new_course" : sys === "annual" ? "gs_new_year" : "sem_new")}</button></div></div>
    ${heroHTML()}
    <div class="stagger">${sems.map((m) => semCard(m, sems)).join("")}</div>`;
}

/** The columns of a subject row, per system: [key, label, max] */
function cols(sem) {
  const sys = gSys();
  if (sys === "school") return [["t1a", t("gs_t1m1"), 100], ["t1b", t("gs_t1m2"), 100], ["mid", t("gs_mid"), 100], ["t2a", t("gs_t2m1"), 100], ["t2b", t("gs_t2m2"), 100], ["sai", t("gs_sai")], ["exam", t(sem?.ministerial ? "gs_min_exam" : "gs_exam"), 100]];
  return [["coursework", `${t(sys === "bologna" ? "gs_formative" : "gs_cw")} /${cwMax()}`, cwMax()], ["exam", `${t("gs_exam")} /${100 - cwMax()}`, 100 - cwMax()], ...(sys === "bologna" ? [] : [["secondRound", t("gs_second")]])];
}

function semCard(m, sems) {
  const sys = gSys();
  const subs = D.subjects.filter((s) => s.semesterId === m.id);
  const g = avgOf(subs, m);
  const all = generalExempt(subs, m) != null;
  const cs = cols(m);
  const school = sys === "school";
  const w = school ? 60 : 74;
  const tmpl = `minmax(140px,2fr) ${school ? "" : "64px "}${cs.map(([k]) => (k === "secondRound" ? "44px" : k === "sai" ? "58px" : w + "px")).join(" ")} ${school ? 58 : 74}px 100px${sems.length > 1 ? " 120px" : ""}`;
  const stageSel = school
    ? `<label class="check-row" style="margin:0;font-size:12.5px"><input type="checkbox" data-sem-min="${m.id}" ${m.ministerial ? "checked" : ""}> ${t("gs_ministerial")}</label>
       ${m.ministerial ? `<select class="input sm" data-gs="ministerialShare" title="${t("gs_min_share")}" style="width:auto">${[0, 20, 30, 50].map((n) => `<option value="${n}" ${(+D.settings.ministerialShare || 0) === n ? "selected" : ""}>${t("gs_min_share_n", { n })}</option>`).join("")}</select>` : ""}`
    : sys === "bologna" ? "" : `<select class="input sm" data-sem-stage="${m.id}" style="width:auto">${[0, ...Array.from({ length: years() }, (_, i) => i + 1)].map((n) => `<option value="${n}" ${(m.stage || 0) === n ? "selected" : ""}>${n ? t("stage_n", { n: t("ord_" + n) }) : t("gs_stage_none")}</option>`).join("")}</select>`;
  const head = `<div class="sg-row sg-h"><span>${t("subject")}</span>${school ? "" : `<span>${t(sys === "bologna" ? "gs_ects" : "credits")}</span>`}${cs.map(([k, l]) => `<span title="${k === "secondRound" ? t("gs_second_t") : ""}">${l}</span>`).join("")}<span>${t("final_mark")}</span><span>${t("band")}</span>${sems.length > 1 ? `<span>${t("semester")}</span>` : ""}</div>`;
  const row = (s) => {
    const r = markOf(s, m, all);
    const mk = s.marks || {};
    // each box carries its own label: hidden in the desktop table, shown on a phone's subject card
    const lab = (l, html) => `<label class="sg-c"><small>${l}</small>${html}</label>`;
    const cell = ([k, l, max]) => {
      if (k === "sai") return lab(l, `<span class="sg-sai">${gfmt(r.sai)}</span>`);
      if (k === "secondRound") return lab(t("gs_second_t"), `<input type="checkbox" data-mk="secondRound" ${mk.secondRound ? "checked" : ""} title="${t("gs_second_t")}">`);
      return lab(l, `<input class="input sm" type="number" min="0" max="${max}" step="0.5" data-mk="${k}" value="${mk[k] ?? ""}" placeholder="—">`);
    };
    const note = r.exempt ? t("gs_exempt") : r.need != null && r.mark == null ? t("gs_need_pass", { n: gfmt(r.need) }) : courseworkHint(s);
    return `<div class="sg-row" data-sid="${s.id}"><span class="sg-n" data-act="openSubject" data-id="${s.id}"><i style="background:${s.color}"></i>${s.icon} ${esc(s.name)}${note ? `<small class="muted">${note}</small>` : ""}</span>
      ${school ? "" : lab(t(sys === "bologna" ? "gs_ects" : "credits"), `<input class="input sm" type="number" min="0" max="30" step="0.5" data-sg="credits" value="${s.credits || ""}" placeholder="${sys === "bologna" ? "ECTS" : "1"}">`)}
      ${cs.map(cell).join("")}
      ${lab(t("final_mark"), `<input class="input sm sg-mark" type="number" min="0" max="100" step="0.01" data-sg="grade" value="${r.mark ?? ""}" placeholder="—" ${r.auto ? "readonly tabindex=-1" : ""}>`)}
      <span class="sg-band" style="--c:${bandCol(r.mark)}">${r.mark != null ? bandName(r.mark) : t("not_yet")}</span>
      ${sems.length > 1 ? lab(t("semester"), `<select class="input sm" data-sg="sem">${sems.map((x) => `<option value="${x.id}" ${x.id === s.semesterId ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>`) : ""}</div>`;
  };
  return `<div class="card sem-card ${m.archived ? "archived" : ""}">
    <div class="sem-head"><div><h3>${m.archived ? "🗄️" : "🟢"} ${esc(m.name)}</h3>
      <span class="sem-badge ${m.archived ? "" : "cur"}">${t(m.archived ? "sem_archived" : "sem_current")}</span>${stageSel}<span class="muted" style="font-size:12.5px">${subs.length} ${t("stat_subjects")}</span></div>
      <div class="sem-avg"><span class="muted">${t("sem_avg")}</span><b style="color:${bandCol(g.avg)}">${gfmt(g.avg)}</b>${g.avg != null ? `<small>${bandName(g.avg)}</small>` : ""}</div>
      <div class="sem-acts"><button class="btn icon sm ghost" data-act="semRename" data-id="${m.id}" title="${t("rename")}">${ic("edit")}</button>
        <button class="btn sm ${m.archived ? "" : "ghost"}" data-act="semArchive" data-id="${m.id}">${ic("db")}${t(m.archived ? "sem_unarchive" : "sem_archive")}</button>
        ${subs.length ? "" : `<button class="btn icon sm ghost danger" data-act="semDelete" data-id="${m.id}" title="${t("delete")}">${ic("trash")}</button>`}</div></div>
    ${all ? `<div class="gs-exempt">🎉 ${t("gs_exempt_all", { v: gfmt(generalExempt(subs, m)) })}</div>` : ""}
    ${subs.length ? `<div class="sg-scroll"><div class="sg-table" style="--cols:${tmpl}">${head}${subs.map(row).join("")}</div></div>`
      : `<div class="muted" style="padding:10px 0">${t("sem_empty")}</div>`}
  </div>`;
}

/** Coursework so far from the tracking tab, as a hint next to the marks. */
function courseworkHint(s) {
  const gr = s.tracking?.grades || [];
  const done = gr.filter((g) => g.score != null && g.score !== "");
  if (!done.length) return "";
  return `${t("coursework")}: ${+done.reduce((a, g) => a + +g.score, 0).toFixed(2)} / ${+gr.reduce((a, g) => a + (+g.max || 0), 0).toFixed(2)}`;
}

/** Kept for other pages (sidebar, profile): the plain average of some subjects. */
function gpaOf(subs) {
  const g = avgOf(subs);
  return { avg: g.avg, credits: g.credits, graded: g.graded, total: g.total };
}

function semesterForm(m) {
  const cur = (D.semesters || []).filter((x) => !x.archived);
  const sys = gSys();
  const stage = m?.stage ?? (isSchool() ? 0 : D.settings.stage || 0);
  const md = openModal(`<h2>${t(m ? "rename" : sys === "courses" || sys === "bologna" ? "gs_new_course" : sys === "annual" ? "gs_new_year" : "sem_new")}</h2>
    <div class="field"><label>${t("sem_name")}</label><input class="input" id="smName" value="${esc(m?.name || "")}" placeholder="${t(sys === "courses" || sys === "bologna" ? "gs_course_ph" : "sem_name_ph")}"></div>
    ${sys === "annual" || sys === "courses" ? `<div class="field"><label>${t("gs_stage")}</label><select class="input" id="smStage">${Array.from({ length: years() }, (_, i) => i + 1).map((n) => `<option value="${n}" ${stage === n ? "selected" : ""}>${t("stage_n", { n: t("ord_" + n) })}</option>`).join("")}</select></div>` : ""}
    ${!m && cur.length ? `<label class="check-row"><input type="checkbox" id="smArch" checked> ${t("sem_archive_cur")}</label><p class="muted" style="font-size:12.5px">${t("sem_new_hint")}</p>` : ""}
    <div class="actions"><button class="btn" id="smCancel">${t("cancel")}</button><button class="btn primary" id="smSave">${ic("check")}${t(m ? "save" : "add")}</button></div>`);
  $("#smCancel", md).onclick = closeModal;
  $("#smSave", md).onclick = async () => {
    const name = $("#smName", md).value.trim();
    if (!name) return $("#smName", md).focus();
    const st2 = $("#smStage", md) ? +$("#smStage", md).value : stage;
    // a school year in a ministerial grade (6th primary, 3rd intermediate, 6th preparatory)
    const ministerial = m ? !!m.ministerial : isSchool() && D.settings.stage === { primary: 6, middle: 3, prep: 6 }[level()];
    await api("upsert_semester", { semester: { ...(m || {}), id: m?.id || "", name, archived: !!m?.archived, stage: st2, ministerial }, archiveOthers: !m && !!$("#smArch", md)?.checked });
    closeModal();
    after(t("saved"));
  };
}

/** After a rule changes (ministerial share, a year turned ministerial…), store the marks again. */
async function resyncMarks() {
  for (const sem of D.semesters) {
    const subs = D.subjects.filter((x) => x.semesterId === sem.id);
    const all = generalExempt(subs, sem) != null;
    for (const x of subs) {
      const r = markOf(x, sem, all);
      if (r.auto && r.mark !== num(x.finalGrade)) {
        await api("set_subject_grade", { subjectId: x.id, semesterId: sem.id, credits: x.credits || 0, finalGrade: r.mark, marks: x.marks || {} });
        x.finalGrade = r.mark;
      }
    }
  }
}

const saveSem = async (m, patch) => { await api("upsert_semester", { semester: { ...m, ...patch }, archiveOthers: false }); Object.assign(m, patch); await resyncMarks(); renderMain(false); renderSidebar(); };

Object.assign(Actions, {
  semNew: () => semesterForm(null),
  semRename: (el) => semesterForm(D.semesters.find((m) => m.id === el.dataset.id)),
  semArchive: async (el) => {
    const m = D.semesters.find((x) => x.id === el.dataset.id);
    await api("upsert_semester", { semester: { ...m, archived: !m.archived }, archiveOthers: false });
    after(t(m.archived ? "sem_restored" : "sem_archived_toast"));
  },
  semDelete: async (el) => {
    if (!(await confirmBox(t("sem_delete_q")))) return;
    try { await api("delete_semester", { id: el.dataset.id }); after(t("deleted")); } catch (e) { toast(String(e), true); }
  },
  gsSys: async (el) => { await saveSettings({ gradeSystem: el.dataset.k }); await resyncMarks(); renderMain(false); },
  toggleArchivedSubjects: () => { st.showArchived = !st.showArchived; renderMain(false); },
});

document.addEventListener("input", (e) => {
  if (e.target.id !== "gsTarget") return;
  st.gsTarget = e.target.value;
  const out = $("#gsNeed");
  if (out) out.textContent = needText(st.gsTarget);
});

document.addEventListener("change", async (e) => {
  const el = e.target;
  // page settings: system details, a year's stage, ministerial years
  if (el.dataset.gs) { await saveSettings({ [el.dataset.gs]: +el.value }); await resyncMarks(); renderSidebar(); return renderMain(false); }
  if (el.dataset.semStage) return saveSem(D.semesters.find((m) => m.id === el.dataset.semStage), { stage: +el.value });
  if (el.dataset.semMin) return saveSem(D.semesters.find((m) => m.id === el.dataset.semMin), { ministerial: el.checked });
  // a subject's units / marks / semester: saved when the field is left
  const row = el.closest(".sg-row[data-sid]");
  if (!row || !(el.dataset.sg || el.dataset.mk)) return;
  const s = subj(row.dataset.sid);
  const credits = $("[data-sg=credits]", row) ? parseFloat($("[data-sg=credits]", row).value) || 0 : s.credits || 0;
  const semesterId = $("[data-sg=sem]", row)?.value || s.semesterId;
  const marks = { ...(s.marks || {}) };
  $$("[data-mk]", row).forEach((x) => { marks[x.dataset.mk] = x.type === "checkbox" ? x.checked : num(x.value); });
  const next = { ...s, marks, credits, semesterId };
  const sem = D.semesters.find((m) => m.id === semesterId);
  const siblings = D.subjects.filter((x) => x.semesterId === semesterId).map((x) => (x.id === s.id ? next : x));
  let r = markOf(next, sem, generalExempt(siblings, sem) != null);
  let finalGrade = r.auto ? r.mark : (() => { const v = $("[data-sg=grade]", row).value; return v === "" ? null : Math.min(100, Math.max(0, parseFloat(v))); })();
  try {
    await api("set_subject_grade", { subjectId: s.id, semesterId, credits, finalGrade, marks });
    Object.assign(s, { credits, finalGrade, semesterId, marks });
    // a general exemption can change the other subjects' marks too
    if (gSys() === "school") for (const x of D.subjects.filter((x) => x.semesterId === semesterId && x.id !== s.id)) {
      const m2 = markOf(x, sem, generalExempt(D.subjects.filter((y) => y.semesterId === semesterId), sem) != null);
      if (m2.auto && m2.mark !== num(x.finalGrade)) { await api("set_subject_grade", { subjectId: x.id, semesterId, credits: x.credits || 0, finalGrade: m2.mark, marks: x.marks || {} }); x.finalGrade = m2.mark; }
    }
    renderMain(false); renderSidebar();
  } catch (err) { toast(String(err), true); }
});

// animate the GPA ring in
new MutationObserver(() => {
  const c = $("[data-dash]");
  if (c && !c.dataset.done) { c.dataset.done = 1; requestAnimationFrame(() => requestAnimationFrame(() => { c.style.transition = anim() ? "stroke-dashoffset 1.2s cubic-bezier(.2,.9,.2,1)" : "none"; c.style.strokeDashoffset = c.dataset.dash; })); }
}).observe(document.getElementById("main"), { childList: true });
