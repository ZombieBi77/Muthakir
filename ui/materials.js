"use strict";
/* A subject's "Files" tab: everything the subject owns in one place — its general files,
   the files inside its lectures, and links — filtered by type with one row of chips.
   Each type is shown the way it reads best: handouts as a list, photos as albums,
   videos and links as cards. */

const MAT_KINDS = [["all", "folder"], ["docs", "file"], ["images", "image"], ["video", "play"], ["audio", "mic"], ["links", "link"]];
const matKindOf = (f) => (f.kind === "image" ? "images" : f.kind === "video" ? "video" : f.kind === "audio" ? "audio" : "docs");

/** Every file and link of a subject, each with where it lives (general or a lecture). */
function subjectMaterials(s) {
  const files = [], links = [];
  const general = { subjectId: s.id, lectureId: null };
  (s.files || []).forEach((f) => files.push({ f, lec: null, target: general }));
  (s.links || []).forEach((k) => links.push({ k, lec: null }));
  for (const l of lecturesOf(s.id)) {
    l.files.forEach((f) => files.push({ f, lec: l, target: { subjectId: s.id, lectureId: l.id } }));
    (l.links || []).forEach((k) => links.push({ k, lec: l }));
  }
  return { files, links };
}
const matCount = (s) => { const m = subjectMaterials(s); return m.files.length + m.links.length; };

const lecTag = (lec) => (lec ? `<span class="mat-tag" data-act="openLecture" data-id="${lec.id}" title="${esc(lec.title)}">${lec.number}. ${esc(lec.title)}</span>` : "");
const matActs = (f, tg) => `<div class="mat-acts">
    <button class="btn icon sm ghost" data-act="renameFile" data-id="${f.id}" data-name="${esc(f.name)}" data-target="${tg}" title="${t("rename")}">${ic("edit")}</button>
    <button class="btn icon sm ghost" data-act="openExternal" data-path="${esc(f.path)}" title="${t("open_external")}">${ic("external")}</button>
    <button class="btn icon sm ghost" data-act="revealFile" data-path="${esc(f.path)}" title="${t("reveal")}">${ic("folder")}</button>
    <button class="btn icon sm ghost danger" data-act="removeFile" data-id="${f.id}" data-target="${tg}" title="${t("delete")}">${ic("trash")}</button></div>`;

function matDocs(items) {
  return `<div class="mat-list">${items.map(({ f, lec, target }, i) => {
    const tg = esc(JSON.stringify(target)), ext = (f.name.split(".").pop() || "").toUpperCase().slice(0, 4), col = EXT_COLORS[f.kind] || EXT_COLORS.other;
    const pages = f.id in INDEX && INDEX[f.id] ? ` · ${ic("search")}${INDEX[f.id]}` : "";
    return `<div class="mat-row" data-act="viewFile" data-path="${esc(f.path)}" data-kind="${f.kind}" data-name="${esc(f.name)}" style="--c:${col};--i:${i}">
      <span class="mat-ext">${esc(ext)}</span>
      <div class="mat-n"><b title="${esc(f.name)}">${esc(f.name.replace(/\.[^.]+$/, ""))}</b><span class="muted">${fmtSize(f.size)}${pages}</span></div>
      ${Prog.html(f)}${lecTag(lec)}${matActs(f, tg)}</div>`;
  }).join("")}</div>`;
}

/** Photos posted together ("… (1)", "… (2)") become one album. */
function matAlbums(items) {
  const albums = new Map();
  for (const it of items) {
    const label = it.f.name.replace(/\.[^.]+$/, "").replace(/\s*\(\d+\)$/, "").trim();
    const key = (it.lec ? it.lec.id : "") + "|" + label;
    (albums.get(key) || albums.set(key, { label, lec: it.lec, items: [] }).get(key)).items.push(it);
  }
  return [...albums.values()].map((a) => { const ap = a.items.length > 1 ? Prog.of(a.items[0].f, a.lec ? a.lec.id : a.items[0].target.subjectId) : null, here = ap ? Math.min(a.items.length, ap.pos) - 1 : -1; return `<div class="mat-album">
      <div class="mat-album-h"><b>${esc(a.label)}</b><span class="muted">${a.items.length > 1 ? t("mat_album_n", { n: a.items.length }) : ""}</span>${ap ? `<span class="rpg"><i><b style="width:${Prog.pct(ap)}%"></b></i>${t("photo_of", { a: ap.pos, b: ap.total })}</span>${ap.pos < ap.total ? `<button class="btn sm primary" data-act="viewFile" data-path="${esc(a.items[here].f.path)}" data-kind="image" data-name="${esc(a.items[here].f.name)}">${ic("play")}${t("resume")}</button>` : ""}` : ""}${lecTag(a.lec)}</div>
      <div class="gallery">${a.items.map(({ f, target }, i) => { const tg = esc(JSON.stringify(target)); return `<div class="ph ${i === here ? "here" : i < here ? "seen" : ""}" data-act="viewFile" data-path="${esc(f.path)}" data-kind="image" data-name="${esc(f.name)}" style="--i:${i}">
        <img loading="lazy" src="${esc(fileSrc(f.path))}" alt=""><span class="ph-n">${i + 1}</span>${i === here ? `<span class="ph-here">${t("here_badge")}</span>` : ""}
        <div class="acts"><button data-act="revealFile" data-path="${esc(f.path)}" title="${t("reveal")}">${ic("folder")}</button><button data-act="removeFile" data-id="${f.id}" data-target="${tg}" title="${t("delete")}">${ic("trash")}</button></div></div>`; }).join("")}</div></div>`; }).join("");
}

function matVideos(items) {
  return `<div class="mat-cards">${items.map(({ f, lec, target }) => { const tg = esc(JSON.stringify(target)); return `<div class="mat-card" data-act="viewFile" data-path="${esc(f.path)}" data-kind="video" data-name="${esc(f.name)}">
      <div class="mat-thumb vid"><span>${ic("play")}</span></div>
      <div class="mat-n"><b title="${esc(f.name)}">${esc(f.name.replace(/\.[^.]+$/, ""))}</b><span class="muted">${fmtSize(f.size)}${(() => { const n = (D.videoNotes || []).filter((x) => x.fileId === f.id).length; return n ? ` · 📝 ${n}` : ""; })()}</span>${Prog.html(f)}${lecTag(lec)}</div>${matActs(f, tg)}</div>`; }).join("")}</div>`;
}

function matAudio(items) {
  return `<div class="audios">${items.map(({ f, lec, target }) => { const tg = esc(JSON.stringify(target)); return `<div class="aud"><div class="ai">${ic("mic")}</div><div class="grow"><div class="t" title="${esc(f.name)}">${esc(f.name.replace(/\.[^.]+$/, ""))} ${lecTag(lec)}</div>
      <audio controls preload="metadata" src="${esc(fileSrc(f.path))}"></audio></div>
      <button class="btn icon sm ghost danger" data-act="removeFile" data-id="${f.id}" data-target="${tg}" title="${t("delete")}">${ic("trash")}</button></div>`; }).join("")}</div>`;
}

function matLinks(items, sid) {
  return `<div class="mat-cards">${items.map(({ k, lec }) => {
    const yt = ytId(k.url);
    return `<div class="mat-card" data-act="openUrl" data-id="${k.id}" data-url="${esc(k.url)}">
      <div class="mat-thumb">${yt ? `<img src="https://img.youtube.com/vi/${yt}/mqdefault.jpg" alt="" onerror="this.remove()"><span>${ic("play")}</span>` : `<span class="gl">${ic(/youtu/.test(k.url) ? "play" : "globe")}</span>`}</div>
      <div class="mat-n"><b title="${esc(k.title)}">${esc(k.title)}</b>${linkBadge(k) || `<span class="muted" style="direction:ltr;text-align:start">${esc(hostOf(k.url))}</span>`}${lecTag(lec)}</div>
      <div class="mat-acts"><button class="btn icon sm ghost danger" data-act="removeLink" ${lec ? `data-lecture="${lec.id}"` : `data-subject="${sid}"`} data-id="${k.id}" title="${t("delete")}">${ic("trash")}</button></div></div>`;
  }).join("")}</div>`;
}

function materialsView(s) {
  const m = subjectMaterials(s);
  const by = { docs: [], images: [], video: [], audio: [] };
  m.files.forEach((it) => by[matKindOf(it.f)].push(it));
  const counts = { all: m.files.length + m.links.length, docs: by.docs.length, images: by.images.length, video: by.video.length, audio: by.audio.length, links: m.links.length };
  const kind = counts[st.matKind] ? st.matKind : "all"; // a filter with nothing left falls back to "all"
  const tg = esc(JSON.stringify({ subjectId: s.id, lectureId: null }));
  const section = (k, html) => (kind === "all" ? `<div class="mat-sec"><div class="section-title">${ic(MAT_KINDS.find((x) => x[0] === k)[1])}${t("mat_" + k)}<span class="count">${counts[k]}</span></div>${html}</div>` : html);
  const parts = [];
  if ((kind === "all" || kind === "docs") && by.docs.length) parts.push(section("docs", matDocs(by.docs)));
  if ((kind === "all" || kind === "images") && by.images.length) parts.push(section("images", matAlbums(by.images)));
  if ((kind === "all" || kind === "video") && by.video.length) parts.push(section("video", matVideos(by.video)));
  if ((kind === "all" || kind === "audio") && by.audio.length) parts.push(section("audio", matAudio(by.audio)));
  if ((kind === "all" || kind === "links") && m.links.length) parts.push(section("links", matLinks(m.links, s.id)));
  return `<div class="mat-bar">
      <div class="chips">${MAT_KINDS.filter(([k]) => k === "all" || counts[k]).map(([k, i]) => `<div class="chip ${kind === k ? "on" : ""}" data-act="matKind" data-k="${k}">${ic(i)}${t("mat_" + k)} <span style="opacity:.7">${counts[k]}</span></div>`).join("")}</div>
      <span style="flex:1"></span>
      <button class="btn sm" data-act="matAddLink" data-id="${s.id}">${ic("link")}${t("add_link")}</button>
      <button class="btn sm primary" data-act="pickFiles" data-target="${tg}">${ic("upload")}${t("add_files")}</button></div>
    ${parts.join("") || `<div class="empty" style="padding:30px"><div class="art">🗂️</div><p>${t("no_files")}</p><p class="muted" style="font-size:12.5px">${t("drop_hint")}</p></div>`}`;
}

function subjectLinkForm(sid) {
  const m = openModal(`<h2>${t("mat_link_title")}</h2>
    <div class="field"><label>${t("link_url")}</label><input class="input" id="slUrl" style="direction:ltr" placeholder="https://"></div>
    <div class="field"><label>${t("link_title")}</label><input class="input" id="slTitle"></div>
    <div class="actions"><button class="btn" id="slNo">${t("cancel")}</button><button class="btn primary" id="slOk">${ic("plus")}${t("add")}</button></div>`);
  $("#slNo", m).onclick = closeModal;
  $("#slOk", m).onclick = async () => {
    const url = $("#slUrl", m).value.trim();
    if (!url) return $("#slUrl", m).focus();
    $("#slOk", m).disabled = true;
    try { await api("add_link", { subjectId: sid, url, title: $("#slTitle", m).value.trim() }); closeModal(); st.matKind = "links"; after(t("link_added")); }
    catch (e) { toast(String(e), true); $("#slOk", m).disabled = false; }
  };
}

Object.assign(Actions, {
  matKind: (el) => { st.matKind = el.dataset.k; renderMain(false); },
  matAddLink: (el) => subjectLinkForm(el.dataset.id),
  removeLink: async (el) => {
    if (!(await confirmBox(t("confirm_delete")))) return;
    await api("remove_link", el.dataset.subject ? { subjectId: el.dataset.subject, linkId: el.dataset.id } : { lectureId: el.dataset.lecture, linkId: el.dataset.id });
    after(t("deleted"));
  },
});
