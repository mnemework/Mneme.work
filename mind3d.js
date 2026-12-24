/**
 * Mneme 3D logo + ambient dust (mind3d.js) - v9
 * ---------------------------------------------------------------------------
 * 1. Hero logo: the Mneme orbital spiral (purple to cyan) drawn in 3D on a 2D
 *    canvas. High-DPI, razor-thin cores with a soft violet/cyan glow, nodes along
 *    the orbit, a ghost orbit and two faint tilted orbits for depth.
 *    Motion uses frame-rate independent exponential damping (1 - exp(-k*dt)) for
 *    cursor tilt, parallax and spin, so it is smooth at any refresh rate and
 *    eases back into a gentle idle drift when the cursor leaves.
 * 2. Dust: crisp luminous micro-particles (sharp core + faint halo) that leave
 *    the logo and drift across the landing page.
 * Both loops stop completely whenever the landing view is hidden (Markets,
 * Dashboard, Agent...), when the tab is hidden, or when the logo is off screen.
 * API: initMind3D(stageEl) -> stageEl.__mnemeLogo = { setAgentState({ agents, alert }) }
 *      window.MnemeMind.wake() / .sleep()
 */
(function (global) {
  "use strict";

  const TAU = Math.PI * 2;
  const PURPLE = [124, 58, 237];
  const INDIGO = [79, 70, 229];
  const BLUE = [59, 130, 246];
  const CYAN = [6, 182, 212];
  const reduced = !!(global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const DPR_CAP = 2.5;

  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function grad(t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    if (t < 0.35) return mix(PURPLE, INDIGO, t / 0.35);
    if (t < 0.65) return mix(INDIGO, BLUE, (t - 0.35) / 0.3);
    return mix(BLUE, CYAN, (t - 0.65) / 0.35);
  }
  function rgba(c, a) { return "rgba(" + (c[0] | 0) + "," + (c[1] | 0) + "," + (c[2] | 0) + "," + a + ")"; }
  function damp(k, dt) { return 1 - Math.exp(-k * dt); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // ------------------------------------------------------------ geometry (unit space)
  // Main orbit: one continuous spiral, outer loop into inner loop, like the brand mark.
  const SPIRAL_N = 420;
  const spiral = [];
  for (let i = 0; i <= SPIRAL_N; i++) {
    const u = i / SPIRAL_N;
    const th = (150 / 180) * Math.PI + u * 1.78 * TAU;
    const r = 1.0 - 0.34 * u;
    spiral.push([Math.cos(th) * r + u * 0.03, Math.sin(th) * r * 0.985 - u * 0.07, (u - 0.5) * 0.22, u]);
  }
  const NODES = [0.04, 0.11, 0.19, 0.27, 0.33, 0.42, 0.5, 0.58, 0.66, 0.73, 0.8, 0.88, 0.96];
  const NODE_SIZE = { 0.19: 1.7, 0.5: 1.9, 0.66: 1.5, 0.96: 1.3 };
  // faint orbits for depth: [radius, tiltX, tiltZ, arcStart, arcLen, spin]
  const ORBITS = [
    [1.07, 0.0, 0.0, 3.49, 4.36, 0]       // ghost arc (as in the logo)
  ];

  function rot(p, ax, ay, az) {
    let x = p[0], y = p[1], z = p[2], c, s, t;
    c = Math.cos(ax); s = Math.sin(ax); t = y * c - z * s; z = y * s + z * c; y = t;
    c = Math.cos(ay); s = Math.sin(ay); t = x * c + z * s; z = -x * s + z * c; x = t;
    c = Math.cos(az); s = Math.sin(az); t = x * c - y * s; y = x * s + y * c; x = t;
    return [x, y, z];
  }

  const shared = { cx: null, cy: null, r: 0, energy: 0.5 };
  const stats = { hero: 0, dust: 0 };
  const loops = new Set();
  function landingVisible() {
    const l = document.getElementById("view-landing");
    return !l || !l.hidden;
  }
  function wakeAll() { loops.forEach((l) => l.wake()); }

  // ------------------------------------------------------------ hero logo
  function initMind3D(stage) {
    if (!stage || stage.__mnemeLogo) return;
    const canvas = stage.querySelector("[data-mind-canvas]");
    const ctx = canvas && canvas.getContext && canvas.getContext("2d");
    if (!ctx) { stage.classList.add("no-canvas"); return; }
    stage.classList.add("is-live");
    let W = 1, H = 1, dpr = 1, rect = null;
    function measure() { rect = stage.getBoundingClientRect(); }
    function resize() {
      measure();
      // While the landing view is hidden the stage measures 0x0; keep the last good size
      // (a 1x1 backing store would be stretched into a solid block when Home is shown again).
      if (rect.width < 2 || rect.height < 2) return;
      dpr = Math.min(global.devicePixelRatio || 1, DPR_CAP);
      W = Math.max(1, rect.width); H = Math.max(1, rect.height);
      const cw = Math.round(W * dpr), ch = Math.round(H * dpr);
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      wake();
    }

    // motion state: current (c*) eases to target (g*) with exponential damping
    const m = { gx: 0, gy: 0, cx: 0, cy: 0, gdx: 0, gdy: 0, dx: 0, dy: 0, hoverT: 0, hover: 0, spin: 0, spinV: 0, lastMove: -1e9 };
    let agents = 0, alert = false, dragging = false, lastX = 0, lastT = 0;
    let t = 0, last = 0, running = false, onScreen = true, raf = 0;

    function onMove(e) {
      if (!rect) measure();
      const ccx = rect.left + rect.width / 2, ccy = rect.top + rect.height / 2;
      const nx = clamp((e.clientX - ccx) / (rect.width * 0.9), -1.2, 1.2);
      const ny = clamp((e.clientY - ccy) / (rect.height * 0.9), -1.2, 1.2);
      m.gy = nx * 0.62; m.gx = -ny * 0.5;
      const dist = Math.hypot(e.clientX - ccx, e.clientY - ccy);
      const pull = Math.max(0, 1 - dist / 1000);
      m.gdx = (e.clientX - ccx) * 0.035 * pull; m.gdy = (e.clientY - ccy) * 0.035 * pull;
      m.hoverT = dist < rect.width * 0.5 ? 1 : 0;
      m.lastMove = performance.now();
      if (dragging) {
        const now = performance.now(), dx = e.clientX - lastX;
        m.spinV = clamp(dx / Math.max(8, now - lastT) * 2.2, -6, 6);
        m.spin += dx * 0.01;
        lastX = e.clientX; lastT = now;
      }
      wake();
    }
    function release() { m.gx = 0; m.gy = 0; m.gdx = 0; m.gdy = 0; m.hoverT = 0; }
    global.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", release);
    global.addEventListener("blur", release);
    stage.addEventListener("pointerdown", (e) => { dragging = true; lastX = e.clientX; lastT = performance.now(); stage.classList.add("is-dragging"); try { stage.setPointerCapture(e.pointerId); } catch (_) {} });
    const end = () => { dragging = false; stage.classList.remove("is-dragging"); };
    stage.addEventListener("pointerup", end); stage.addEventListener("pointercancel", end);
    global.addEventListener("resize", resize);
    global.addEventListener("scroll", measure, { passive: true });

    if ("IntersectionObserver" in global) {
      new IntersectionObserver((en) => { onScreen = en[0].isIntersecting; if (onScreen) wake(); }).observe(stage);
    }

    function canRun() { return onScreen && !document.hidden && landingVisible(); }
    function wake() {
      if (!running && canRun()) {
        measure();
        if (rect.width >= 2 && (Math.round(rect.width * dpr) !== canvas.width || Math.round(rect.height * dpr) !== canvas.height || Math.abs(rect.width - W) > 0.5)) { dpr = Math.min(global.devicePixelRatio || 1, DPR_CAP); W = rect.width; H = rect.height; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
        running = true; last = 0; raf = requestAnimationFrame(frame);
      }
    }
    function sleep() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }

    function frame(now) {
      if (!canRun()) { running = false; raf = 0; return; }
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60; last = now;
      t += dt; stats.hero++;
      // idle: after 2.5s without cursor movement drift back to a calm idle pose
      if (now - m.lastMove > 2500) { m.gx = 0; m.gy = 0; m.gdx = 0; m.gdy = 0; m.hoverT = 0; }
      const kt = damp(5.5, dt), kp = damp(4, dt);
      m.cx += (m.gx - m.cx) * kt; m.cy += (m.gy - m.cy) * kt;
      m.dx += (m.gdx - m.dx) * kp; m.dy += (m.gdy - m.dy) * kp;
      m.hover += (m.hoverT - m.hover) * damp(4, dt);
      if (!dragging) { m.spinV += (0 - m.spinV) * damp(1.6, dt); m.spin += m.spinV * dt; }
      draw();
      if (rect) { shared.cx = rect.left + rect.width / 2 + m.dx; shared.cy = rect.top + rect.height / 2 + m.dy; shared.r = Math.min(rect.width, rect.height) * 0.36; }
      shared.energy = 0.5 + m.hover * 0.6 + Math.min(1, Math.abs(m.spinV) * 0.4);
      if (reduced) { running = false; raf = 0; return; }
      raf = requestAnimationFrame(frame);
    }

    function strokeSeg(pts, a, b, width, color, alpha) {
      ctx.beginPath(); ctx.moveTo(pts[a].x, pts[a].y);
      for (let i = a + 1; i <= b; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.lineWidth = width; ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.stroke();
    }

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.lineCap = "butt"; ctx.lineJoin = "round";
      const cx = W / 2 + m.dx, cy = H / 2 + m.dy;
      const R = Math.min(W, H) * 0.36 * (1 + m.hover * 0.02);
      const pulse = alert ? 0.5 + 0.5 * Math.sin(t * 3.2) : 0;
      // idle drift layered on top of the damped cursor pose
      const ax = m.cx + Math.sin(t * 0.41) * 0.10 + 0.16;
      const ay = m.cy + Math.sin(t * 0.29 + 1.3) * 0.16;
      const az = -t * 0.11 + m.spin;
      const persp = 3.4;
      const proj = (p) => { const q = rot(p, ax, ay, 0); const sc = persp / (persp - q[2]); return { x: cx + q[0] * R * sc, y: cy + q[1] * R * sc, z: q[2] }; };

      // soft core luminescence (very light on white)
      const core = ctx.createRadialGradient(cx, cy, R * 0.15, cx, cy, R * 1.3);
      core.addColorStop(0, rgba(INDIGO, 0.05 + pulse * 0.05));
      core.addColorStop(0.6, rgba(CYAN, 0.035 + m.hover * 0.02));
      core.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = 1; ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * 1.3, 0, TAU); ctx.fill();

      const lin = ctx.createLinearGradient(cx - R * 1.05, cy, cx + R * 1.05, cy);
      lin.addColorStop(0, rgba(PURPLE, 1)); lin.addColorStop(0.4, rgba(INDIGO, 1)); lin.addColorStop(0.65, rgba(BLUE, 1)); lin.addColorStop(1, rgba(CYAN, 1));

      // faint orbits (depth cue)
      ORBITS.forEach((o, oi) => {
        const n = 140, pts = [];
        for (let i = 0; i <= n; i++) {
          const a = o[3] + (i / n) * o[4] + t * o[5];
          let p = [Math.cos(a) * o[0], Math.sin(a) * o[0] * 0.99, 0];
          p = rot(p, o[1], 0, o[2]);
          p = rot(p, 0, 0, az * (oi ? 0.4 : 1));
          pts.push(proj(p));
        }
        for (let s = 0; s < n; s += 10) {
          const e = Math.min(n, s + 10), z = pts[s + ((e - s) >> 1)].z;
          const depth = clamp(0.5 + z * 0.45, 0.15, 1);
          strokeSeg(pts, s, e, oi ? 0.8 : 1.0, lin, (oi ? 0.22 : 0.42) * depth);
        }
      });

      // main spiral
      const pts = spiral.map((p) => proj(rot([p[0], p[1], p[2]], 0, 0, az)));
      const CH = 6;
      const segs = [];
      for (let s = 0; s < SPIRAL_N; s += CH) { const e = Math.min(SPIRAL_N, s + CH); segs.push([s, e, pts[(s + e) >> 1].z]); }
      segs.sort((p, q) => p[2] - q[2]);
      // glow pass then crisp core pass (keeps cores razor sharp)
      for (const [s, e, z] of segs) {
        const depth = clamp(0.55 + z * 0.5, 0.25, 1);
        const u = s / SPIRAL_N, endFade = Math.min(1, u / 0.03, (1 - u) / 0.03);
        strokeSeg(pts, s, e, 9, lin, 0.075 * depth * endFade);
        strokeSeg(pts, s, e, 4.2, lin, 0.10 * depth * endFade);
      }
      // core: opaque per-chunk colour (depth fades toward white), chunks overlap by one point so there are no seams
      for (const [s, e, z] of segs) {
        const depth = clamp(0.55 + z * 0.5, 0.3, 1);
        const u = s / SPIRAL_N, endFade = Math.min(1, u / 0.03, (1 - u) / 0.03);
        const mid = pts[(s + e) >> 1];
        const c = mix(grad((mid.x - (cx - R * 1.05)) / (2.1 * R)), [255, 255, 255], (1 - depth) * 0.55 + (1 - endFade) * 0.8);
        strokeSeg(pts, s, Math.min(SPIRAL_N, e + 1), 1.9 + depth * 0.7, rgba(c, 1), 1);
      }
      ctx.globalAlpha = 0.9; ctx.fillStyle = rgba(PURPLE, 1); ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, 1.1, 0, TAU); ctx.fill();
      ctx.fillStyle = rgba(BLUE, 1); ctx.beginPath(); ctx.arc(pts[SPIRAL_N].x, pts[SPIRAL_N].y, 1.1, 0, TAU); ctx.fill();
      // thin bright highlight down the middle of the front half


      // nodes, depth sorted
      const nodes = NODES.map((n, i) => ({ p: pts[Math.round(n * SPIRAL_N)], size: NODE_SIZE[n] || 1, i }));
      nodes.sort((p, q) => p.p.z - q.p.z);
      for (const nd of nodes) {
        const p = nd.p, depth = clamp(0.55 + p.z * 0.5, 0.3, 1);
        const c = grad((p.x - (cx - R)) / (2 * R));
        const rr = (2.9 * nd.size + m.hover * 0.5) * (0.75 + depth * 0.35);
        const lit = nd.i < agents * 2 || nd.size > 1.6;
        ctx.globalAlpha = 0.14 * depth + pulse * 0.08 * (nd.size > 1 ? 1 : 0);
        ctx.fillStyle = rgba(c, 1); ctx.beginPath(); ctx.arc(p.x, p.y, rr * 2.4, 0, TAU); ctx.fill();
        ctx.globalAlpha = 0.6 + depth * 0.4;
        ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, TAU); ctx.fill();
        if (lit) { ctx.globalAlpha = 1; ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(p.x, p.y, rr * 0.42, 0, TAU); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    }

    const loop = { wake, sleep };
    loops.add(loop);
    stage.__mnemeLogo = {
      setAgentState(st) { agents = Math.min(8, Number(st && st.agents) || 0); alert = Boolean(st && st.alert); if (!running) { if (canRun()) wake(); else draw(); } }
    };
    resize();
    draw();
    wake();
    initDust();
  }

  // ------------------------------------------------------------ dust layer
  let dustStarted = false;
  function initDust() {
    if (dustStarted) return;
    const canvas = document.querySelector("[data-dust]");
    const ctx = canvas && canvas.getContext && canvas.getContext("2d");
    if (!ctx || reduced) { if (canvas) canvas.hidden = true; return; }
    dustStarted = true;
    const mobile = global.matchMedia("(max-width: 760px)").matches;
    const MAX = mobile ? 48 : 110;
    let W = 0, H = 0, dpr = 1;
    let sprites = [];
    const COLORS = [PURPLE, INDIGO, BLUE, CYAN, [147, 51, 234]];
    // sprite: crisp core (anti-aliased disc) + faint halo, pre-rendered at device resolution
    function sprite(c, coreR) {
      const halo = coreR * 4.5, S = Math.ceil(halo * 2 * dpr) + 2;
      const cv = document.createElement("canvas"); cv.width = cv.height = S;
      const g = cv.getContext("2d"), mid = S / 2;
      const gr = g.createRadialGradient(mid, mid, 0, mid, mid, halo * dpr);
      gr.addColorStop(0, rgba(c, 0.22)); gr.addColorStop(0.35, rgba(c, 0.07)); gr.addColorStop(1, rgba(c, 0));
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      g.fillStyle = rgba(c, 1); g.beginPath(); g.arc(mid, mid, coreR * dpr, 0, TAU); g.fill();
      g.fillStyle = "rgba(255,255,255,0.55)"; g.beginPath(); g.arc(mid, mid, coreR * dpr * 0.38, 0, TAU); g.fill();
      return { cv, size: S / dpr };
    }
    function buildSprites() { sprites = []; COLORS.forEach((c) => [0.7, 1.0, 1.4].forEach((r) => sprites.push(sprite(c, r)))); }
    function resize() {
      dpr = Math.min(global.devicePixelRatio || 1, 2);
      W = global.innerWidth; H = global.innerHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + "px"; canvas.style.height = H + "px";
      buildSprites();
    }
    resize();
    global.addEventListener("resize", () => { resize(); wake(); });

    const parts = [];
    const mouse = { x: -9999, y: -9999 };
    let scrollY = global.scrollY, scrollV = 0;
    global.addEventListener("pointermove", (e) => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });
    global.addEventListener("scroll", () => { const y = global.scrollY; scrollV += (y - scrollY) * 0.03; scrollY = y; }, { passive: true });

    function spawn(fromLogo) {
      const p = { life: 0, max: 7 + Math.random() * 9, z: 0.35 + Math.random() * 0.65, s: sprites[(Math.random() * sprites.length) | 0], tw: Math.random() * TAU };
      if (fromLogo && shared.cx != null) {
        const a = Math.random() * TAU, r0 = shared.r * (0.9 + Math.random() * 0.25);
        p.x = shared.cx + Math.cos(a) * r0; p.y = shared.cy + Math.sin(a) * r0;
        const sp = 10 + Math.random() * 22 * shared.energy;
        p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
      } else {
        p.x = Math.random() * W; p.y = Math.random() * H; p.vx = (Math.random() - 0.5) * 6; p.vy = (Math.random() - 0.5) * 6;
        p.life = Math.random() * 2;
      }
      parts.push(p);
    }

    let last = 0, running = false, raf = 0, acc = 0;
    function canRun() { return !document.hidden && landingVisible(); }
    function wake() { canvas.hidden = !landingVisible(); if (!running && canRun()) { running = true; last = 0; raf = requestAnimationFrame(frame); } }
    function sleep() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
    function frame(now) {
      if (!canRun()) { running = false; raf = 0; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); canvas.hidden = !landingVisible(); return; }
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60; last = now;
      stats.dust++;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const logoOn = shared.cx != null && shared.cy > -120 && shared.cy < H + 120;
      acc += dt * (logoOn ? 9 * (0.6 + shared.energy) : 0);
      while (acc > 1 && parts.length < MAX) { spawn(true); acc -= 1; }
      if (acc > 1) acc = 1;
      if (parts.length < MAX * 0.45) spawn(false);
      scrollV *= Math.exp(-4 * dt);
      const fr = Math.exp(-0.7 * dt);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life += dt;
        if (p.life > p.max || p.x < -30 || p.x > W + 30 || p.y < -40 || p.y > H + 40) { parts.splice(i, 1); continue; }
        const n = Math.sin(p.y * 0.005 + now * 0.00025) + Math.cos(p.x * 0.004 - now * 0.0002);
        p.vx += n * 3.5 * dt; p.vy += (Math.cos(p.x * 0.0035 + now * 0.0002) * 3.5 - 1.2) * dt;
        const dx = p.x - mouse.x, dy = p.y - mouse.y, d2 = dx * dx + dy * dy;
        if (d2 < 16000) { const f = (1 - d2 / 16000) * 60 * dt, d = Math.sqrt(d2) || 1; p.vx += (dx / d) * f - (dy / d) * f * 0.5; p.vy += (dy / d) * f + (dx / d) * f * 0.5; }
        p.vx *= fr; p.vy *= fr;
        p.x += p.vx * dt; p.y += (p.vy - scrollV * 40 * p.z) * dt;
        const fade = Math.min(1, p.life / 1.2) * Math.min(1, (p.max - p.life) / 2.5);
        const tw = 0.85 + 0.15 * Math.sin(now * 0.002 + p.tw);
        ctx.globalAlpha = Math.max(0, fade * (0.35 + p.z * 0.5) * tw);
        const sz = p.s.size * (0.75 + p.z * 0.35);
        ctx.drawImage(p.s.cv, p.x - sz / 2, p.y - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    }
    loops.add({ wake, sleep });
    wake();
  }

  // wake/sleep on visibility and on the landing view being shown/hidden
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wakeAll(); });
  function watchLanding() {
    const l = document.getElementById("view-landing");
    if (!l || !("MutationObserver" in global)) return;
    new MutationObserver(() => { if (!l.hidden) wakeAll(); else loops.forEach((x) => x.sleep()); const d = document.querySelector("[data-dust]"); if (d) d.hidden = l.hidden || reduced; }).observe(l, { attributes: true, attributeFilter: ["hidden"] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchLanding); else watchLanding();

  global.initMind3D = initMind3D;
  global.MnemeMind = { wake: wakeAll, sleep() { loops.forEach((x) => x.sleep()); }, stats };
})(window);
