// Zaps Empire r14: live traffic on the city (district) map.
// A pooled overlay canvas above the static district painting: cars and AVs run along the drawn roads,
// a share of them turn off toward Zaps stations. Capped count, fewer on phones, paused when hidden.
const TAU = Math.PI * 2;
const BODY = ["#f5f0e8", "#b8bcc0", "#8a9096", "#1e1e24", "#c2a06a", "#5e6a7a", "#8b4513", "#d9d4ca"];

export function createTraffic({ getCanvas, getPlan, getView, getScale, visible }) {
  let overlay = null, ctx = null, raf = 0, last = 0, cars = [], runs = [], depots = [], key = "";
  const phone = () => Math.min(window.innerWidth, window.innerHeight) < 600 || matchMedia?.("(pointer: coarse)").matches;
  function ensure() {
    const base = getCanvas();
    if (!base) return false;
    if (!overlay) {
      overlay = document.createElement("canvas");
      overlay.id = "district-traffic";
      overlay.setAttribute("aria-hidden", "true");
      overlay.style.cssText = "position:absolute;pointer-events:none;left:0;top:0;";
      base.insertAdjacentElement("afterend", overlay);
      const par = base.offsetParent || base.parentElement;
      if (par && getComputedStyle(par).position === "static") par.style.position = "relative";
      ctx = overlay.getContext("2d");
    }
    return true;
  }
  function build(plan) {
    const t = plan && plan._traffic;
    if (!t) { runs = []; depots = []; return; }
    runs = [];
    for (const r of t.runs) {
      const seg = []; let len = 0;
      for (let i = 1; i < r.pts.length; i++) {
        const [ax, ay] = r.pts[i - 1], [bx, by] = r.pts[i];
        const d = Math.hypot(bx - ax, by - ay);
        if (d < 0.01) continue;
        seg.push({ ax, ay, bx, by, d, s0: len }); len += d;
      }
      if (len > 30) runs.push({ k: r.k, seg, len });
    }
    // Weight freeways a little heavier so they read busier.
    depots = (t.depots || []).map(([x, y]) => {
      let best = null;
      runs.forEach((run, ri) => run.seg.forEach((s) => {
        for (let q = 0; q <= 1; q += 0.25) {
          const x1 = s.ax + (s.bx - s.ax) * q, y1 = s.ay + (s.by - s.ay) * q;
          const d = Math.hypot(x1 - x, y1 - y);
          if (!best || d < best.d) best = { d, ri, s: s.s0 + s.d * q };
        }
      }));
      return best && best.d < 60 ? { x, y, ...best } : null;
    }).filter(Boolean);
    const cap = phone() ? 26 : 64;
    const n = Math.min(cap, Math.round(runs.reduce((a, r) => a + r.len, 0) / (phone() ? 90 : 55)));
    cars = [];
    for (let i = 0; i < n; i++) cars.push(spawn({}, true));
  }
  function pickRun() {
    let tot = 0;
    for (const r of runs) tot += r.len * (r.k === "f" ? 1.6 : 1);
    let x = Math.random() * tot;
    for (let i = 0; i < runs.length; i++) { x -= runs[i].len * (runs[i].k === "f" ? 1.6 : 1); if (x <= 0) return i; }
    return runs.length - 1;
  }
  function spawn(c, anywhere) {
    const ri = pickRun(), run = runs[ri];
    if (!run) return c;
    c.ri = ri; c.dir = Math.random() < 0.5 ? 1 : -1;
    c.s = anywhere ? Math.random() * run.len : (c.dir > 0 ? 0 : run.len);
    c.v = (run.k === "f" ? 34 : 20) * (0.8 + Math.random() * 0.4);
    c.av = Math.random() < 0.18;
    c.col = c.av ? "#f5f0e8" : BODY[(Math.random() * BODY.length) | 0];
    c.truck = !c.av && Math.random() < 0.08;
    c.mode = 0; c.a = 1; c.t = 0;
    // About one in five cars near a Zaps station heads into the lot.
    c.dest = depots.length && Math.random() < 0.22 ? depots[(Math.random() * depots.length) | 0] : null;
    if (c.dest && c.dest.ri !== ri) c.dest = null;
    return c;
  }
  function at(run, s) {
    let lo = 0, hi = run.seg.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (run.seg[m].s0 <= s) lo = m; else hi = m - 1; }
    const g = run.seg[lo], q = Math.max(0, Math.min(1, (s - g.s0) / g.d));
    return [g.ax + (g.bx - g.ax) * q, g.ay + (g.by - g.ay) * q, Math.atan2(g.by - g.ay, g.bx - g.ax)];
  }
  function step(dt) {
    for (const c of cars) {
      const run = runs[c.ri];
      if (!run) continue;
      if (c.mode === 0) {
        c.s += c.v * c.dir * dt;
        if (c.dest && Math.abs(c.s - c.dest.s) < c.v * dt * 1.5) { c.mode = 1; c.t = 0; const p = at(run, c.s); c.x0 = p[0]; c.y0 = p[1]; }
        if (c.s < 0 || c.s > run.len) spawn(c, false);
      } else if (c.mode === 1) {
        c.t += dt / 2.2;                          // drive in off the road
        if (c.t >= 1) { c.mode = 2; c.t = 0; }
      } else {
        c.t += dt / 2.5;                          // plugged in, then the slot frees for the next car
        if (c.t >= 1) spawn(c, false);
      }
    }
  }
  function drawCar(x, y, ang, c, s) {
    const L = (c.truck ? 12 : 8.5) * s, W = 4.2 * s;
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = "rgba(30,30,36,0.28)";
    ctx.fillRect(-L / 2 + 0.5 * s, -W / 2 + 0.6 * s, L, W);
    ctx.fillStyle = c.col;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-L / 2, -W / 2, L, W, 0.8 * s) : ctx.rect(-L / 2, -W / 2, L, W); ctx.fill();
    ctx.strokeStyle = "rgba(30,30,36,0.7)"; ctx.lineWidth = 0.7; ctx.stroke();
    ctx.fillStyle = "rgba(30,30,36,0.6)";
    ctx.fillRect(L * 0.08, -W / 2 + 0.35 * s, L * 0.2, W - 0.7 * s);
    if (c.av) { ctx.fillStyle = "#00d4f5"; ctx.beginPath(); ctx.arc(-L * 0.12, 0, 1.2 * s, 0, TAU); ctx.fill(); }
    ctx.restore();
  }
  function draw() {
    const base = getCanvas();
    const w = base.clientWidth, h = base.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) {
      overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr);
    }
    overlay.style.left = base.offsetLeft + "px"; overlay.style.top = base.offsetTop + "px";
    overlay.style.width = w + "px"; overlay.style.height = h + "px";
    const k = getScale(w, h), v = getView();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    ctx.setTransform(dpr * k * v.z, 0, 0, dpr * k * v.z, dpr * v.x, dpr * v.y);
    const s = Math.max(0.6, Math.min(1.2, 1 / Math.sqrt(v.z)));
    for (const c of cars) {
      const run = runs[c.ri];
      if (!run) continue;
      if (c.mode === 0) {
        const [x, y, a] = at(run, c.s);
        const lane = (run.k === "f" ? 2.6 : 1.4) * c.dir;
        drawCar(x - Math.sin(a) * lane, y + Math.cos(a) * lane, c.dir > 0 ? a : a + Math.PI, c, s);
      } else {
        const d = c.dest, q = c.mode === 1 ? c.t : 1;
        const x = c.x0 + (d.x - c.x0) * q, y = c.y0 + (d.y - c.y0) * q;
        drawCar(x, y, Math.atan2(d.y - c.y0, d.x - c.x0), c, s);
        if (c.mode === 2) {
          // Charging pulse at the station (cyan = active charge).
          ctx.strokeStyle = `rgba(0,212,245,${0.55 * (1 - c.t)})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.arc(x, y, 3 + c.t * 9, 0, TAU); ctx.stroke();
        }
      }
    }
  }
  function frame(now) {
    raf = 0;
    if (!visible() || document.hidden) { if (overlay) overlay.style.display = "none"; return; }
    const plan = getPlan();
    const k2 = plan && plan._traffic ? plan._traffic.key : "";
    if (k2 !== key) { key = k2; build(plan); }
    overlay.style.display = "";
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0.016);
    last = now;
    step(dt); draw();
    raf = requestAnimationFrame(frame);
  }
  return {
    start() { if (!ensure()) return; if (!raf) { last = 0; raf = requestAnimationFrame(frame); } },
    count: () => cars.length,
  };
}
