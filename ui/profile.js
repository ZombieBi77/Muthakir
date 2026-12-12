"use strict";
/* The student's profile: education level first, then the fields that level needs.
   Used by the welcome wizard and by Settings → Account. Also: suggested subjects per grade. */

/** v: { level, university, college, department, stage, section, branch } */
function profileFieldsHTML(v) {
  const lv = v.level || "university", school = lv !== "university";
  return `<div class="field"><label>${t("level")}</label><div class="lvl-cards">${LEVELS.map((k) => `<div class="lvl-card ${k === lv ? "on" : ""}" data-pf-level="${k}"><span>${LVL_ICON[k]}</span><b>${t("lvl_" + k)}</b></div>`).join("")}</div></div>
    <div class="field"><label>${t(school ? "school" : "university")}</label><input class="input" data-pf="university" value="${esc(v.university || "")}" placeholder="${t(school ? "school_ph" : "acc_uni_ph")}"></div>
    ${school ? "" : `<div class="row"><div class="field"><label>${t("college")}</label><input class="input" data-pf="college" value="${esc(v.college || "")}" placeholder="${t("acc_college_ph")}"></div>
      <div class="field"><label>${t("department")}</label><input class="input" data-pf="department" value="${esc(v.department || "")}" placeholder="${t("acc_dept_ph")}"></div></div>`}
    <div class="field"><label>${t(school ? "grade" : "stage")}</label><div class="chips">${GRADES[lv].map((n) => `<div class="chip ${v.stage === n ? "on" : ""}" data-pf-stage="${n}">${school ? t("ordm_" + n) : t("stage_n", { n: t("ord_" + n) })}</div>`).join("")}</div></div>
    ${school ? `<div class="row">${lv === "prep" ? `<div class="field" style="flex:2"><label>${t("branch")}</label><div class="chips">${BRANCHES.map((b) => `<div class="chip ${v.branch === b ? "on" : ""}" data-pf-branch="${b}">${t("br_" + b)}</div>`).join("")}</div></div>` : ""}
      <div class="field"><label>${t("section")}</label><input class="input" data-pf="section" value="${esc(v.section || "")}" placeholder="${t("section_ph")}" maxlength="6" style="max-width:110px"></div></div>` : ""}`;
}

/** Wires the fields inside `root`; keeps `v` in sync and calls onChange(v, what). */
function bindProfile(root, v, onChange) {
  const paint = () => { root.innerHTML = profileFieldsHTML(v); wire(); };
  const wire = () => {
    $$("[data-pf-level]", root).forEach((c) => (c.onclick = () => {
      if (v.level === c.dataset.pfLevel) return;
      v.level = c.dataset.pfLevel;
      if (!GRADES[v.level].includes(v.stage)) v.stage = 0; // grade 5 doesn't exist in intermediate…
      if (v.level !== "prep") v.branch = "";
      onChange(v, "level"); // the caller may switch the app's wording first
      paint();
    }));
    $$("[data-pf-stage]", root).forEach((c) => (c.onclick = () => { const n = +c.dataset.pfStage; v.stage = v.stage === n ? 0 : n; $$("[data-pf-stage]", root).forEach((x) => x.classList.toggle("on", +x.dataset.pfStage === v.stage)); onChange(v, "stage"); }));
    $$("[data-pf-branch]", root).forEach((c) => (c.onclick = () => { const b = c.dataset.pfBranch; v.branch = v.branch === b ? "" : b; $$("[data-pf-branch]", root).forEach((x) => x.classList.toggle("on", x.dataset.pfBranch === v.branch)); onChange(v, "branch"); }));
    $$("[data-pf]", root).forEach((inp) => inp.addEventListener("input", () => { v[inp.dataset.pf] = inp.value.trim(); onChange(v, "text"); }));
  };
  paint();
}

// ── suggested subjects per grade (Iraqi curriculum; a starting point the student can edit)
const SUBJ = {
  isl: ["التربية الإسلامية", "Islamic Education", "🕌", "#10b981"], ar: ["اللغة العربية", "Arabic", "✍️", "#f97316"], en: ["اللغة الإنكليزية", "English", "🗣️", "#3b82f6"],
  math: ["الرياضيات", "Mathematics", "🧮", "#7c6cff"], sci: ["العلوم", "Science", "🔬", "#06b6d4"], phy: ["الفيزياء", "Physics", "⚡", "#eab308"],
  chem: ["الكيمياء", "Chemistry", "⚗️", "#ec4899"], bio: ["الأحياء", "Biology", "🧬", "#14b8a6"], soc: ["الاجتماعيات", "Social Studies", "🌍", "#84cc16"],
  comp: ["الحاسوب", "Computer", "💻", "#8b5cf6"], hist: ["التاريخ", "History", "📜", "#a16207"], geo: ["الجغرافية", "Geography", "🗺️", "#16a34a"],
  socio: ["علم الاجتماع", "Sociology", "👥", "#f43f5e"], phil: ["الفلسفة وعلم النفس", "Philosophy & Psychology", "🧠", "#8b5cf6"], econ: ["الاقتصاد", "Economics", "📈", "#ef4444"],
  read: ["القراءة", "Reading", "📖", "#f97316"],
};
function presetFor(s = D.settings) {
  const g = s.stage, b = s.branch;
  if (s.level === "primary") return g <= 3 ? ["isl", "read", "math", "sci", "en"] : ["isl", "ar", "en", "math", "sci", "soc"];
  if (s.level === "middle") return ["isl", "ar", "en", "math", "phy", "chem", "bio", "soc", ...(g === 3 ? [] : ["comp"])];
  if (s.level === "prep") {
    if (b === "lit") return ["isl", "ar", "en", "math", "hist", "geo", g === 4 ? "socio" : g === 5 ? "phil" : "econ"];
    if (b === "app") return ["isl", "ar", "en", "math", "phy", "chem", ...(g === 4 ? ["bio", "comp"] : [])];
    return ["isl", "ar", "en", "math", "phy", "chem", "bio", ...(g === 4 ? ["comp"] : [])];
  }
  return [];
}

function suggestForm() {
  if (!isSchool() || !D.settings.stage) return toast(t("suggest_need_grade"), true);
  const en = D.settings.lang === "en";
  const have = new Set(D.subjects.map((s) => s.name.trim()));
  const list = presetFor().map((k) => SUBJ[k]).filter((x) => !have.has(x[en ? 1 : 0]));
  if (!list.length) return subjectForm();
  const on = new Set(list.map((_, i) => i));
  const m = openModal(`<h2>${t("suggest_title")}</h2><p class="muted" style="margin-top:-4px">${esc(gradeLabel())}</p><p class="muted" style="font-size:13px">${t("suggest_sub")}</p>
    <div class="sug-grid">${list.map((x, i) => `<div class="sug on" data-i="${i}" style="--c:${x[3]}"><span class="sug-e">${x[2]}</span><b>${esc(x[en ? 1 : 0])}</b><i>${ic("check")}</i></div>`).join("")}</div>
    <div class="actions"><button class="btn" id="sgNo">${t("cancel")}</button><button class="btn primary" id="sgOk">${ic("plus")}${t("suggest_add")}</button></div>`, "sug-modal");
  $$(".sug", m).forEach((el) => (el.onclick = () => { const i = +el.dataset.i; on.has(i) ? on.delete(i) : on.add(i); el.classList.toggle("on", on.has(i)); }));
  $("#sgNo", m).onclick = closeModal;
  $("#sgOk", m).onclick = async () => {
    const picked = list.filter((_, i) => on.has(i));
    for (const x of picked) await api("upsert_subject", { subject: { id: "", name: x[en ? 1 : 0], code: "", color: x[3], icon: x[2], files: [] } });
    closeModal();
    st.view = "subjects";
    await after(t("suggest_added", { n: picked.length }));
    if (picked.length) confetti();
  };
}

// ── own photo as the avatar: pick a file, then frame it (drag to move, slider or wheel to zoom)
const PHOTO_BTN = () => `<button class="btn sm av-photo" type="button">${ic("image")}${t("av_photo")}</button>`;
/** Resolves to a small square picture (data URL), or null when cancelled. */
async function pickPhoto() {
  let src;
  try { src = await api("pick_avatar"); } catch (e) { console.error(e); toast(t("av_bad"), true); return null; }
  if (!src) return null;
  const img = new Image();
  img.src = src;
  try { await img.decode(); } catch { toast(t("av_bad"), true); return null; }
  return new Promise((done) => {
    const V = 240, base = V / Math.min(img.width, img.height);
    let z = 1, x = (V - img.width * base) / 2, y = (V - img.height * base) / 2, drag = null;
    const m = openModal(`<h2>${t("av_frame")}</h2><p class="muted" style="margin-top:-4px">${t("av_frame_sub")}</p>
      <div class="crop" id="cropBox" style="width:${V}px;height:${V}px"></div>
      <input type="range" id="cropZoom" min="1" max="4" step="0.01" value="1" style="display:block;width:${V}px;margin:14px auto">
      <div class="actions"><button class="btn" id="cropNo">${t("cancel")}</button><button class="btn primary" id="cropOk">${ic("check")}${t("av_use")}</button></div>`);
    const box = $("#cropBox", m), back = m.parentElement;
    box.appendChild(img);
    img.draggable = false;
    const paint = () => {
      const w = img.width * base * z, h = img.height * base * z;
      x = Math.min(0, Math.max(V - w, x)); y = Math.min(0, Math.max(V - h, y));
      img.style.cssText = `width:${w}px;height:${h}px;transform:translate(${x}px,${y}px)`;
    };
    const natural = { w: img.naturalWidth, h: img.naturalHeight };
    Object.defineProperties(img, { width: { value: natural.w }, height: { value: natural.h } }); // keep the real size once styled
    const zoom = (n) => { n = Math.max(1, Math.min(4, n)); x = V / 2 - (V / 2 - x) * (n / z); y = V / 2 - (V / 2 - y) * (n / z); z = n; $("#cropZoom", m).value = z; paint(); };
    paint();
    box.onpointerdown = (e) => { drag = [e.clientX - x, e.clientY - y]; box.setPointerCapture(e.pointerId); };
    box.onpointermove = (e) => { if (drag) { x = e.clientX - drag[0]; y = e.clientY - drag[1]; paint(); } };
    box.onpointerup = box.onpointercancel = () => (drag = null);
    box.onwheel = (e) => { e.preventDefault(); zoom(z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); };
    $("#cropZoom", m).oninput = (e) => zoom(+e.target.value);
    let out = null;
    $("#cropNo", m).onclick = closeModal;
    $("#cropOk", m).onclick = () => {
      const S = 256, k = S / V, c = document.createElement("canvas"), g = c.getContext("2d");
      c.width = c.height = S;
      g.fillStyle = "#fff"; g.fillRect(0, 0, S, S);
      g.imageSmoothingQuality = "high";
      g.drawImage(img, x * k, y * k, natural.w * base * z * k, natural.h * base * z * k);
      out = c.toDataURL("image/jpeg", 0.88);
      closeModal();
    };
    // closed in any way (button, Esc, click outside)
    const watch = new MutationObserver(() => { if (!back.isConnected || back.classList.contains("closing")) { watch.disconnect(); done(out); } });
    watch.observe(back, { attributes: true });
    watch.observe($("#modalRoot"), { childList: true });
  });
}

Object.assign(Actions, { suggestSubjects: () => suggestForm() });
