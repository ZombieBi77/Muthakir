"use strict";
/* First-run guided tour: a spotlight moves over each part of the app with a short tip. */

const Tour = {
  steps: [
    { sel: null, k: "intro", icon: "👋" },
    { sel: '.nav-item[data-v="subjects"]', k: "subjects", icon: "📚" },
    { sel: "#searchBox", k: "search", icon: "🔎" },
    { sel: '.nav-item[data-v="timetable"]', k: "timetable", icon: "🗓️" },
    { sel: '.nav-item[data-v="schedule"]', k: "schedule", icon: "⏱️" },
    { sel: '.nav-item[data-v="semesters"]', k: "semesters", icon: "🎓" },
    { sel: MOBILE ? "#mbMe" : ".sf-btns", k: "settings", icon: "⚙️" },
    { sel: null, k: "done", icon: "🚀" },
  ],
  i: 0,
  start() {
    if ($("#tour")) return;
    while ($("#modalRoot").children.length) closeModal();
    if (st.lectureId) closeDrawer();
    this.i = 0;
    const el = document.createElement("div");
    el.id = "tour";
    el.innerHTML = `<div class="tour-hole" id="tourHole"></div><div class="tour-tip" id="tourTip"></div>`;
    document.body.appendChild(el);
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tour]");
      if (b) this[b.dataset.tour]();
    });
    this.onKey = (e) => {
      if (e.key === "Escape") this.end();
      else if (e.key === "ArrowLeft") document.dir === "rtl" ? this.next() : this.prev();
      else if (e.key === "ArrowRight") document.dir === "rtl" ? this.prev() : this.next();
      else if (e.key === "Enter") this.next();
    };
    this.onResize = () => this.place();
    document.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.onResize);
    requestAnimationFrame(() => el.classList.add("on"));
    this.show();
  },
  show() {
    const s = this.steps[this.i], n = this.steps.length, last = this.i === n - 1;
    const tip = $("#tourTip");
    tip.classList.remove("in"); void tip.offsetWidth;
    tip.innerHTML = `<div class="tt-ic">${s.icon}</div>
      <h3>${t("tour_" + s.k + "_t", { name: esc(D.settings.userName || "") })}</h3><p>${t("tour_" + s.k)}</p>
      <div class="tour-dots">${this.steps.map((_, j) => `<i class="${j === this.i ? "on" : j < this.i ? "past" : ""}"></i>`).join("")}</div>
      <div class="tour-nav">${last ? "" : `<button class="btn ghost sm" data-tour="end">${t("tour_skip")}</button>`}<span style="flex:1"></span>
        ${this.i && !last ? `<button class="btn sm" data-tour="prev">${t("prev")}</button>` : ""}
        <button class="btn primary sm" data-tour="next">${last ? ic("sparkle") + t("tour_finish") : this.i === 0 ? t("tour_go") : t("next")}</button></div>`;
    tip.classList.add("in");
    this.place();
    if (last) { setTimeout(confetti, 200); Sound.done(); }
  },
  place() {
    const s = this.steps[this.i], hole = $("#tourHole"), tip = $("#tourTip");
    if (!hole) return;
    const target = s.sel && $(s.sel);
    const W = innerWidth, H = innerHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
    if (!target) { // centred card, no spotlight
      hole.style.cssText = `top:${H / 2}px;left:${W / 2}px;width:0;height:0;opacity:0`;
      tip.style.left = `${(W - tw) / 2}px`; tip.style.top = `${(H - th) / 2}px`;
      tip.dataset.side = "";
      return;
    }
    const r = target.getBoundingClientRect(), pad = 6;
    hole.style.cssText = `top:${r.top - pad}px;left:${r.left - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px;opacity:1`;
    let left, top, side;
    if (r.top < 70 && r.width > 200) { // top bar (search): below it
      left = r.left + r.width / 2 - tw / 2; top = r.bottom + 18; side = "top";
    } else if (W - r.right > tw + 30) { left = r.right + 20; top = r.top + r.height / 2 - th / 2; side = "left"; }
    else { left = r.left - tw - 20; top = r.top + r.height / 2 - th / 2; side = "right"; }
    tip.style.left = `${Math.max(12, Math.min(W - tw - 12, left))}px`;
    tip.style.top = `${Math.max(12, Math.min(H - th - 12, top))}px`;
    tip.dataset.side = side;
  },
  next() { if (this.i >= this.steps.length - 1) return this.end(true); this.i++; this.show(); },
  prev() { if (this.i > 0) { this.i--; this.show(); } },
  async end(finished) {
    const el = $("#tour");
    if (!el) return;
    document.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.onResize);
    el.classList.remove("on");
    setTimeout(() => el.remove(), 350);
    if (!D.settings.tourDone) await saveSettings({ tourDone: true });
    if (finished && !D.subjects.length) setTimeout(() => (isSchool() && D.settings.stage ? suggestForm() : subjectForm()), 400); // first real step: add a subject
  },
};

Object.assign(Actions, { startTour: () => Tour.start() });
