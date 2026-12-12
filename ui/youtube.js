"use strict";
/* YouTube links play inside the app in the same window as video files, so notes, the marks
   strip and "continue from where I stopped" all work. The official embedded player runs in an
   isolated frame; we only exchange messages with it (no outside script is loaded in the app). */

// small memory kept by the web view: video titles, and the channel behind an @name
const ytMem = {
  get(box, k) { try { return JSON.parse(localStorage.getItem("yt-" + box) || "{}")[k]; } catch { return undefined; } },
  set(box, k, v) { try { const m = JSON.parse(localStorage.getItem("yt-" + box) || "{}"); m[k] = v; localStorage.setItem("yt-" + box, JSON.stringify(m)); } catch { /* full or blocked */ } },
};
/** Playlist behind a link: a playlist link, or a channel's uploads ("UC…" → "UU…"). */
const ytList = (url) => {
  if (!/youtu/.test(url)) return "";
  const ch = /\/channel\/UC([\w-]{22})/.exec(url);
  return /[?&]list=([\w-]+)/.exec(url)?.[1] || (ch ? "UU" + ch[1] : ytMem.get("channel", url) || "");
};
/** A channel written by name (@name, /c/, /user/): its id must be asked for first. */
const ytNamed = (url) => /youtube\.com\/(?:@|c\/|user\/)[^/?#]+/.test(url);

/** A YouTube link seen as a video file. Its id is the link's id; inside a playlist every
    video has its own ("link:video"), so notes and positions never mix. */
function linkFile(k, vid) {
  const list = ytId(k.url) ? "" : ytList(k.url);
  const yt = list ? vid || "" : ytId(k.url);
  return { id: list && vid ? `${k.id}:${vid}` : k.id, linkId: k.id, kind: "video", name: (list && vid && ytMem.get("title", vid)) || k.title || k.url, size: 0, yt, list,
    path: list && vid ? `https://www.youtube.com/watch?v=${vid}&list=${list}` : k.url };
}

/** { f, lecture, subject } of a YouTube link (or a video inside one), or null. */
function linkOwner(id) {
  const [kid, vid] = String(id).split(":");
  const make = (k, lecture, subject) => { const f = linkFile(k, vid); return f.yt || f.list ? { f, lecture, subject } : null; };
  for (const l of D.lectures) { const k = (l.links || []).find((x) => x.id === kid); if (k) return make(k, l, subj(l.subjectId)); }
  for (const s of D.subjects) { const k = (s.links || []).find((x) => x.id === kid); if (k) return make(k, null, s); }
  return null;
}
/** Last position and number of notes of a link, for its card. */
function linkBadge(k) {
  const mine = (id) => id === k.id || id.startsWith(k.id + ":");
  const notes = (D.videoNotes || []).filter((n) => mine(n.fileId)).length;
  const last = Object.entries(D.progress || {}).filter(([id]) => mine(id)).sort((a, b) => b[1].updated - a[1].updated)[0];
  return (last ? Prog.html({ ...linkFile(k), id: last[0] }) : "") + (notes ? `<span class="muted">📝 ${notes}</span>` : "");
}

/** "1:30", "90", "1m30s" in the link's t= / start= → seconds. */
function ytStart(url) {
  const m = /[?&#](?:t|start)=([\dhms:]+)/.exec(url);
  if (!m) return 0;
  const p = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(m[1]);
  return p ? (+p[1] || 0) * 3600 + (+p[2] || 0) * 60 + (+p[3] || 0) : 0;
}

async function openLink(url, id) {
  const outside = () => api("open_url", { url }).catch((e) => toast(String(e), true));
  const k = [...D.lectures, ...D.subjects].flatMap((x) => x.links || []).find((x) => (id ? x.id === id : x.url === url));
  if (!k || !/youtu/.test(url)) return outside();
  if (!ytId(url) && !ytList(url) && ytNamed(url)) {
    toast(t("yt_opening"));
    try { ytMem.set("channel", url, "UU" + (await api("yt_channel", { url })).slice(2)); } catch (e) { console.warn(e); return outside(); }
  }
  // a playlist goes on with the video watched last
  const last = Object.entries(D.progress || {}).filter(([i, p]) => i.startsWith(k.id + ":") && !p.done).sort((a, b) => b[1].updated - a[1].updated)[0];
  const o = linkOwner(last ? last[0] : k.id);
  return o ? VideoView.open(o.f) : outside();
}

/** The videos of a playlist beside the player (names arrive as they scroll into view). */
const YTSide = {
  html: () => `<div class="yt-tabs"><button data-yt-tab="list" class="on">${ic("play")}${t("yt_videos")} <span id="ytCount"></span></button><button data-yt-tab="notes">${ic("note")}${t("vn_title")}</button></div><div class="yt-list" id="ytList"><div class="rd-loading" style="padding:40px 0"><div class="spinner"></div></div></div>`,
  wire(el) {
    const side = $("#vnPanel", el);
    side.classList.add("has-list", "show-list");
    side.addEventListener("click", (e) => {
      const tab = e.target.closest("[data-yt-tab]"), row = e.target.closest(".yt-row");
      if (tab) this.tab(el, tab.dataset.ytTab);
      else if (row) VideoView.v.playAt(+row.dataset.i);
    });
  },
  tab(el, k) {
    $("#vnPanel", el).classList.toggle("show-list", k === "list");
    $$("[data-yt-tab]", el).forEach((b) => b.classList.toggle("on", b.dataset.ytTab === k));
  },
  fill(el, ids, linkId) {
    $("#ytCount", el).textContent = ids.length;
    const box = $("#ytList", el);
    box.innerHTML = ids.map((v, i) => { const p = Prog.get(`${linkId}:${v}`), name = ytMem.get("title", v);
      return `<button class="yt-row" data-i="${i}" data-v="${esc(v)}"><span class="yt-th"><img loading="lazy" src="https://i.ytimg.com/vi/${esc(v)}/mqdefault.jpg" alt=""><i style="width:${Prog.pct(p)}%"></i></span><span class="yt-n" dir="auto">${name ? esc(name) : t("yt_video_n", { n: i + 1 })}</span></button>`; }).join("");
    const seen = new IntersectionObserver((es) => es.forEach(async (x) => {
      const v = x.target.dataset.v;
      if (!x.isIntersecting) return;
      seen.unobserve(x.target);
      if (ytMem.get("title", v)) return;
      const name = await api("yt_title", { id: v }).catch(() => "");
      if (name) { ytMem.set("title", v, name); $(".yt-n", x.target).textContent = name; }
    }), { root: box });
    $$(".yt-row", box).forEach((r) => seen.observe(r));
  },
  mark(el, vid) {
    $$(".yt-row", el).forEach((r) => r.classList.toggle("on", r.dataset.v === vid));
    const row = $(".yt-row.on", el), name = ytMem.get("title", vid);
    if (!row) return;
    if (name) $(".yt-n", row).textContent = name;
    row.scrollIntoView({ block: "nearest" });
  },
};

/** Speaks to the embedded player and looks like a <video> element to VideoView. */
class YTPlayer extends EventTarget {
  constructor(box, { yt: id, list }, start) {
    super();
    Object.assign(this, { duration: 0, paused: true, _t: start || 0, _at: 0, _rate: 1, _ready: false, _queue: [], video: id || "", playlist: [] });
    const f = (this.frame = document.createElement("iframe"));
    f.className = "yt-frame";
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    f.allowFullscreen = true;
    f.referrerPolicy = "strict-origin-when-cross-origin"; // the player refuses to start without it
    f.src = `https://www.youtube-nocookie.com/embed/${id || "videoseries"}?` + new URLSearchParams({ ...(list ? { list } : {}), enablejsapi: 1, autoplay: 1, playsinline: 1, rel: 0, start: Math.floor(start || 0), origin: location.origin, hl: D.settings.lang });
    box.prepend(f);
    this._msg = (e) => { if (e.source === f.contentWindow && /^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) this._on(e.data); };
    window.addEventListener("message", this._msg);
    // say hello until the player answers
    f.addEventListener("load", () => {
      clearInterval(this._hello);
      this._hello = setInterval(() => (this._heard ? clearInterval(this._hello) : this._post({ event: "listening", id: 1, channel: "widget" })), 250);
    });
    this._late = setTimeout(() => { if (!this._heard) this._fail("offline"); }, 15000);
    this._tick = setInterval(() => { if (!this.paused) this.dispatchEvent(new Event("timeupdate")); }, 500);
  }
  _post(m) { this.frame.contentWindow?.postMessage(JSON.stringify(m), "https://www.youtube-nocookie.com"); }
  _cmd(func, ...args) { if (this._ready) this._post({ event: "command", func, args, id: 1, channel: "widget" }); else this._queue.push([func, ...args]); }
  _fail(code) { if (!this._dead) { this.code = code; this.dispatchEvent(new Event("error")); } }
  _on(data) {
    let m;
    try { m = typeof data === "string" ? JSON.parse(data) : data; } catch { return; }
    this._heard = true;
    if (m.event === "onReady" || m.event === "initialDelivery") {
      if (!this._ready) { this._ready = true; this._queue.splice(0).forEach((c) => this._cmd(...c)); ["onStateChange", "onError"].forEach((x) => this._cmd("addEventListener", x)); }
    }
    if (m.event === "onError") return this._fail(+(m.info?.errorCode ?? m.info));
    const i = m.info;
    if (m.event === "onStateChange") this._state(i?.playerState ?? i);
    if (!i || typeof i !== "object") return;
    if (Array.isArray(i.playlist) && i.playlist.length && i.playlist.length !== this.playlist.length) { this.playlist = i.playlist; this.dispatchEvent(new Event("playlist")); }
    const vid = i.videoData?.video_id;
    if (vid) {
      if (i.videoData.title) ytMem.set("title", vid, i.videoData.title);
      if (vid !== this.video || !this._named) { const moved = !!this.video && vid !== this.video; this.video = vid; this._named = true; if (moved) { this.duration = 0; this._t = 0; } this.dispatchEvent(new Event("videochange")); }
    }
    if (typeof i.currentTime === "number") { this._t = i.currentTime; this._at = performance.now(); }
    if (typeof i.playbackRate === "number") this._rate = i.playbackRate;
    if (i.duration > 0 && !this.duration) { this.duration = i.duration; this.dispatchEvent(new Event("loadedmetadata")); }
    if (typeof i.playerState === "number") this._state(i.playerState);
  }
  _state(s) { // 0 ended, 1 playing, 2 paused, 3 buffering
    if (s === this._s) return;
    this._s = s;
    this.paused = s !== 1;
    this._at = performance.now();
    this.dispatchEvent(new Event(s === 1 ? "play" : "pause"));
    if (s === 0) this.dispatchEvent(new Event("ended"));
  }
  get currentTime() { // reports come a few times a second; fill in between them
    const t = this.paused || !this._at ? this._t : this._t + Math.min(2, (performance.now() - this._at) / 1000) * this._rate;
    return this.duration ? Math.min(t, this.duration) : t;
  }
  set currentTime(t) { this._t = t; this._at = performance.now(); this._cmd("seekTo", t, true); this.dispatchEvent(new Event("timeupdate")); }
  get playbackRate() { return this._rate; }
  set playbackRate(r) { this._rate = r; this._cmd("setPlaybackRate", r); }
  playAt(i) { this._cmd("playVideoAt", i); }
  play() { this._cmd("playVideo"); return Promise.resolve(); }
  pause() { this._cmd("pauseVideo"); }
  destroy() {
    this._dead = true;
    clearInterval(this._hello); clearInterval(this._tick); clearTimeout(this._late);
    window.removeEventListener("message", this._msg);
    this.frame.remove();
  }
}

/** Shown over the player when YouTube can't play the video here. */
function ytProblem(el, file, code) {
  const key = code === "offline" ? "yt_offline" : code === 100 || code === 2 ? "yt_gone" : "yt_blocked";
  $(".yt-frame", el)?.remove();
  $(".vv", el).insertAdjacentHTML("afterbegin", `<div class="yt-err"><div style="font-size:44px">${code === "offline" ? "📡" : "🚫"}</div><p>${t(key)}</p><button class="btn primary" data-act="ytExternal" data-url="${esc(file.path)}">${ic("external")}${t("yt_open")}</button></div>`);
}

Object.assign(Actions, {
  openUrl: (el) => openLink(el.dataset.url, el.dataset.id),
  ytExternal: (el) => { VideoView.v?.pause(); api("open_url", { url: el.dataset.url }).catch((e) => toast(String(e), true)); },
});
