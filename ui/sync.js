"use strict";
/* Sync between the computer and the phone over the same Wi-Fi (the work is in sync.rs).
   Computer: shows the QR code and waits. Phone: scans once, then syncs by itself when the
   app opens, after changes, and every few minutes. */

const Sync = {
  info: null, busy: false, text: "", _t: 0,

  async start() {
    if (!T && !MOBILE) return;
    await this.load();
    if (T) {
      T.event.listen("data-changed", () => this.fresh());
      T.event.listen("sync-seen", async (e) => { await this.load(); this.paint(); if (e.payload) toast(t("sync_done_pc", { n: this.info.peer || t("sync_phone") })); });
      T.event.listen("sync-progress", (e) => { const [a, b, up] = e.payload; this.text = t(up ? "sync_sending" : "sync_getting", { a: a + 1, b }); this.paintState(); });
    }
    if (!MOBILE) return;
    setTimeout(() => this.auto(), 2500);
    setInterval(() => { if (!document.hidden) this.auto(); }, 3 * 60000);
    // a change made here goes to the computer shortly after
    onApi = (cmd) => { if (/^(upsert|delete|save|set_|add_|remove|toggle|import|pick_files|rename|redistribute)/.test(cmd) && !this._t) this._t = setTimeout(() => { this._t = 0; this.auto(); }, 25000); };
  },
  async load() { this.info = await api("sync_info").catch((e) => { console.warn(e); return this.info; }); },

  /** New data arrived from the other device: show it, but never under the student's typing. */
  async fresh() {
    const typing = () => document.activeElement?.closest?.("textarea, input, [contenteditable]");
    if (typing()) { document.activeElement.addEventListener("blur", () => setTimeout(() => this.fresh(), 300), { once: true }); return; }
    await refresh();
    applyPrefs();
    if (st.subjectId && !subj(st.subjectId)) { st.subjectId = null; if (st.view === "subject") st.view = "subjects"; }
    if (st.lectureId && !D.lectures.some((l) => l.id === st.lectureId)) closeDrawer();
    renderAll(false);
    if (Reader.isOpen()) { Reader.anns = D.annotations.filter((a) => a.fileId === Reader.file.id); Reader.pages?.forEach((_, i) => Reader.drawAnns(i)); Reader.renderSide(); }
  },

  auto() { if (this.info?.paired && !document.hidden) this.now(false); },
  async now(manual) {
    if (this.busy) return;
    this.busy = true; this.text = t("sync_looking");
    this.paintState();
    try {
      const r = await api("sync_now");
      if (manual || r.got || r.sent) toast(r.changed || r.got || r.sent ? t("sync_ok") : t("sync_same"));
    } catch (e) { if (manual) toast(this.why(e), true); else console.warn("sync", e); }
    this.busy = false; this.text = "";
    await this.load();
    this.paint();
  },
  why(e) {
    e = String(e);
    return t(e.includes("version") ? "sync_e_version" : e.includes("offline") ? "sync_e_offline" : e.includes("key") || e.includes("paired") || e.includes("code") ? "sync_e_key" : "sync_e_other");
  },
  async pair(code) {
    if (this.busy) return;
    this.busy = true; this.text = t("sync_looking"); this.paintState();
    try { await api("sync_pair", { code }); toast(t("sync_ok")); confetti(); if (!D.settings.onboarded) await saveSettings({ onboarded: true, tourDone: true }); } catch (e) { toast(this.why(e), true); }
    this.busy = false; this.text = "";
    await this.load();
    this.paint();
  },
  async scan() {
    const B = T?.barcodeScanner;
    if (!B) return toast(t("sync_e_camera"), true);
    try {
      if ((await B.checkPermissions()) !== "granted" && (await B.requestPermissions()) !== "granted") return toast(t("sync_e_camera"), true);
      this.scanning = true; this.stopped = false;
      const r = await B.scan({ formats: ["QR_CODE"], windowed: false });
      if (r?.content) this.pair(r.content);
    } catch (e) { if (!this.stopped && !/cancel/i.test(String(e?.message || e))) toast(t("sync_e_camera"), true); }
    finally { this.scanning = false; }
  },
  // Back while the camera is open closes it instead of leaving the user stuck there.
  stopScan() { if (!this.scanning) return false; this.scanning = false; this.stopped = true; T?.barcodeScanner?.cancel().catch(() => {}); return true; },

  lastText() { return !this.info?.paired ? t("sync_off") : this.info.last ? `${t("sync_last")} ${bkWhen(this.info.last)}` : t("sync_wait"); },
  paint() { Mobile.paint(); if (st.view === "settings" && st.setTab === "sync") renderMain(false); },
  paintState() {
    $("#mbSync")?.classList.toggle("spin", this.busy);
    const el = $("#syState");
    if (el) el.textContent = this.text;
  },

  cardHTML() {
    const i = this.info || {};
    const steps = (list) => `<ol class="sy-steps">${list.map((x) => `<li>${x}</li>`).join("")}</ol>`;
    const foot = `<p class="muted sy-safe">🔒 ${t("sync_safe")}</p>`;
    if (MOBILE) return `<div class="card set-wide"><h3>${ic("link")}${t("sync_title")}</h3>${i.paired
      ? `<div class="sy-peer"><span>💻</span><div><b>${esc(i.peer || t("sync_pc"))}</b><span class="muted">${this.lastText()}</span></div></div>
        <button class="btn primary big" data-act="syNow" ${this.busy ? "disabled" : ""}>${ic("zap")}${t("sync_now")}</button><p class="muted" id="syState" style="text-align:center;min-height:20px">${this.text}</p>
        <p class="muted">${t("sync_auto_hint")}</p><button class="btn sm ghost danger" data-act="syForget">${t("sync_forget")}</button>`
      : `<p class="muted">${t("sync_sub_phone")}</p>${steps([t("sync_p1"), t("sync_p2"), t("sync_p3")])}
        <button class="btn primary big line-ic" data-act="syScan">${ic("camera")}${t("sync_scan")}</button><p class="muted" id="syState" style="text-align:center;min-height:20px">${this.text}</p>
        <details><summary class="muted">${t("sync_paste")}</summary><div class="row" style="margin-top:10px"><input class="input" id="syCode" dir="ltr" placeholder="muthakir:1:…"><button class="btn" data-act="syPaste" style="flex:none">${t("sync_link")}</button></div></details>`}${foot}</div>`;
    return `<div class="card set-wide"><h3>${ic("link")}${t("sync_title")}</h3>${i.paired
      ? `<div class="sy-pc"><div class="qr-box">${i.qr || ""}</div><div>
          ${i.peer ? `<div class="sy-peer"><span>📱</span><div><b>${esc(i.peer)}</b><span class="muted">${this.lastText()}</span></div></div>` : steps([t("sync_c1"), t("sync_c2"), t("sync_c3")])}
          <p class="muted">${t("sync_keep_open")}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="syCopy">${t("sync_copy")}</button><button class="btn sm ghost" data-act="syRenew">${t("sync_renew")}</button><button class="btn sm ghost danger" data-act="syForget">${t("sync_stop")}</button></div></div></div>`
      : `<p class="muted">${t("sync_sub_pc")}</p><button class="btn primary" data-act="syOn">${ic("link")}${t("sync_on")}</button>`}
      <p class="muted" style="margin-top:14px">📲 ${t("sync_get_app")} <a href="#" data-act="syApk">github.com/ZombieBi77/Muthakir</a></p>${foot}</div>`;
  },
};

Object.assign(Actions, {
  syOn: async () => { try { Sync.info = await api("sync_enable"); Sync.paint(); } catch (e) { toast(String(e), true); } },
  syRenew: async () => { if (await confirmBox(t("sync_renew_q"), "", t("sync_renew"))) Actions.syOn(); },
  syForget: async () => { if (!(await confirmBox(t("sync_forget_q"), "", t("sync_forget")))) return; await api("sync_forget"); await Sync.load(); Sync.paint(); },
  syCopy: async () => { await navigator.clipboard.writeText(Sync.info.code); toast(t("sync_copied")); },
  syApk: () => api("open_url", { url: "https://github.com/ZombieBi77/Muthakir/releases/latest" }),
  syNow: () => Sync.now(true),
  syScan: () => Sync.scan(),
  syPaste: () => Sync.pair($("#syCode").value.trim()),
});
