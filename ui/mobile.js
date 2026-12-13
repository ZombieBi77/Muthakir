"use strict";
/* Phone version of the same app: bottom navigation, a small "me" menu for what the sidebar
   foot holds on a computer, the Back button, two-finger zoom, and files shared from other apps. */

const Mobile = {
  boot() {
    if (!MOBILE) return;
    document.body.classList.add("mobile");
    $("#mbMe").onclick = () => this.menu();
    $("#mbSync").onclick = () => (Sync.info?.paired ? Sync.now(true) : go2("sync"));
    window.__back = () => this.back();
    if (T) {
      const shared = async () => { for (const f of await api("take_shared").catch(() => [])) Inbox.push(f); };
      window.__shared = shared;
      shared();
      // a tapped reminder opens the lecture / subject / timer it is about
      const opened = async () => { const t = await api("take_open").catch(() => ""); if (t) goTarget(t); };
      window.__open = opened;
      opened();
      document.addEventListener("visibilitychange", () => { if (!document.hidden) { shared(); opened(); Sync.auto(); } });
    }
    this.pinch();
    this.swipe();
  },
  paint() {
    if (!MOBILE) return;
    $("#mbMe").innerHTML = avatarHTML(32) + (Updater.info?.version ? "<i></i>" : "");
    $("#mbSync").hidden = false;
    $("#mbSync").classList.toggle("off", !Sync.info?.paired);
    if (T) api("set_bars", { color: getComputedStyle(document.body).getPropertyValue("--bg2").trim(), light: getComputedStyle(document.documentElement).colorScheme === "light" }).catch(() => {});
  },
  /** Back: closes the topmost thing. False = nothing left, the app goes to the background. */
  back() {
    if (Sync.stopScan()) return true;
    if (document.fullscreenElement) { document.exitFullscreen(); return true; }
    if (Alarm.active) { Alarm.close(); return true; }
    if ($("#modalRoot").querySelector(".modal-back:not(.closing)")) { closeModal(); return true; }
    const fv = $(".fv.on");
    if (fv) { $("[data-fv-close]", fv).click(); return true; }
    if (Reader.isOpen()) {
      if (Reader.ed) Reader.commitText();
      else if (Reader.el.classList.contains("side-open") && Reader.sideOpen) { Reader.sideOpen = false; Reader.el.classList.remove("side-open"); }
      else if (Reader.tool !== "select") Reader.setTool("select");
      else Reader.close();
      return true;
    }
    if ($("#searchResults").classList.contains("show")) { $("#searchResults").classList.remove("show"); $("#searchInput").blur(); return true; }
    if (st.lectureId) { closeDrawer(); return true; }
    if (st.view === "subject") { go2("subjects"); return true; }
    if (st.view !== "dashboard") { go2("dashboard"); return true; }
    return false;
  },
  menu() {
    const row = (act, v, icon, label, extra = "") => `<button class="me-row" data-go="${v}" data-kind="${act}">${ic(icon)}<span>${label}</span>${extra}</button>`;
    const m = openModal(`<div class="me-head">${avatarHTML(54)}<div><b>${esc(D.settings.userName || t("hi"))}</b><span class="muted">${esc(profileLine() || t("tagline"))}</span></div></div>
      ${Updater.info?.version ? Updater.sideHTML() : ""}
      ${row("view", "sync", "link", t("sync_title"), `<small class="muted">${Sync.lastText()}</small>`)}
      ${row("view", "tools", "file", t("sf_tools"))}
      ${row("view", "settings", "settings", t("nav_settings"))}`, "me-menu");
    $$(".me-row", m).forEach((b) => (b.onclick = () => { closeModal(); go2(b.dataset.go); }));
    const u = $(".upd-side", m);
    if (u) u.onclick = (e) => { e.stopPropagation(); closeModal(); Updater.open(); };
  },
  /** Two fingers on a PDF: zoom and move, whatever tool is selected. */
  pinch() {
    let p = null;
    const mid = (e) => [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2];
    const dist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    document.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 2 || !Reader.doc || !e.target.closest("#rdScroll")) return;
      Reader.cancelDrag(); // the first finger may have begun a stroke
      const sc = $("#rdScroll"), box = $("#rdPages"), c = mid(e), r = box.getBoundingClientRect();
      p = { d: dist(e), c, k: 1, sc, box, ox: c[0] - r.left, oy: c[1] - r.top, sx: sc.scrollLeft, sy: sc.scrollTop };
      box.style.transformOrigin = `${p.ox}px ${p.oy}px`;
    }, { passive: true });
    document.addEventListener("touchmove", (e) => {
      if (!p || e.touches.length !== 2) return;
      e.preventDefault();
      const c = mid(e);
      p.k = Math.max(0.4 / Reader.scale, Math.min(4 / Reader.scale, dist(e) / p.d));
      p.dx = c[0] - p.c[0]; p.dy = c[1] - p.c[1];
      p.box.style.transform = `translate(${p.dx}px, ${p.dy}px) scale(${p.k})`;
    }, { passive: false });
    document.addEventListener("touchend", (e) => {
      if (!p || e.touches.length > 1) return;
      const q = p;
      p = null;
      q.box.style.transform = "";
      if (q.dx === undefined) return;
      if (Math.abs(q.k - 1) > 0.03) {
        Reader.zoom(Reader.scale * q.k);
        // keep the point between the fingers where it was
        q.sc.scrollLeft = q.sx + q.ox * (q.k - 1) - q.dx;
        q.sc.scrollTop = q.sy + q.oy * (q.k - 1) - q.dy;
      } else { q.sc.scrollLeft = q.sx - q.dx; q.sc.scrollTop = q.sy - q.dy; }
    });
  },
  /** A sideways swipe turns slides and photos. */
  swipe() {
    let s = null;
    document.addEventListener("touchstart", (e) => { s = e.touches.length === 1 && e.target.closest("#svStage, .viewer .vb") ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
    document.addEventListener("touchend", (e) => {
      if (!s) return;
      const dx = e.changedTouches[0].clientX - s[0], dy = e.changedTouches[0].clientY - s[1];
      s = null;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
      const next = document.dir === "rtl" ? dx > 0 : dx < 0; // Arabic reads right to left
      (e.target.closest("#svStage") ? $(next ? "#svNext" : "#svPrev") : $(next ? "#vNext" : "#vPrev"))?.click();
    });
  },
  /** Camera → straight into the lecture (the phone's answer to "photo of the board"). */
  camera(target) {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*"; inp.capture = "environment";
    inp.onchange = async () => {
      const f = inp.files[0];
      if (!f) return;
      await api("save_bytes", { target, name: `${t("board_photo")} ${stamp()}.jpg`, data: await b64(f) });
      after(t("image_pasted"));
    };
    inp.click();
  },
};

/** Opens a page by name ("sync" is a tab of the settings). */
function go2(v) {
  if (st.lectureId) closeDrawer();
  if (v === "sync") { st.view = "settings"; st.setTab = "sync"; } else st.view = v;
  renderAll(true);
  $(".hub-tabs .on")?.scrollIntoView({ inline: "center", block: "nearest" });
}

Object.assign(Actions, { camera: (el) => Mobile.camera(JSON.parse(el.dataset.target)) });
