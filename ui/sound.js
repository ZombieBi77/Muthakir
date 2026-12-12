"use strict";
/* Soft UI sounds, synthesised with WebAudio (no audio files). Quiet on purpose. */

const Sound = {
  ctx: null,
  on: () => D?.settings?.sounds !== false,
  ensure() {
    try {
      this.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === "suspended") this.ctx.resume();
      return this.ctx;
    } catch { return null; }
  },
  /** one short note: pitch glides f0 → f1, quick attack, soft exponential tail */
  note(f0, f1, dur, vol, at = 0, type = "sine") {
    const c = this.ensure();
    if (!c) return;
    const t0 = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    lp.type = "lowpass"; lp.frequency.value = 2400; // takes the edge off → "tock", not "beep"
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(lp).connect(g).connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  },
  click() { if (this.on()) this.note(720, 430, 0.07, 0.045); },
  toggle(up) { if (!this.on()) return; up ? (this.note(560, 540, 0.06, 0.035), this.note(840, 820, 0.08, 0.035, 0.055)) : (this.note(760, 740, 0.06, 0.03), this.note(520, 500, 0.08, 0.03, 0.055)); },
  done() { if (this.on()) { this.note(660, 650, 0.09, 0.03); this.note(990, 980, 0.14, 0.028, 0.07); } },
};

// one listener for the whole app: anything clickable gets the soft tick
document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !Sound.on()) return;
  const el = e.target.closest(".btn, .nav-item, .side-subj, .chip, .tab, .lang-card, .theme-card, .seg button, .att-b, .att-chip, .switch, .swatch, .emoji, .av-opt, .win-btns button, [data-act]");
  if (!el || e.target.closest("input, textarea, select")) return; // typing fields stay silent
  if (el.classList.contains("switch")) Sound.toggle(!el.classList.contains("on"));
  else Sound.click();
}, true);
