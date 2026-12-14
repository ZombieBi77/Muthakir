"use strict";
/* Muthakir particle scene: raw WebGL, no libraries.
   ~20k glowing points that morph between shapes as the page scrolls:
   0 open book · 1 laptop + phone · 2 GPA ring · 3 shield · 4 galaxy · 5 the logo letter م */
const Scene = (() => {
  const canvas = document.getElementById("gl");
  const gl = canvas && (canvas.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" }));
  if (!gl) return null;

  const small = Math.min(innerWidth, innerHeight) < 700 || /android|iphone|ipad/i.test(navigator.userAgent);
  const weak = (navigator.hardwareConcurrency || 4) <= 4;
  const N = small ? (weak ? 7000 : 10000) : weak ? 14000 : 22000;

  // seeded random so shapes are the same every visit
  let seed = 7;
  const R = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const TAU = Math.PI * 2;

  function rotX(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; }
  function rotY(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }

  // ── shapes ──
  function book() {
    const r = R();
    const side = R() < 0.5 ? -1 : 1;
    const curve = (u) => Math.sin(u * Math.PI * 0.95) * 0.32;
    const PW = 1.45, PH = 1.0;
    let x, y, z;
    if (r < 0.2) { // page paper, sparse
      const u = R(), v = R() * 2 - 1;
      x = side * u * PW; y = v * PH; z = curve(u);
    } else if (r < 0.62) { // lines of text with word gaps
      const j = Math.floor(R() * 15);
      let u = 0.1 + R() * 0.78;
      const words = (u * 9 + j * 1.7) % 1;
      if (words < 0.16) u = 0.1 + R() * 0.3;
      if (j === 0) u = 0.1 + R() * 0.45; // title line
      x = side * u * PW;
      y = PH * 0.82 - j * (PH * 1.62 / 14) + (R() - 0.5) * 0.012;
      z = curve(u) + 0.01;
    } else if (r < 0.8) { // page outline
      const e = R(), u = R();
      if (e < 0.35) { x = side * u * PW; y = PH; z = curve(u); }
      else if (e < 0.7) { x = side * u * PW; y = -PH; z = curve(u); }
      else { x = side * PW; y = (u * 2 - 1) * PH; z = curve(1); }
    } else if (r < 0.9) { // stacked pages under the outer edge
      const k = R(), u = R();
      x = side * (PW - k * 0.05); y = (u * 2 - 1) * PH; z = curve(1) - k * 0.16;
      if (R() < 0.5) { x = side * u * PW; y = -PH - k * 0.02; z = curve(u) - k * 0.16 * u; }
    } else if (r < 0.94) { // spine
      x = (R() - 0.5) * 0.03; y = (R() * 2 - 1) * PH; z = -0.02;
    } else { // sparkles rising from the pages
      const t = Math.pow(R(), 1.6);
      x = side * R() * PW * 0.9; y = -0.2 + t * 2.0; z = 0.3 + t * (0.6 + R());
    }
    return rotX([x, y, z], -0.5);
  }
  function devices() {
    const r = R();
    let p;
    if (r < 0.42) { // laptop screen
      const edge = R() < 0.35;
      let u = R(), v = R();
      if (edge) { if (R() < 0.5) u = R() < 0.5 ? 0 : 1; else v = R() < 0.5 ? 0 : 1; }
      p = rotX([-1.55 + u * 2.0, v * 1.25, 0], -0.18);
    } else if (r < 0.66) { // laptop base / keyboard
      const u = R(), w = R();
      const key = R() < 0.5;
      p = [-1.6 + u * 2.1, -0.02, (key ? Math.round(w * 6) / 6 * 0.8 : w * 0.9)];
      p = rotX(p, 0);
    } else if (r < 0.9) { // phone
      const edge = R() < 0.35;
      let u = R(), v = R();
      if (edge) { if (R() < 0.5) u = R() < 0.5 ? 0 : 1; else v = R() < 0.5 ? 0 : 1; }
      p = rotY([0.85 + u * 0.62, -0.15 + v * 1.25, 0.55], -0.35);
    } else { // sync arc between them
      const t = R();
      p = [-0.3 + t * 1.45, 1.45 + Math.sin(t * Math.PI) * 0.55, 0.25 + (R() - 0.5) * 0.06];
    }
    return rotX(rotY([p[0], p[1] - 0.45, p[2] - 0.3], 0.35), 0.28);
  }
  function ring() {
    const r = R();
    if (r < 0.55) { // main ring
      const a = R() * TAU, rr = 1.25 + (R() - 0.5) * 0.12, t = (R() - 0.5) * 0.12;
      return rotX([Math.cos(a) * rr, Math.sin(a) * rr, t], 0.35);
    }
    if (r < 0.85) { // progress arc (≈ 84%), outer and brighter
      const a = Math.PI / 2 - R() * TAU * 0.84, rr = 1.5 + (R() - 0.5) * 0.06;
      return rotX([Math.cos(a) * rr, Math.sin(a) * rr, (R() - 0.5) * 0.05], 0.35);
    }
    const a = R() * TAU, rr = Math.sqrt(R()) * 0.85; // soft inner dust
    return rotX([Math.cos(a) * rr, Math.sin(a) * rr, (R() - 0.5) * 0.4], 0.35);
  }
  function shield() {
    const inside = (x, y) => y > 0.15 ? Math.abs(x) < 1 - Math.max(0, y - 0.95) * 0.6 && y < 1.15 : Math.abs(x) < Math.pow((y + 1.35) / 1.5, 0.75);
    const r = R();
    if (r < 0.2) { // check mark
      const t = R();
      return t < 0.35 ? [-0.45 + t / 0.35 * 0.32, 0.05 - t / 0.35 * 0.32, 0.12] : [-0.13 + (t - 0.35) / 0.65 * 0.62, -0.27 + (t - 0.35) / 0.65 * 0.66, 0.12];
    }
    for (let i = 0; i < 40; i++) {
      const x = (R() - 0.5) * 2, y = -1.35 + R() * 2.5;
      if (inside(x, y)) {
        const bulge = 0.25 * (1 - x * x);
        const rim = !inside(x * 1.08, y) || !inside(x, y - 0.06);
        if (r < 0.55 && !rim) continue;
        return [x, y - 0.05, rim ? bulge : bulge * R()];
      }
    }
    return [0, 0, 0];
  }
  function galaxy() {
    const arm = Math.floor(R() * 3), rr = Math.pow(R(), 0.6) * 2.6;
    const a = arm * TAU / 3 + rr * 1.9 + (R() - 0.5) * 0.5 / (rr + 0.3);
    const y = (R() - 0.5) * 0.18 * (2.7 - rr);
    return rotX([Math.cos(a) * rr, y, Math.sin(a) * rr], 0.55);
  }
  // the logo: Arabic letter م (IBM Plex Sans Arabic Bold) with its star, sampled from a canvas
  const MEEM = "M40 -66Q40 184 260 184H479Q475 243 442.5 276.0Q410 309 361 309Q311 309 285.5 284.5Q260 260 251 222L142 257Q151 315 173.5 354.0Q196 393 226.5 416.0Q257 439 291.5 449.0Q326 459 359 459Q461 459 520.5 381.5Q580 304 580 161V34H260Q230 34 210.5 29.5Q191 25 180.0 14.0Q169 3 164.5 -16.5Q160 -36 160 -66V-304H40Z";
  const STAR = "M0 -46C6 -12 12 -6 46 0C12 6 6 12 0 46C-6 12 -12 6 -46 0C-12 -6 -6 -12 0 -46Z";
  function raster(draw) {
    const c = document.createElement("canvas"); c.width = c.height = 256;
    const x = c.getContext("2d"); draw(x);
    const d = x.getImageData(0, 0, 256, 256).data, fill = [], edge = [];
    const on = (i, j) => i >= 0 && j >= 0 && i < 256 && j < 256 && d[(j * 256 + i) * 4 + 3] > 127;
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      if (!on(i, j)) continue;
      (on(i - 2, j) && on(i + 2, j) && on(i, j - 2) && on(i, j + 2) ? fill : edge).push(i, j);
    }
    return { fill, edge };
  }
  const meemPx = raster((x) => { x.setTransform(0.21, 0, 0, -0.21, 63, 148); x.fill(new Path2D(MEEM)); });
  const starPx = raster((x) => { x.setTransform(0.4, 0, 0, 0.4, 75, 75); x.fill(new Path2D(STAR)); });
  const fromPx = (arr, z) => {
    const k = Math.floor(R() * (arr.length / 2)) * 2;
    return [((arr[k] + R()) / 256 - 0.5) * 3.4, -((arr[k + 1] + R()) / 256 - 0.5) * 3.4, z];
  };
  let gold = 0;
  function meem() {
    const r = R(); gold = 0;
    if (r < 0.48) return fromPx(meemPx.edge, (R() - 0.5) * 0.06);
    if (r < 0.86) return fromPx(meemPx.fill, (R() - 0.5) * 0.16);
    if (r < 0.93) { gold = 1; return fromPx(R() < 0.5 ? starPx.edge : starPx.fill, 0.05); }
    const a = R() * TAU, rr = 1.2 + Math.pow(R(), 2) * 1.6; // faint dust around
    return [Math.cos(a) * rr, Math.sin(a) * rr * 0.8, (R() - 0.5) * 0.8];
  }
  const SHAPES = [book, devices, ring, shield, galaxy, meem];

  const pos = SHAPES.map(() => new Float32Array(N * 3));
  const rnd = new Float32Array(N * 4), golds = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    SHAPES.forEach((f, s) => { const p = f(); pos[s].set(p, i * 3); });
    golds[i] = gold;
    rnd.set([R(), R(), R(), R()], i * 4);
  }

  // ── shaders ──
  const VS = `
  precision highp float;
  attribute vec3 p0, p1, p2, p3, p4, p5;
  attribute vec4 rnd;
  attribute float gold;
  uniform float uShape, uTime, uAspect, uPx, uScale, uBurst, uAlpha;
  uniform vec2 uMouse, uRot, uOffset;
  varying vec3 vCol; varying float vA;
  vec3 pick(float i) {
    if (i < .5) return p0; if (i < 1.5) return p1; if (i < 2.5) return p2; if (i < 3.5) return p3; if (i < 4.5) return p4; return p5;
  }
  mat3 ry(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
  mat3 rx(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
  void main() {
    float f = floor(uShape), t = uShape - f;
    float lt = smoothstep(0., 1., clamp((t - rnd.x * .45) / .55, 0., 1.));
    vec3 a = pick(f), b = pick(min(f + 1., 5.));
    vec3 p = mix(a, b, lt);
    // fly apart a little while morphing
    vec3 dir = normalize(rnd.yzw - .5 + 1e-4);
    p += dir * sin(lt * 3.14159) * (.55 + rnd.y * .6);
    // breathing
    float tt = uTime * (.35 + rnd.z * .4);
    p += .025 * vec3(sin(tt + p.y * 3.1 + rnd.x * 6.), cos(tt * 1.1 + p.x * 2.7), sin(tt * .9 + p.z * 3.3));
    p += dir * uBurst * (.4 + rnd.w);
    p = ry(uRot.y) * rx(uRot.x) * p;
    p *= uScale;
    p.xy += uOffset;
    float z = p.z - 5.2;
    float fl = 1.7;
    vec4 clip = vec4(p.x * fl / uAspect, p.y * fl, z * .1, -z);
    vec2 ndc = clip.xy / clip.w;
    vec2 d = ndc - uMouse; d.x *= uAspect;
    float push = exp(-dot(d, d) * 18.) * .09;
    ndc += normalize(d + 1e-4) * push * vec2(1. / uAspect, 1.);
    gl_Position = vec4(ndc * clip.w, clip.z, clip.w);
    float sz = (.6 + rnd.w * rnd.w * 2.2) * uPx * (5.2 / -z);
    gl_PointSize = sz;
    // mostly cool white like stars, with violet glints
    vec3 c1 = vec3(.78, .75, 1.), c2 = vec3(.94, .93, 1.), c3 = vec3(.56, .4, 1.);
    vCol = mix(mix(c1, c2, rnd.y), c3, smoothstep(.62, .95, rnd.z)) * 1.15;
    // gold: the logo star when the letter is formed, plus a few loose sparks
    float g = max(gold * smoothstep(4., 5., uShape), step(.988, rnd.x) * .8);
    vCol = mix(vCol, vec3(1., .82, .3), g);
    vCol += push * 6.;
    vA = (.35 + .65 * rnd.x) * (1. - .45 * sin(lt * 3.14159)) * uAlpha;
  }`;
  const FS = `
  precision mediump float;
  varying vec3 vCol; varying float vA;
  void main() {
    float d = length(gl_PointCoord - .5);
    float a = smoothstep(.5, .0, d); a *= a;
    gl_FragColor = vec4(vCol * a * vA, a * vA);
  }`;
  function sh(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog); gl.useProgram(prog);
  const MAIN = [];
  function attr(name, data, size) {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const l = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); MAIN.push([b, l, size]);
  }
  pos.forEach((p, i) => attr("p" + i, p, 3));
  attr("rnd", rnd, 4);
  attr("gold", golds, 1);
  const U = {};
  ["uAlpha", "uShape", "uTime", "uAspect", "uPx", "uScale", "uBurst", "uMouse", "uRot", "uOffset"].forEach((n) => (U[n] = gl.getUniformLocation(prog, n)));
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0, 0, 0, 0);

  // ── starfield: a separate layer of loose stars that drift, twinkle and follow scroll and mouse ──
  const SN = small ? 280 : 560;
  const sdata = new Float32Array(SN * 4);
  for (let i = 0; i < SN; i++) sdata.set([R() * 2 - 1, R() * 2 - 1, 0.15 + 0.85 * Math.pow(R(), 1.8), R()], i * 4);
  const SVS = `
  precision highp float;
  attribute vec4 s;
  uniform float uTime, uScroll, uPx;
  uniform vec2 uMouse;
  varying float vA; varying vec3 vC;
  void main() {
    float d = s.z;
    float y = fract(s.y * .5 + .5 + uScroll * .07 * d + uTime * .011 * (.25 + d)) * 2.2 - 1.1 - uMouse.y * .025 * d;
    float x = s.x * 1.05 + sin(uTime * .07 * (.5 + s.w) + s.w * 30.) * .025 * d - uMouse.x * .025 * d;
    gl_Position = vec4(x, y, 0., 1.);
    gl_PointSize = (1.2 + d * d * 3.4) * uPx;
    float tw = .5 + .5 * sin(uTime * (.5 + s.w * 1.6) + s.w * 40.);
    vA = (.22 + .78 * d) * (.3 + .7 * tw * tw);
    vC = mix(vec3(.88, .88, 1.), vec3(.66, .54, 1.), step(.78, fract(s.w * 7.)));
    vC = mix(vC, vec3(1., .86, .45), step(.965, fract(s.w * 13.)));
  }`;
  const SFS = `
  precision mediump float;
  varying float vA; varying vec3 vC;
  void main() {
    float a = smoothstep(.5, .0, length(gl_PointCoord - .5)); a *= a;
    gl_FragColor = vec4(vC * a * vA, a * vA);
  }`;
  const sprog = gl.createProgram();
  gl.attachShader(sprog, sh(gl.VERTEX_SHADER, SVS)); gl.attachShader(sprog, sh(gl.FRAGMENT_SHADER, SFS));
  gl.linkProgram(sprog);
  const sbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, sbuf); gl.bufferData(gl.ARRAY_BUFFER, sdata, gl.STATIC_DRAW);
  const sl = gl.getAttribLocation(sprog, "s");
  const SU = {};
  ["uTime", "uScroll", "uPx", "uMouse"].forEach((n) => (SU[n] = gl.getUniformLocation(sprog, n)));
  function drawStars(mx, my) {
    gl.useProgram(sprog);
    gl.bindBuffer(gl.ARRAY_BUFFER, sbuf); gl.enableVertexAttribArray(sl); gl.vertexAttribPointer(sl, 4, gl.FLOAT, false, 0, 0);
    gl.uniform1f(SU.uTime, time);
    gl.uniform1f(SU.uScroll, scrollY / Math.max(1, H));
    gl.uniform1f(SU.uPx, dpr);
    gl.uniform2f(SU.uMouse, mx, my);
    gl.drawArrays(gl.POINTS, 0, SN);
    gl.useProgram(prog);
    for (const [b, l, size] of MAIN) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); }
  }

  // ── state, eased every frame ──
  const st = { alpha: 1, tAlpha: 1, shape: 0, tShape: 0, ox: 0, tox: 0, oy: 0, toy: 0, scale: 1, tScale: 1, mx: 0, my: 0, tmx: 9, tmy: 9, burst: 1.6, rx: 0, ry: 0 };
  let W = 0, H = 0, dpr = 1, lowQ = false;
  function resize() {
    dpr = lowQ ? 1 : Math.min(devicePixelRatio || 1, small ? 1.5 : 1.75);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  resize(); addEventListener("resize", resize);
  addEventListener("pointermove", (e) => { st.tmx = (e.clientX / W) * 2 - 1; st.tmy = -((e.clientY / H) * 2 - 1); }, { passive: true });
  document.addEventListener("pointerleave", () => { st.tmx = 9; st.tmy = 9; });

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let running = true, last = performance.now(), time = 0;
  // adaptive quality: watch real frame times and draw fewer points on a struggling device
  let drawN = N, frames = 0, slow = 0, settled = false;
  function adapt(dt) {
    if (settled || document.documentElement.classList.contains("loading")) return;
    frames++;
    if (dt > 0.024) slow++;
    if (frames < 90) return;
    if (slow / frames > 0.25 && drawN > N * 0.3) {
      drawN = Math.floor(drawN * 0.6);
      if (!lowQ && devicePixelRatio > 1) { lowQ = true; resize(); }
      frames = slow = 0;
    } else settled = true;
  }
  const ease = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
  function frame(now) {
    const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;
    if (raw < 0.25) adapt(raw);
    if (!still) time += dt;
    st.shape = ease(st.shape, st.tShape, 2.6, dt);
    st.ox = ease(st.ox, st.tox, 3, dt); st.oy = ease(st.oy, st.toy, 3, dt);
    st.scale = ease(st.scale, st.tScale, 3, dt);
    st.alpha = ease(st.alpha, st.tAlpha, 3, dt);
    st.mx = ease(st.mx, st.tmx, 6, dt); st.my = ease(st.my, st.tmy, 6, dt);
    st.burst = ease(st.burst, 0, 2.4, dt);
    const mxs = Math.abs(st.tmx) > 2 ? 0 : st.tmx, mys = Math.abs(st.tmy) > 2 ? 0 : st.tmy;
    st.ry = ease(st.ry, mxs * 0.35 + Math.sin(time * 0.15) * 0.25, 2, dt);
    st.rx = ease(st.rx, -mys * 0.2, 2, dt);
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawStars(mxs, mys);
    gl.uniform1f(U.uShape, st.shape);
    gl.uniform1f(U.uTime, time);
    gl.uniform1f(U.uAspect, W / H);
    gl.uniform1f(U.uPx, (small ? 2.4 : 2.1) * dpr * Math.min(1.25, Math.max(0.75, H / 850)));
    gl.uniform1f(U.uScale, st.scale);
    gl.uniform1f(U.uAlpha, st.alpha * Math.min(1, 10000 / drawN));
    gl.uniform1f(U.uBurst, st.burst);
    gl.uniform2f(U.uMouse, st.mx, st.my);
    gl.uniform2f(U.uRot, st.rx, st.ry);
    gl.uniform2f(U.uOffset, st.ox, st.oy);
    gl.drawArrays(gl.POINTS, 0, drawN);
    if (running) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  document.addEventListener("visibilitychange", () => {
    running = !document.hidden;
    if (running) { last = performance.now(); requestAnimationFrame(frame); }
  });

  return {
    set(shape, ox, oy, scale, alpha = 1) { st.tShape = shape; st.tox = ox; st.toy = oy; st.tScale = scale; st.tAlpha = alpha; },
    burst(v = 1.2) { st.burst = v; },
    get count() { return drawN; },
  };
})();
