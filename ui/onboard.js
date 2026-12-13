"use strict";
// ───────────────────────── onboarding wizard ─────────────────────────
const Onboard = {
  step: 0,
  open() {
    this.step = 0;
    const s = D.settings;
    this.v = { lang: s.lang, theme: s.theme, name: s.userName, uni: s.university, college: s.college || "", department: s.department || "", stage: s.stage || 0, level: s.level || "university", section: s.section || "", branch: s.branch || "", university: s.university || "",
      avatar: s.avatar || "", avatarColor: s.avatarColor || COLORS[0], mins: s.dailyMinutes || 240, rest: [...s.restDays] };
    const el = document.createElement("div");
    el.className = "onboard";
    el.id = "onboard";
    el.innerHTML = `
      <div class="bg-orb" style="width:420px;height:420px;background:var(--accent);top:-120px;inset-inline-start:-80px"></div>
      <div class="bg-orb" style="width:360px;height:360px;background:var(--accent2);bottom:-120px;inset-inline-end:-60px;animation-delay:-5s"></div>
      <div class="ob-drag pc-only" data-tauri-drag-region><div class="win-btns"><button id="obMin">${ic("min")}</button><button class="close" id="obClose">${ic("x")}</button></div></div>
      <div class="ob-card"><div class="ob-steps" id="obSteps"></div><div class="ob-stage" id="obStage"></div><div class="ob-nav" id="obNav"></div></div>`;
    document.body.appendChild(el);
    if (T) { $("#obMin").onclick = () => T.window.getCurrentWindow().minimize(); $("#obClose").onclick = () => T.window.getCurrentWindow().close(); }
    this.render("next");
  },
  render(dir) {
    const v = this.v, N = 5;
    $("#obSteps").innerHTML = Array.from({ length: N }, (_, i) => `<i class="${i === this.step ? "on" : i < this.step ? "past" : ""}"></i>`).join("");
    const pages = [
      () => `<img src="logo.png" class="ob-logo" alt=""><div class="stagger"><h1 class="grad-text">${t("ob_welcome")}</h1><p class="sub">${t("ob_welcome_sub")}</p>
        <div class="muted" style="margin-bottom:10px;font-weight:600">${t("ob_choose_lang")}</div>
        <div class="lang-cards" style="max-width:380px;margin:0 auto"><div class="lang-card ${v.lang === "ar" ? "on" : ""}" data-l="ar"><b>العربية</b><span class="muted">Arabic</span></div><div class="lang-card ${v.lang === "en" ? "on" : ""}" data-l="en"><b>English</b><span class="muted">الإنجليزية</span></div></div>
        ${MOBILE ? `<button class="btn" id="obSync" style="margin-top:22px">${ic("sync")}${t("ob_have_pc")}</button>` : ""}</div>`,
      () => `<div class="stagger"><h1>${t("ob_theme")}</h1><p class="sub">${t("ob_theme_sub")}</p><div class="themes">${THEMES.slice(0, 12).map(([id, n]) => themeCard(id, n, v.theme === id)).join("")}</div></div>`,
      () => `<div class="stagger acc">
        <h1>${t("acc_title")}</h1><p class="sub">${t("acc_sub")}</p>
        <div class="acc-grid">
          <div class="acc-av"><div id="obAvatar">${avatarHTML(96, { userName: v.name, avatar: v.avatar, avatarColor: v.avatarColor })}</div>
            <div class="av-opts"><button class="av-opt ${v.avatar ? "" : "on"}" data-av="">${esc(v.name.charAt(0) || "A")}</button>${AVATARS.map((a) => `<button class="av-opt ${v.avatar === a ? "on" : ""}" data-av="${a}">${a}</button>`).join("")}</div>
            <div style="margin-bottom:10px">${PHOTO_BTN()}</div>
            <div class="swatches av-cols">${COLORS.slice(0, 8).map((c) => `<div class="swatch ${c === v.avatarColor ? "on" : ""}" data-c="${c}" style="background:${c}"></div>`).join("")}</div></div>
          <div class="acc-form">
            <div class="field"><label>${t("your_name")} <b style="color:var(--danger)">*</b></label><input class="input" id="obName" value="${esc(v.name)}" placeholder="${t("acc_name_ph")}" maxlength="40"></div>
            <div id="obProfile"></div>
          </div></div>
        <p class="acc-local">🔒 ${t("acc_local")}</p></div>`,
      () => `<div class="stagger"><div style="font-size:54px">⏰</div><h1>${t("ob_study")}</h1><p class="sub">${t("ob_study_sub")}</p>
        <div class="big-hours grad-text" id="obHrs">${(v.mins / 60).toFixed(1).replace(".0", "")}</div><div class="muted">${t("hours_per_day")}</div>
        <div style="max-width:420px;margin:18px auto"><input type="range" min="30" max="720" step="30" value="${v.mins}" id="obRange"></div>
        <div class="muted" style="margin-bottom:8px;font-weight:600">${t("rest_days")}</div><div class="chips" style="justify-content:center">${L.wd.map((w, i) => `<div class="chip ${v.rest.includes(i) ? "on" : ""}" data-r="${i}">${w}</div>`).join("")}</div></div>`,
      () => `<div class="check-big"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><div class="stagger"><h1>${t("ob_ready")}${v.name ? "، " + esc(v.name) : ""}</h1><p class="sub">${t("ob_ready_sub")}</p></div>`,
    ];
    $("#obStage").innerHTML = `<div class="ob-page ${anim() ? (dir === "prev" ? "in-prev" : "in-next") : ""}">${pages[this.step]()}</div>`;
    $$("#obStage .stagger").forEach((g) => [...g.children].forEach((c, i) => c.style.setProperty("--i", i)));
    const last = this.step === N - 1;
    $("#obNav").innerHTML = `<button class="btn ghost" id="obPrev" style="visibility:${this.step ? "visible" : "hidden"}">${t("prev")}</button>
      <button class="btn primary" id="obNext">${last ? ic("sparkle") + t("ob_start") : t("next")}</button>`;
    if ($("#obSync")) $("#obSync").onclick = async () => { await saveSettings({ onboarded: true, tourDone: true }); $("#onboard").remove(); go2("sync"); };
    $("#obPrev").onclick = () => { this.collect(); this.step--; this.render("prev"); };
    $("#obNext").onclick = () => {
      this.collect();
      if ($("#obName") && !v.name) { // the account needs at least a name
        const f = $("#obName"); f.classList.remove("shake"); void f.offsetWidth; f.classList.add("shake"); f.focus();
        return toast(t("acc_need_name"), true);
      }
      if (last) this.finish(); else { this.step++; this.render("next"); }
    };
    // account page: avatar, colour, stage
    const paintAv = () => { if ($("#obAvatar")) $("#obAvatar").innerHTML = avatarHTML(96, { userName: $("#obName")?.value || v.name, avatar: v.avatar, avatarColor: v.avatarColor }); };
    $$("#obStage .av-opt").forEach((b) => (b.onclick = () => { $$("#obStage .av-opt").forEach((x) => x.classList.toggle("on", x === b)); v.avatar = b.dataset.av; paintAv(); }));
    if ($("#obStage .av-photo")) $("#obStage .av-photo").onclick = async () => { const p = await pickPhoto(); if (p) { v.avatar = p; $$("#obStage .av-opt").forEach((x) => x.classList.remove("on")); paintAv(); } };
    $$("#obStage .av-cols .swatch").forEach((b) => (b.onclick = () => { $$("#obStage .av-cols .swatch").forEach((x) => x.classList.toggle("on", x === b)); v.avatarColor = b.dataset.c; paintAv(); }));
    if ($("#obProfile")) bindProfile($("#obProfile"), v, (val, what) => {
      if (what !== "level") return;
      D.settings.level = val.level; applyPrefs(); renderAll(false); // the wizard and the app behind it switch wording together
      $(".acc .sub").textContent = t("acc_sub");
    });
    $("#obName")?.addEventListener("input", (e) => { paintAv(); const first = $('#obStage .av-opt[data-av=""]'); if (first) first.textContent = e.target.value.trim().charAt(0) || "A"; });

    $$("#obStage .lang-card").forEach((c) => (c.onclick = async () => {
      v.lang = c.dataset.l; D.settings.lang = v.lang; applyPrefs(); renderAll(false); this.render("next");
    }));
    $$("#obStage .theme-card").forEach((c) => (c.onclick = () => {
      v.theme = c.dataset.id; D.settings.theme = v.theme;
      const go = () => { applyPrefs(); $$("#obStage .theme-card").forEach((x) => x.classList.toggle("on", x === c)); };
      vt(go);
    }));
    const r = $("#obRange");
    if (r) r.oninput = () => { v.mins = +r.value; $("#obHrs").textContent = (v.mins / 60).toFixed(1).replace(".0", ""); };
    $$("#obStage .chip[data-r]").forEach((c) => (c.onclick = () => {
      const i = +c.dataset.r; v.rest = v.rest.includes(i) ? v.rest.filter((x) => x !== i) : [...v.rest, i]; c.classList.toggle("on");
    }));
    if (last) setTimeout(confetti, 350);
    setTimeout(() => $("#obName")?.focus(), 400);
  },
  collect() {
    if ($("#obName")) {
      this.v.name = $("#obName").value.trim();
    }
  },
  async finish() {
    const v = this.v;
    await saveSettings({ lang: v.lang, theme: v.theme, userName: v.name, level: v.level, university: v.university, college: v.college, department: v.department, stage: v.stage, section: v.section, branch: v.branch,
      avatar: v.avatar, avatarColor: v.avatarColor, dailyMinutes: v.mins, restDays: v.rest.sort(), onboarded: true });
    SCHED = await api("get_schedule");
    applyPrefs();
    const el = $("#onboard");
    el.style.transition = "opacity .6s ease, transform .6s ease";
    el.style.opacity = 0; el.style.transform = "scale(1.04)";
    setTimeout(() => el.remove(), 600);
    st.view = "dashboard";
    renderAll(true);
    if (!D.settings.tourDone) setTimeout(() => Tour.start(), 1000); // then a quick guided tour
  },
};

