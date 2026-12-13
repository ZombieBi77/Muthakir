"use strict";
/* Backups: full archive export, restore (with a preview + confirm), daily snapshots,
   and an automatic full backup into a folder the user picks (OneDrive, USB…). */

const BK = { list: null, busy: "" };

const bkWhen = (ms) => {
  if (!ms) return t("bk_never");
  const d = new Date(ms), days = Math.floor((new Date(todayStr()) - new Date(ymd(d))) / 864e5);
  const time = fmt(d, { hour: "2-digit", minute: "2-digit" });
  if (days <= 0) return `${t("today")} ${time}`;
  if (days === 1) return `${t("yesterday")} ${time}`;
  return fmt(d, { weekday: "short", day: "numeric", month: "short" });
};

function backupCard() {
  const s = D.settings, every = s.backupEvery || 7, folder = s.backupFolder || "";
  const list = BK.list || [];
  const autos = list.filter((b) => b.kind === "auto");
  return `<div class="card bk-card" style="grid-column:1/-1"><h3>${ic("db")}${t("bk_title")}</h3>
    <div class="bk-grid">
      <div class="bk-box">
        <div class="bk-ic">${ic("download")}</div>
        <b>${t("bk_full")}</b><p class="muted">${t("bk_full_hint")}</p>
        <div class="bk-btns"><button class="btn sm primary" data-act="bkExport" ${BK.busy ? "disabled" : ""}>${ic("download")}${t("bk_export")}</button>
        <button class="btn sm" data-act="bkImport" ${BK.busy ? "disabled" : ""}>${ic("upload")}${t("bk_restore")}</button></div>
      </div>
      <div class="bk-box pc-only">
        <div class="bk-ic">${ic("clock")}</div>
        <b>${t("bk_auto")}</b><p class="muted">${t("bk_auto_hint")}</p>
        <div class="path ${folder ? "" : "muted"}">${esc(folder || t("bk_no_folder"))}</div>
        <div class="bk-btns"><button class="btn sm" data-act="bkPickFolder">${ic("folder")}${t(folder ? "change" : "bk_pick_folder")}</button>
        ${folder ? `<select class="input sm" id="bkEvery">${[1, 3, 7].map((n) => `<option value="${n}" ${n === every ? "selected" : ""}>${t("bk_every_" + n)}</option>`).join("")}</select>
        <button class="btn sm" data-act="bkRunAuto" ${BK.busy ? "disabled" : ""}>${ic("zap")}${t("bk_now")}</button>
        <button class="btn sm ghost" data-act="bkAutoOff">${t("bk_off")}</button>` : ""}</div>
        ${folder ? `<div class="muted bk-last">${t("bk_last")}: <b>${bkWhen(D.lastFullBackup)}</b></div>` : ""}
      </div>
    </div>
    <div class="bk-prog ${BK.busy ? "on" : ""}" id="bkProg"><span id="bkProgT">${BK.busy ? t("bk_working_" + BK.busy) : ""}</span><div class="bar"><i id="bkProgBar" style="width:0"></i></div></div>
    <details class="bk-points" ${list.length ? "" : "hidden"}>
      <summary>${ic("check")}${t("bk_points", { n: autos.length })} <span class="muted">— ${t("bk_points_hint")}</span></summary>
      <div class="bk-list">${list.map((b) => `<div class="bk-row"><span class="bk-kind ${b.kind}">${t("bk_kind_" + b.kind)}</span>
        <span class="bk-date">${bkWhen(b.modified)}</span><span class="muted">${fmtSize(b.size)}</span>
        <button class="btn sm ghost" data-act="bkRestorePoint" data-path="${esc(b.path)}">${ic("back")}${t("bk_restore_this")}</button></div>`).join("")}</div>
    </details>
  </div>`;
}

async function bkRefreshList() {
  BK.list = await api("backup_list");
  if (st.view === "settings") renderMain(false);
}

function bkSetBusy(kind) {
  BK.busy = kind;
  $$("[data-act^=bk]").forEach((b) => (b.disabled = !!kind && b.tagName === "BUTTON" && b.dataset.act !== "bkPickFolder" && b.dataset.act !== "bkAutoOff"));
  const p = $("#bkProg");
  if (p) { p.classList.toggle("on", !!kind); $("#bkProgT").textContent = kind ? t("bk_working_" + kind) : ""; $("#bkProgBar").style.width = "0"; }
}

/** Shows what a backup contains, asks before replacing everything, then restores. */
async function bkConfirmRestore(info) {
  const when = info.created ? fmtDT(new Date(info.created)) : "—";
  const ok = await new Promise((res) => {
    const m = openModal(`<div class="bk-confirm">
      <div class="bk-ic big">${ic("upload")}</div>
      <h2>${t("bk_confirm_title")}</h2>
      <p class="muted">${t(info.kind === "archive" ? "bk_kind_archive" : "bk_kind_data")} · ${when}</p>
      <div class="bk-stats"><div><b>${info.subjects}</b><span>${t("nav_subjects")}</span></div><div><b>${info.lectures}</b><span>${t("lectures")}</span></div><div><b>${info.files}</b><span>${t("files")}</span></div><div><b>${info.notes}</b><span>${t("bk_notes")}</span></div></div>
      <p class="bk-warn">${t("bk_confirm_warn")}</p>
      ${info.kind === "data" ? `<p class="muted" style="font-size:12px">${t("bk_data_only")}</p>` : ""}
      <div class="actions"><button class="btn" id="cNo">${t("cancel")}</button><button class="btn primary" id="cYes">${ic("check")}${t("bk_restore_go")}</button></div></div>`, "bk-modal");
    $("#cNo", m).onclick = () => { closeModal(); res(false); };
    $("#cYes", m).onclick = () => { closeModal(); res(true); };
  });
  if (!ok) return;
  bkSetBusy("restore");
  try {
    await api("backup_restore", { path: info.path });
    toast(t("bk_restored"));
    setTimeout(() => location.reload(), 700); // simplest way to show every view with the restored data
  } catch (e) {
    bkSetBusy("");
    toast(String(e), true);
  }
}

Object.assign(Actions, {
  bkExport: async () => {
    bkSetBusy("export");
    try {
      const p = await api("export_backup");
      if (p) toast(t("bk_exported"));
    } catch (e) { toast(String(e), true); }
    bkSetBusy("");
  },
  bkImport: async () => {
    try {
      const info = await api("backup_pick");
      if (info) await bkConfirmRestore(info);
    } catch (e) { toast(String(e), true); }
  },
  bkRestorePoint: async (el) => {
    try { await bkConfirmRestore(await api("backup_inspect", { path: el.dataset.path })); } catch (e) { toast(String(e), true); }
  },
  bkPickFolder: async () => {
    const f = await api("pick_folder");
    if (!f) return;
    await api("backup_set_auto", { folder: f, every: D.settings.backupEvery || 7 });
    D.settings.backupFolder = f;
    renderMain(false);
    toast(t("bk_folder_set"));
  },
  bkAutoOff: async () => {
    await api("backup_set_auto", { folder: "", every: D.settings.backupEvery || 7 });
    D.settings.backupFolder = "";
    renderMain(false);
  },
  bkRunAuto: async () => {
    bkSetBusy("auto");
    try {
      await api("backup_run_auto");
      D.lastFullBackup = Date.now();
      toast(t("bk_exported"));
    } catch (e) { toast(String(e), true); }
    bkSetBusy("");
    renderMain(false);
  },
});

document.addEventListener("change", async (e) => {
  if (e.target.id !== "bkEvery") return;
  const every = +e.target.value;
  await api("backup_set_auto", { folder: D.settings.backupFolder, every });
  D.settings.backupEvery = every;
});

if (T) {
  T.event.listen("backup-progress", (e) => {
    const [, done, total] = e.payload, bar = $("#bkProgBar");
    if (bar && total) bar.style.width = `${Math.round(done / total * 100)}%`;
  });
  T.event.listen("auto-backup", () => { D.lastFullBackup = Date.now(); toast(t("bk_auto_done")); if (st.view === "settings") renderMain(false); });
  T.event.listen("auto-backup-failed", (e) => toast(`${t("bk_auto_failed")}: ${e.payload}`, true));
}
