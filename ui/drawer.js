"use strict";
// ───────────────────────── drawer (lecture) ─────────────────────────
function openDrawer(id, dtab) {
  st.lectureId = id;
  st.dtab = dtab || "files";
  renderDrawer(true);
}
function closeDrawer() {
  const dr = $(".drawer");
  if (Rec.active) Rec.mr.stop(); // closing the lecture saves an ongoing recording
  st.lectureId = null;
  if (!dr) return;
  dr.classList.add("closing");
  $(".drawer-back")?.classList.add("closing");
  $(".drawer-back").style.animation = "fadeOut .28s forwards";
  setTimeout(() => ($("#drawerRoot").innerHTML = ""), anim() ? 280 : 0);
}
function renderDrawer(animate) {
  const l = D.lectures.find((x) => x.id === st.lectureId);
  if (!l) { $("#drawerRoot").innerHTML = ""; st.lectureId = null; return; }
  const s = subj(l.subjectId);
  const target = { subjectId: l.subjectId, lectureId: l.id };
  const of = (k) => l.files.filter((f) => tabOfKind(f.kind) === k);
  const tabs = [["files", "file", of("files").length, "tab_files"], ["photos", "image", of("photos").length, "tab_photos"], ["audio", "mic", of("audio").length, "tab_audio"],
    ["links", "link", l.links.length, "tab_links"], ["notes", "note", "", "notes"], ["formulas", "sigma", l.formulas.split("\n").filter((x) => x.trim()).length || "", "formulas"]];
  let body = "";
  const tgj = esc(JSON.stringify(target));
  const pdfs = of("files").filter((f) => f.kind === "pdf").length;
  if (st.dtab === "files") body = (pdfs >= 2 ? `<div class="tool-strip"><button class="btn sm" data-act="toolMerge" data-id="${l.id}">📚 ${t("merge_lecture_pdfs")}</button></div>` : "")
    + filesBlock(of("files"), target) + `<div class="hint">${ic("sparkle")}${t("paste_hint")}</div>`;
  else if (st.dtab === "photos") body = `<div class="tool-strip">${MOBILE ? `<button class="btn sm primary" data-act="camera" data-target="${tgj}">${ic("camera")}${t("take_photo")}</button>` : ""}<button class="btn sm" data-act="wifiOpen" data-target="${tgj}">📱 ${t("wifi_btn")}</button>${of("photos").length ? `<button class="btn sm" data-act="toolImages" data-id="${l.id}">🖼️ ${t("images_to_pdf_btn")}</button>` : ""}</div>` + photosBlock(of("photos"), target);
  else if (st.dtab === "audio") body = audioBlock(of("audio"), target);
  else if (st.dtab === "links") body = linksBlock(l);
  else if (st.dtab === "notes") body = `<textarea class="input" rows="16" data-autosave="notes" placeholder="${t("notes_ph")}">${esc(l.notes)}</textarea>
    <div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="btn sm" data-act="addSelToCheat">${ic("sigma")}${t("add_selection_summary")}</button></div>`;
  else body = `<textarea class="input formula" rows="9" data-autosave="formulas" placeholder="${esc(t("formulas_ph"))}">${esc(l.formulas)}</textarea><div class="formula-preview" id="fPrev">${formulaPreview(l.formulas)}</div>`;
  const root = $("#drawerRoot");
  const keep = $(".drawer-body")?.scrollTop || 0;
  root.innerHTML = `<div class="drawer-back" data-act="closeDrawer" style="${animate ? "" : "animation:none"}"></div>
    <div class="drawer" style="${animate ? "" : "animation:none"}">
      <div class="drawer-head">
        <div class="top">
          <h2>${l.number}. ${esc(l.title)}</h2>
          <span class="save-ind" id="saveInd"></span>
          <button class="btn icon sm ghost" data-act="wifiOpen" data-target="${esc(JSON.stringify(target))}" title="${t("wifi_title")}">📱</button>
          <button class="btn icon sm ghost" data-act="openLectureDir" data-target="${esc(JSON.stringify(target))}" title="${t("open_folder")}">${ic("folder")}</button>
          <button class="btn icon sm ghost" data-act="editLecture" data-id="${l.id}" title="${t("edit")}">${ic("edit")}</button>
          <button class="btn icon sm ghost danger" data-act="deleteLecture" data-id="${l.id}" title="${t("delete")}">${ic("trash")}</button>
          <button class="btn icon sm ghost" data-act="closeDrawer" title="${t("close")}">${ic("x")}</button>
        </div>
        <div class="muted" style="font-size:13px;margin:4px 0 14px"><span class="dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${s?.color}"></span> ${s?.icon} ${esc(s?.name)}${l.date ? " · " + fmt(parseAt(l.date), { day: "numeric", month: "long", year: "numeric" }) : ""}
          ${(() => { const n = D.questions.filter((q) => q.lectureIds.includes(l.id)).length; return n ? `<button class="q-chip" data-act="qLinked" data-id="${l.id}">🔥 ${t("q_linked", { n })}</button>` : ""; })()}</div>
        <div class="seg">${STATUS.map(([k, c]) => `<button class="${l.status === k ? "on" : ""}" style="--c:${c}" data-act="setStatus" data-id="${l.id}" data-s="${k}"><span class="d"></span>${t("st_" + k)}</button>`).join("")}</div>
        <div class="tabs dtabs"><div class="tab-pill"></div>${tabs.map(([k, i, n, lbl]) => `<div class="tab ${st.dtab === k ? "on" : ""}" data-act="drawerTab" data-t="${k}" title="${t(lbl)}">${ic(i)}<span class="lbl">${t("dt_" + k)}</span>${n !== "" && n !== 0 ? `<span class="cnt">${n}</span>` : ""}</div>`).join("")}</div>
      </div>
      <div class="drawer-body"><div class="${animate ? "" : ""}">${body}</div></div>
    </div>`;
  $(".drawer-body").scrollTop = keep;
  placeTabPill();
  $$("[data-autosave]", root).forEach(bindAutosave);
}
function photosBlock(files, target) {
  const tg = esc(JSON.stringify(target));
  return `<div class="dropzone" data-act="pickFiles" data-target="${tg}">${ic("image")}<span><b>${t("add_files")}</b> — ${t("paste_hint")}</span></div>
    ${files.length ? `<div class="gallery">${files.map((f, i) => `<div class="ph" data-act="viewFile" data-path="${esc(f.path)}" data-kind="image" data-name="${esc(f.name)}" style="--i:${i}">
        <img loading="lazy" src="${esc(fileSrc(f.path))}" alt="">
        <div class="acts"><button data-act="revealFile" data-path="${esc(f.path)}" title="${t("reveal")}">${ic("folder")}</button><button data-act="removeFile" data-id="${f.id}" data-target="${tg}" title="${t("delete")}">${ic("trash")}</button></div></div>`).join("")}</div>`
    : `<div class="empty" style="padding:24px"><div class="art">📷</div><p>${t("no_photos")}</p></div>`}`;
}

function audioBlock(files, target) {
  const tg = esc(JSON.stringify(target));
  const rec = Rec.active
    ? `<div class="recorder on"><button class="rec-btn on" data-act="stopRec">${ic("stop")}</button><div class="grow"><b>${t("recording")}</b><div class="muted" id="recTime">00:00</div></div><canvas id="recViz" width="260" height="44"></canvas><button class="btn sm primary" data-act="stopRec">${t("stop_record")}</button></div>`
    : `<div class="recorder"><button class="rec-btn" data-act="startRec" data-target="${tg}">${ic("mic")}</button><div class="grow"><b>${t("record")}</b><div class="muted" style="font-size:12px">${t("drop_hint")}</div></div><button class="btn sm" data-act="pickFiles" data-target="${tg}">${ic("upload")}${t("add_files")}</button></div>`;
  return rec + (files.length
    ? `<div class="audios">${[...files].reverse().map((f) => `<div class="aud"><div class="ai">${ic("mic")}</div><div class="grow"><div class="t" title="${esc(f.name)}">${esc(f.name.replace(/\.[^.]+$/, ""))}</div>
        <audio controls preload="metadata" src="${esc(fileSrc(f.path))}"></audio></div>
        <div class="muted" style="font-size:11px;text-align:end">${fmtSize(f.size)}<br>${fmt(new Date(f.added), { day: "numeric", month: "short" })}</div>
        <button class="btn icon sm ghost" data-act="renameFile" data-id="${f.id}" data-name="${esc(f.name)}" data-target="${tg}" title="${t("rename")}">${ic("edit")}</button>
        <button class="btn icon sm ghost danger" data-act="removeFile" data-id="${f.id}" data-target="${tg}" title="${t("delete")}">${ic("trash")}</button></div>`).join("")}</div>`
    : `<div class="empty" style="padding:24px"><div class="art">🎙️</div><p>${t("no_audio")}</p></div>`);
}

function linksBlock(l) {
  return `<div class="link-form card"><div class="row"><input class="input" id="lnUrl" placeholder="${t("link_url")}" style="direction:ltr;flex:1.4"><input class="input" id="lnTitle" placeholder="${t("link_title")}"></div>
      <div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="btn primary sm" data-act="addLink" data-id="${l.id}">${ic("plus")}${t("add_link")}</button></div></div>
    ${l.links.length ? `<div class="links">${[...l.links].reverse().map((k) => {
      const yt = ytId(k.url);
      return `<div class="lnk" data-act="openUrl" data-id="${k.id}" data-url="${esc(k.url)}">
        <div class="th">${yt ? `<img src="https://img.youtube.com/vi/${yt}/mqdefault.jpg" alt="" onerror="this.remove()"><span class="yt">${ic("play")}</span>` : `<span class="gl">${ic("globe")}</span>`}</div>
        <div class="grow"><div class="t">${esc(k.title)}</div><div class="muted" style="font-size:12px;direction:ltr;text-align:start">${esc(hostOf(k.url))}</div></div>
        <button class="btn icon sm ghost danger" data-act="removeLink" data-lecture="${l.id}" data-id="${k.id}" title="${t("delete")}">${ic("trash")}</button></div>`;
    }).join("")}</div>` : `<div class="empty" style="padding:24px"><div class="art">🔗</div><p>${t("no_links")}</p></div>`}
    <div class="hint">${ic("sparkle")}${t("paste_hint")}</div>`;
}

// ── voice recorder (MediaRecorder → Rust saves the file into the lecture folder)
async function startRec(target) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const ctx = new AudioContext(), an = ctx.createAnalyser();
    an.fftSize = 64;
    ctx.createMediaStreamSource(stream).connect(an);
    Object.assign(Rec, { active: true, mr, stream, ctx, an, target, t0: Date.now() });
    mr.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      ctx.close();
      Rec.active = false;
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      try {
        await api("save_bytes", { target, name: `${t("recording_name")} ${stamp()}.webm`, data: await b64(blob) });
        after(t("recording_saved"));
      } catch (e) { toast(String(e), true); renderDrawer(false); }
    };
    mr.start(1000);
    renderDrawer(false);
    recLoop();
  } catch (e) {
    console.error(e);
    toast(t("mic_error"), true);
  }
}
function recLoop() {
  if (!Rec.active) return;
  const s = Math.floor((Date.now() - Rec.t0) / 1000);
  const tm = $("#recTime");
  if (tm) tm.textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  const c = $("#recViz");
  if (c) {
    const x = c.getContext("2d"), data = new Uint8Array(Rec.an.frequencyBinCount);
    Rec.an.getByteFrequencyData(data);
    x.clearRect(0, 0, c.width, c.height);
    const col = getComputedStyle(document.documentElement).getPropertyValue("--accent");
    const n = 26, w = c.width / n;
    for (let i = 0; i < n; i++) {
      const v = data[Math.floor(i * data.length / n)] / 255, h = Math.max(3, v * c.height);
      x.fillStyle = col; x.globalAlpha = .45 + v * .55;
      x.beginPath(); x.roundRect(i * w + 2, (c.height - h) / 2, w - 4, h, 3); x.fill();
    }
  }
  requestAnimationFrame(recLoop);
}

const formulaPreview = (txt) => txt.split("\n").filter((x) => x.trim()).map((x) => `<div>${esc(x)}</div>`).join("");

function bindAutosave(ta) {
  const field = ta.dataset.autosave;
  const save = debounce(async () => {
    const l = D.lectures.find((x) => x.id === st.lectureId);
    if (!l) return;
    l[field] = ta.value;
    try {
      await api("upsert_lecture", { lecture: l });
      const ind = $("#saveInd");
      if (ind) { ind.className = "save-ind ok"; ind.innerHTML = `${ic("check")}${t("saved")}`; }
    } catch (e) { toast(String(e), true); }
  }, 600);
  ta.addEventListener("input", () => {
    const ind = $("#saveInd");
    if (ind) { ind.className = "save-ind"; ind.textContent = t("saving"); }
    if (field === "formulas" && $("#fPrev")) $("#fPrev").innerHTML = formulaPreview(ta.value);
    save();
  });
}

