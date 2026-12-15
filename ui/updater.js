"use strict";
/* New versions: asks GitHub on start (and every 6 hours), shows a card in the sidebar,
   and installs with one click. Nothing about the student is sent. */

const Updater = {
  info: null, busy: false,
  async check(manual) {
    if (this.busy) return;
    try {
      this.info = await api("check_update");
      if (this.info.version) {
        renderSidebar(); Mobile.paint(); this.paintPill();
        // a new version opens its window once by itself; "Later" leaves the button in the title bar
        const seen = localStorage.getItem("upd-seen") === this.info.version;
        const busy = $("#modalRoot")?.children.length || $("#onboard") || $("#reader, .fv");
        if (manual || (!seen && !busy)) { localStorage.setItem("upd-seen", this.info.version); this.open(); }
      }
      else if (manual) toast(t("upd_latest", { v: this.info.current }));
    } catch (e) { if (manual) toast(t("upd_offline"), true); else console.warn(e); }
    this.paintCard();
  },
  start() {
    const auto = () => D.settings.updateCheck !== false && this.check(false);
    setTimeout(auto, 5000);
    setInterval(auto, 6 * 36e5);
    if (T) T.event.listen("update-progress", (e) => {
      const p = Math.min(100, Math.round((e.payload / (this.info?.size || 1)) * 100));
      if ($("#updBar")) { $("#updBar").style.width = p + "%"; $("#updPct").textContent = p + "%"; }
    });
  },
  /** Small card above the profile in the sidebar. */
  sideHTML() {
    return this.info?.version ? `<button class="upd-side" data-act="updOpen">${ic("download")}<span><b>${t("upd_new")}</b><small>${t("upd_ver", { v: esc(this.info.version) })}</small></span></button>` : "";
  },
  cardHTML() {
    return `<div class="card"><h3>${ic("download")}${t("upd_title")}</h3>
      <div class="set-row"><span>${t("upd_auto")}<small class="muted rm-sub">${t("upd_auto_hint")}</small></span><div class="switch ${D.settings.updateCheck !== false ? "on" : ""}" data-act="updToggle"></div></div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:10px"><button class="btn sm" data-act="updCheck">${t("upd_check")}</button><span class="muted" id="updState">${this.info ? (this.info.version ? t("upd_ver", { v: esc(this.info.version) }) : t("upd_latest", { v: esc(this.info.current) })) : ""}</span></div></div>`;
  },
  /** Big green button in the title bar, there until the update is installed. */
  paintPill() {
    const p = $("#updPill");
    if (!p) return;
    p.hidden = !this.info?.version;
    if (this.info?.version) p.innerHTML = `<i></i>${ic("download")}<span>${t("upd_new")}</span><b>${esc(this.info.version)}</b><em>${t("upd_now")}</em>`;
  },
  paintCard() {
    const el = $("#updState");
    if (el && this.info) el.textContent = this.info.version ? t("upd_ver", { v: this.info.version }) : t("upd_latest", { v: this.info.current });
  },
  open() {
    const u = this.info;
    if (!u?.version) return;
    // release notes are simple markdown lists: show them as plain lines
    const lines = u.notes.split(/^#+\s*(?:التنزيل|Download)\s*$/m)[0].split(/\r?\n/).map((l) => l.replace(/^[#>\s]+|\*\*|`/g, "").replace(/^[-*]\s+/, "• ").trim()).filter(Boolean).slice(0, 14);
    const m = openModal(`<div class="upd-head"><span>🚀</span><div><h2>${t("upd_new")}</h2><span class="muted">${esc(u.current)} ← <b>${esc(u.version)}</b> · ${fmtSize(u.size)}</span></div></div>
      ${lines.length ? `<div class="upd-notes" dir="auto">${lines.map((l) => `<p dir="auto">${esc(l)}</p>`).join("")}</div>` : ""}
      <p class="muted" style="font-size:12.5px">🔒 ${t("upd_safe")}</p>
      <div id="updProg" hidden><div class="upd-bar"><i id="updBar" style="width:0"></i></div><p class="muted" style="text-align:center">${t("upd_loading")} <b id="updPct">0%</b></p></div>
      <div class="actions" id="updBtns"><button class="btn" id="updLater">${t("upd_later")}</button><button class="btn primary" id="updGo">${ic("download")}${t(u.canInstall ? "upd_now" : "upd_page")}</button></div>`);
    $("#updLater", m).onclick = closeModal;
    $("#updGo", m).onclick = async () => {
      if (this.busy) return;
      if (!u.canInstall) { closeModal(); return api("open_url", { url: u.page }); }
      this.busy = true;
      $("#updBtns", m).hidden = true;
      $("#updProg", m).hidden = false;
      try { await api("install_update"); if (MOBILE) closeModal(); } // a computer closes the app here; a phone asks to install
      catch (e) { console.error(e); closeModal(); toast(t(/permission/.test(String(e)) ? "upd_perm" : "upd_failed"), true); }
      this.busy = false;
    };
  },
};

Object.assign(Actions, {
  updOpen: () => Updater.open(),
  updCheck: () => Updater.check(true),
  updToggle: async () => { await saveSettings({ updateCheck: D.settings.updateCheck === false }); renderMain(false); Updater.paintCard(); },
});
