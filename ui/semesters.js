"use strict";
/* Semesters (with archiving) and the weighted average / GPA. */

/** Iraqi bands: 50 pass, 60 fair, 70 good, 80 very good, 90 excellent. */
const bandIdx = (g) => (g == null ? null : g >= 90 ? 4 : g >= 80 ? 3 : g >= 70 ? 2 : g >= 60 ? 1 : g >= 50 ? 0 : -1);
const BAND_COL = ["#64748b", "#06b6d4", "#3b82f6", "#8b5cf6", "#10b981"];
const bandName = (g) => { const i = bandIdx(g); return i == null ? "" : i < 0 ? t("band_fail") : L.bands[i]; };
const bandCol = (g) => { const i = bandIdx(g); return i == null ? "var(--muted)" : i < 0 ? "var(--danger)" : BAND_COL[i]; };
/** Common 4.0 conversion of a mark out of 100. */
const to4 = (g) => (g >= 90 ? 4 : g >= 85 ? 3.7 : g >= 80 ? 3.3 : g >= 75 ? 3 : g >= 70 ? 2.7 : g >= 65 ? 2.3 : g >= 60 ? 2 : g >= 55 ? 1.7 : g >= 50 ? 1 : 0);
const credOf = (s) => (isSchool() ? 1 : +s.credits || 1); // schools: a plain average

function gpaOf(subs) {
  const graded = subs.filter((s) => s.finalGrade != null && s.finalGrade !== "");
  const w = graded.reduce((a, s) => a + credOf(s), 0);
  const avg = w ? graded.reduce((a, s) => a + s.finalGrade * credOf(s), 0) / w : null;
  const gpa4 = w ? graded.reduce((a, s) => a + to4(s.finalGrade) * credOf(s), 0) / w : null;
  return { avg, gpa4, credits: w, graded: graded.length, total: subs.length };
}
const scale4 = () => !isSchool() && D.settings.gpaScale === "4";
const showGpa = (g) => (g.avg == null ? "—" : (scale4() ? g.gpa4.toFixed(2) : g.avg.toFixed(2)));
const gpaMax = () => (scale4() ? 4 : 100);

/** Coursework so far from the tracking tab, as a hint next to the final mark. */
function courseworkHint(s) {
  const gr = s.tracking?.grades || [];
  const done = gr.filter((g) => g.score != null && g.score !== "");
  if (!done.length) return "";
  return `${t("coursework")}: ${+done.reduce((a, g) => a + +g.score, 0).toFixed(2)} / ${+gr.reduce((a, g) => a + (+g.max || 0), 0).toFixed(2)}`;
}

function viewSemesters() {
  const sems = [...(D.semesters || [])].sort((a, b) => b.created - a.created);
  const cum = gpaOf(D.subjects);
  const pct = cum.avg == null ? 0 : (scale4() ? cum.gpa4 / 4 : cum.avg / 100);
  const C = 2 * Math.PI * 62;
  return `<div class="page-head"><div><h1>${t("nav_semesters")}</h1><p>${sems.length} ${t("semesters_n")} · ${D.subjects.length} ${t("stat_subjects")}</p></div><div class="spacer"></div>
      ${isSchool() ? "" : `<div class="seg" id="gpaScale">${[["percent", t("scale_pct")], ["4", "4.0"]].map(([k, l]) => `<button class="${(D.settings.gpaScale || "percent") === k ? "on" : ""}" data-act="gpaScale" data-k="${k}">${l}</button>`).join("")}</div>`}
      <button class="btn primary" data-act="semNew">${ic("plus")}${t("sem_new")}</button></div>
    <div class="card gpa-hero">
      <div class="gpa-ring"><svg width="150" height="150" viewBox="0 0 150 150"><circle cx="75" cy="75" r="62" stroke="var(--surface2)" stroke-width="12" fill="none"/>
        <circle cx="75" cy="75" r="62" stroke="url(#gpaG)" stroke-width="12" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-dash="${C * (1 - pct)}" transform="rotate(-90 75 75)"/>
        <defs><linearGradient id="gpaG"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent2)"/></linearGradient></defs></svg>
        <div class="gpa-v"><b>${showGpa(cum)}</b><span>/ ${gpaMax()}</span></div></div>
      <div class="gpa-info"><div class="muted">${t("gpa_cum")}</div>
        <h2 style="color:${cum.avg == null ? "var(--muted)" : bandCol(cum.avg)}">${cum.avg == null ? t("gpa_none") : bandName(cum.avg)}</h2>
        <div class="gpa-chips"><span>${ic("check")}${t("gpa_graded", { n: cum.graded, t: cum.total })}</span><span>${ic("book")}${t("gpa_credits", { n: +cum.credits.toFixed(1) })}</span>
        ${isSchool() || cum.avg == null ? "" : scale4() ? `<span>${t("gpa_pct_eq", { v: cum.avg.toFixed(2) })}</span>` : `<span>4.0: ${cum.gpa4.toFixed(2)}</span>`}</div>
        <p class="muted" style="font-size:12.5px;margin:8px 0 0">${t("gpa_hint")}</p></div>
    </div>
    <div class="stagger">${sems.map((m) => semCard(m, sems)).join("")}</div>`;
}

function semCard(m, sems) {
  const subs = D.subjects.filter((s) => s.semesterId === m.id);
  const g = gpaOf(subs);
  return `<div class="card sem-card ${m.archived ? "archived" : ""}">
    <div class="sem-head"><div><h3>${m.archived ? "🗄️" : "🟢"} ${esc(m.name)}</h3>
      <span class="sem-badge ${m.archived ? "" : "cur"}">${t(m.archived ? "sem_archived" : "sem_current")}</span><span class="muted" style="font-size:12.5px">${subs.length} ${t("stat_subjects")}</span></div>
      <div class="sem-avg"><span class="muted">${t("sem_avg")}</span><b style="color:${g.avg == null ? "var(--muted)" : bandCol(g.avg)}">${showGpa(g)}</b>${g.avg != null ? `<small>${bandName(g.avg)}</small>` : ""}</div>
      <div class="sem-acts"><button class="btn icon sm ghost" data-act="semRename" data-id="${m.id}" title="${t("rename")}">${ic("edit")}</button>
        <button class="btn sm ${m.archived ? "" : "ghost"}" data-act="semArchive" data-id="${m.id}">${ic("db")}${t(m.archived ? "sem_unarchive" : "sem_archive")}</button>
        ${subs.length ? "" : `<button class="btn icon sm ghost danger" data-act="semDelete" data-id="${m.id}" title="${t("delete")}">${ic("trash")}</button>`}</div></div>
    ${subs.length ? `<div class="sg-table ${isSchool() ? "no-cred" : ""}"><div class="sg-row sg-h"><span>${t("subject")}</span>${isSchool() ? "" : `<span>${t("credits")}</span>`}<span>${t("final_mark")}</span><span>${t("band")}</span>${sems.length > 1 ? `<span>${t("semester")}</span>` : ""}</div>
      ${subs.map((s) => `<div class="sg-row" data-sid="${s.id}"><span class="sg-n" data-act="openSubject" data-id="${s.id}"><i style="background:${s.color}"></i>${s.icon} ${esc(s.name)}${courseworkHint(s) ? `<small class="muted">${courseworkHint(s)}</small>` : ""}</span>
        ${isSchool() ? "" : `<input class="input sm" type="number" min="0" max="30" step="0.5" data-sg="credits" value="${s.credits || ""}" placeholder="1">`}
        <input class="input sm" type="number" min="0" max="100" step="0.01" data-sg="grade" value="${s.finalGrade ?? ""}" placeholder="—">
        <span class="sg-band" style="--c:${bandCol(s.finalGrade)}">${s.finalGrade != null ? bandName(s.finalGrade) : t("not_yet")}</span>
        ${sems.length > 1 ? `<select class="input sm" data-sg="sem">${sems.map((x) => `<option value="${x.id}" ${x.id === s.semesterId ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : ""}</div>`).join("")}</div>`
      : `<div class="muted" style="padding:10px 0">${t("sem_empty")}</div>`}
  </div>`;
}

function semesterForm(m) {
  const cur = (D.semesters || []).filter((x) => !x.archived);
  const md = openModal(`<h2>${t(m ? "rename" : "sem_new")}</h2>
    <div class="field"><label>${t("sem_name")}</label><input class="input" id="smName" value="${esc(m?.name || "")}" placeholder="${t("sem_name_ph")}"></div>
    ${!m && cur.length ? `<label class="check-row"><input type="checkbox" id="smArch" checked> ${t("sem_archive_cur")}</label><p class="muted" style="font-size:12.5px">${t("sem_new_hint")}</p>` : ""}
    <div class="actions"><button class="btn" id="smCancel">${t("cancel")}</button><button class="btn primary" id="smSave">${ic("check")}${t(m ? "save" : "add")}</button></div>`);
  $("#smCancel", md).onclick = closeModal;
  $("#smSave", md).onclick = async () => {
    const name = $("#smName", md).value.trim();
    if (!name) return $("#smName", md).focus();
    await api("upsert_semester", { semester: { ...(m || {}), id: m?.id || "", name, archived: !!m?.archived }, archiveOthers: !m && !!$("#smArch", md)?.checked });
    closeModal();
    after(t("saved"));
  };
}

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
  gpaScale: async (el) => { await saveSettings({ gpaScale: el.dataset.k }); renderMain(false); },
  toggleArchivedSubjects: () => { st.showArchived = !st.showArchived; renderMain(false); },
});

// credits / final mark / semester edits save when the field is left
document.addEventListener("change", async (e) => {
  const row = e.target.closest(".sg-row[data-sid]");
  if (!row || !e.target.dataset.sg) return;
  const s = subj(row.dataset.sid);
  const credits = $("[data-sg=credits]", row) ? parseFloat($("[data-sg=credits]", row).value) || 0 : s.credits || 0;
  const gv = $("[data-sg=grade]", row).value;
  const finalGrade = gv === "" ? null : Math.min(100, Math.max(0, parseFloat(gv)));
  const semesterId = $("[data-sg=sem]", row)?.value || s.semesterId;
  try {
    await api("set_subject_grade", { subjectId: s.id, semesterId, credits, finalGrade });
    Object.assign(s, { credits, finalGrade, semesterId });
    renderMain(false); renderSidebar();
  } catch (err) { toast(String(err), true); }
});

// animate the GPA ring in
new MutationObserver(() => {
  const c = $("[data-dash]");
  if (c && !c.dataset.done) { c.dataset.done = 1; requestAnimationFrame(() => requestAnimationFrame(() => { c.style.transition = anim() ? "stroke-dashoffset 1.2s cubic-bezier(.2,.9,.2,1)" : "none"; c.style.strokeDashoffset = c.dataset.dash; })); }
}).observe(document.getElementById("main"), { childList: true });
