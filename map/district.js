// Stylized district map. Geometry is baked from OpenStreetMap and simplified.
// Map data (c) OpenStreetMap contributors. No business names, no map tiles.
import { forecast } from "./charge.js?v=r13";
import { artImage } from "./art-slots.js?v=r13";

// Cream veil strength per metro: busier textures get more, so labels stay readable.
const VEIL = { "31080": 0.2, "35620": 0.16 };

function hashStr(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function unit(seed) {
  const n = Math.imul(seed ^ (seed >>> 16), 2246822519);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967295;
}

function slug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function cityPlan(city, site, layout, extras = []) {
  const f = city.forecast || forecast(city);
  const seed = hashStr(city.id || city.name);
  const merc = layout?.proj === "mercator";
  const areas = layout?.areas?.length ? layout.areas : [
    { id: "downtown", n: "Downtown", x: 480, y: 460 },
    { id: "midtown", n: "Midtown", x: 620, y: 380 },
    { id: "north-end", n: "North End", x: 500, y: 220 },
    { id: "west-side", n: "West Side", x: 280, y: 480 },
    { id: "riverside", n: "Riverside", x: 700, y: 620 },
  ];
  // Weights and headroom are keyed by each area's stable key (area.k), never by array order,
  // so a re-bake that reorders the areas cannot shuffle cars/day between districts.
  const keyOf = (area, i) => (Number.isFinite(area.k) ? area.k : i);
  const weights = areas.map((area, i) => 0.55 + unit(seed + keyOf(area, i) * 17) * 0.9);
  const sum = weights.reduce((a, b) => a + b, 0);
  const districts = areas.map((area, i) => {
    const share = weights[i] / sum;
    const nx = merc ? area.x : area.x / 1000;
    const ny = merc ? area.y : area.y / 1000;
    const raw = 1.1 + unit(seed + keyOf(area, i) * 3) * 3.6 - Math.min(2.8, f.mw * share * 0.05);
    return {
      id: area.id || slug(area.n),
      name: area.n,
      x: merc ? nx : Math.max(0.02, nx - 0.09),
      y: merc ? ny : Math.max(0.02, ny - 0.07),
      w: 0.18,
      h: 0.14,
      cx: nx,
      cy: ny,
      cars: Math.round(f.cars * share),
      av: Math.round(f.av * share),
      headroom: Math.round(Math.max(0.2, raw) * 10) / 10,
    };
  });
  const downtown = districts.find((d) => d.id === "downtown") || districts[0];
  const rivalHost = districts.find((d) => d.id === "mid-wilshire" || d.id === "midtown") || districts[Math.min(1, districts.length - 1)];
  const depots = [];
  if (site?.owner === 1) {
    depots.push({ id: site.id, district: downtown.id, name: "Downtown", x: downtown.cx, y: downtown.cy });
  }
  for (const extra of extras) {
    const host = districts.find((d) => d.id === slug(extra.district) || d.name === extra.district)
      || districts.find((d) => String(extra.district || "").toLowerCase() === d.name.toLowerCase());
    if (!host || depots.some((d) => d.district === host.id)) continue;
    depots.push({ id: extra.id, district: host.id, name: host.name, x: host.cx, y: host.cy });
  }
  const depot = depots[0] || null;
  const rival = site?.owner > 1 ? {
    district: rivalHost.id,
    name: site.factionName || "Rival",
    color: site.color || "#e89a2e",
    x: rivalHost.cx,
    y: rivalHost.cy,
  } : null;
  const taken = new Set(depots.map((d) => d.district));
  const lots = [];
  if (!rival) {
    for (const d of districts) {
      if (taken.has(d.id)) continue;
      if (lots.length >= 4) break;
      lots.push({
        id: `lot-${d.id}`,
        district: d.id,
        name: d.name,
        x: merc ? d.cx + 900 : Math.min(0.92, d.cx + 0.045),
        y: merc ? d.cy - 700 : Math.min(0.9, d.cy + 0.04),
      });
    }
  }
  return {
    cityId: city.id,
    districts,
    lots,
    depot,
    depots,
    rival,
    civic: downtown.id,
    roads: layout?.roads || [],
    water: layout?.water || [],
    wpoly: layout?.wpoly || [],
    parks: layout?.parks || [],
    coast: layout?.coast || [],
    ang: merc ? 0 : (layout?.ang || 0),
    hills: merc ? "" : (layout?.hills || ""),
    proj: merc ? "mercator" : "",
    frame: layout?.frame || null,
    bounds: layout?.bounds || null,
    core: layout?.core || null,
    grid: layout?.grid || null,
  };
}

function heatColor(lens, t) {
  const u = Math.max(0, Math.min(1, t));
  if (lens === "av") {
    return `rgba(${30 + u * 20}, ${90 + u * 40}, ${150 + u * 70}, ${0.28 + u * 0.62})`;
  }
  if (lens === "headroom") {
    const r = Math.round(176 - u * 140);
    const g = Math.round(70 + u * 120);
    return `rgba(${r}, ${g}, 48, ${0.35 + (1 - u) * 0.35})`;
  }
  const r = Math.round(214 - u * 20);
  const g = Math.round(176 - u * 130);
  const b = Math.round(120 - u * 90);
  return `rgba(${r}, ${g}, ${b}, ${0.22 + u * 0.68})`;
}

function valueOf(d, lens) {
  if (lens === "av") return d.av;
  if (lens === "headroom") return d.headroom;
  return d.cars;
}

function asRoad(road) {
  if (road && road.pts) return road;
  if (Array.isArray(road)) return { ref: road[2] || "", pts: road[1] || [], k: road[0] };
  return { ref: "", pts: [] };
}

export function viewFor(plan) {
  if (plan.proj === "mercator" && plan.frame) {
    const [fw, fh] = plan.frame;
    const core = plan.core || [0, 0, fw, fh];
    // Zoom to the districts (plus room for their labels) instead of the whole 4:3 core.
    const ds = plan.districts || [];
    let focus = { cx: core[0] + core[2] / 2, cy: core[1] + core[3] / 2, cw: core[2], ch: core[3] };
    if (ds.length) {
      const xs = ds.map((d) => d.cx);
      const ys = ds.map((d) => d.cy);
      const sx = Math.max(...xs) - Math.min(...xs);
      const sy = Math.max(...ys) - Math.min(...ys);
      const cw = Math.min(core[2], Math.max(core[2] * 0.4, sx * 1.35 + core[2] * 0.12));
      const ch = Math.min(core[3], Math.max(core[3] * 0.4, sy * 1.35 + core[3] * 0.12));
      focus = { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, cw, ch };
    }
    return { mercator: true, fw, fh, bounds: plan.bounds, core, focus };
  }
  const ds = plan.districts || [];
  let minx = 1;
  let miny = 1;
  let maxx = 0;
  let maxy = 0;
  for (const d of ds) {
    minx = Math.min(minx, d.cx);
    miny = Math.min(miny, d.cy);
    maxx = Math.max(maxx, d.cx);
    maxy = Math.max(maxy, d.cy);
  }
  const padX = Math.max(0.12, (maxx - minx) * 0.18);
  const padY = Math.max(0.12, (maxy - miny) * 0.22);
  return { minx: minx - padX, miny: miny - padY, maxx: maxx + padX, maxy: maxy + padY };
}

function locate(view, u, v, w, h) {
  if (view.mercator) {
    // The 4:3 core (all districts) is fitted to the canvas; the rest of the baked frame fills the
    // spare height on phones and the spare width on wide screens, so there are no empty bands.
    const { cx, cy, cw, ch } = view.focus;
    const scale = Math.min(w / cw, h / ch);
    const vw = w / scale;
    const vh = h / scale;
    // Keep the window inside the baked frame so no band is left empty.
    const mx = vw >= view.fw ? view.fw / 2 : Math.max(vw / 2, Math.min(view.fw - vw / 2, cx));
    const my = vh >= view.fh ? view.fh / 2 : Math.max(vh / 2, Math.min(view.fh - vh / 2, cy));
    return [w / 2 + (u - mx) * scale, h / 2 + (my - v) * scale];
  }
  const nx = (u - view.minx) / Math.max(0.08, view.maxx - view.minx);
  const ny = (v - view.miny) / Math.max(0.08, view.maxy - view.miny);
  return [nx * w, ny * h];
}
function ptLoc(view, pt, w, h) {
  if (view.mercator) return locate(view, pt[0], pt[1], w, h);
  return locate(view, pt[0] / 1000, pt[1] / 1000, w, h);
}

function strokeChain(ctx, view, w, h, pts) {
  if (!pts || pts.length < 2) return;
  let open = false;
  let prev = null;
  const jumpMax = view.mercator ? 80000 : 150;
  const at = (pt) => ptLoc(view, pt, w, h);
  for (const pt of pts) {
    const p = at(pt);
    const jump = prev ? Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) : 0;
    if (!prev || jump > jumpMax) {
      if (open) ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      open = true;
    } else ctx.lineTo(p[0], p[1]);
    prev = pt;
  }
  if (open) ctx.stroke();
}

function cityFabric(ctx, w, h, ang) {
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(ang || 0);
  const span = Math.hypot(w, h);
  const step = span * 0.042;
  ctx.fillStyle = "rgba(30, 30, 36, 0.055)";
  for (let i = -16; i <= 16; i++) {
    for (let j = -16; j <= 16; j++) {
      if ((i + j) & 1) continue;
      ctx.fillRect(i * step + 2, j * step + 2, step * 0.62, step * 0.62);
    }
  }
  ctx.strokeStyle = "rgba(30, 30, 36, 0.22)";
  ctx.lineWidth = 1.1;
  for (let i = -14; i <= 14; i++) {
    const o = i * step;
    ctx.beginPath();
    ctx.moveTo(o, -span);
    ctx.lineTo(o, span);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-span, o);
    ctx.lineTo(span, o);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(30, 30, 36, 0.5)";
  ctx.lineWidth = 2.6;
  for (let i = -12; i <= 12; i += 4) {
    const o = i * step;
    ctx.beginPath();
    ctx.moveTo(o, -span);
    ctx.lineTo(o, span);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-span, o);
    ctx.lineTo(span, o);
    ctx.stroke();
  }
  ctx.restore();
}

function hills(ctx, w, h, side) {
  if (!side) return;
  ctx.save();
  ctx.fillStyle = "rgba(30, 30, 36, 0.18)";
  const band = Math.min(w, h) * 0.12;
  if (side === "n") ctx.fillRect(0, 0, w, band);
  else if (side === "s") ctx.fillRect(0, h - band, w, band);
  else if (side === "w") ctx.fillRect(0, 0, band, h);
  else ctx.fillRect(w - band, 0, band, h);
  ctx.fillStyle = "#1e1e24";
  ctx.font = "600 13px sans-serif";
  const label = "Mountains";
  if (side === "n") ctx.fillText(label, 16, 22);
  else if (side === "s") ctx.fillText(label, 188, h - 22);
  else if (side === "w") ctx.fillText(label, 12, 28);
  else ctx.fillText(label, w - 96, 28);
  ctx.restore();
}

function tag(ctx, text, x, y) {
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#1e1e24";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = "#f5f0e8";
  ctx.fillText(text, x, y);
}

function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function ink(ctx, text, x, y) {
  ctx.strokeStyle = "rgba(245, 240, 232, 0.92)";
  ctx.lineWidth = 3;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = "#1e1e24";
  ctx.fillText(text, x, y);
}

function segDist(px, py, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2)) : 0;
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function areaOverlap(a, b) {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 0 && y > 0 ? x * y : 0;
}

// Collision-aware district label. Tries eight sides at the circle edge, then two outer rings
// with a leader line, shrinking the font and finally dropping the stat line. If nothing is
// clear it takes the spot with the least overlap instead of stacking on top of a neighbour.
function placeName(ctx, name, stat, cx, cy, radius, w, h, placed, opts = {}) {
  // Sky Harbor sits just east of Downtown: try south and east first so the two names don't stack.
  const dirs = name === "Sky Harbor"
    ? [[1, 1], [0, 1.2], [1, 0.2], [1, -0.6], [0, -1], [-1, 1], [-1, 0.2], [-1, -1]]
    : [[1, -1], [1, 0.2], [1, 1], [-1, -1], [-1, 0.2], [-1, 1], [0, -1], [0, 1.15]];
  const rings = [0, 26, 52, 78];
  const phone = w < 600;
  const tries = opts.dropStat || (phone && opts.modest)
    ? [[12, false], [11, false], [10, false]]
    : phone
      ? [[12, true], [11, true], [11, false], [10, false]]
      : [[14, true], [12, true], [11, true], [11, false], [10, false]];
  let best = null;
  // Near first: every size (and dropping the stat line) is tried at the circle's edge before a label
  // moves out on a leader. Long leaders across a dense core read as the wrong district's name.
  for (const ring of rings) for (const [size, withStat] of tries) {
    ctx.font = `600 ${size}px "Barlow Condensed", sans-serif`;
    const nw = ctx.measureText(name).width;
    ctx.font = "12px \"Barlow Condensed\", sans-serif";
    const sw = withStat ? ctx.measureText(stat).width : 0;
    const bw = Math.max(nw, sw) + 4;
    const bh = withStat ? size + 16 : size + 4;
    {
      for (const [sx, sy] of dirs) {
        const rr = radius + ring;
        const x = sx === 0 ? cx - bw / 2 : sx > 0 ? cx + rr + 6 : cx - rr - 6 - bw;
        const y = cy + sy * (rr * 0.72 + 8) - bh / 2;
        const box = { x, y, w: bw, h: bh };
        if (box.x < 2 || box.y < 2 || box.x + box.w > w - 2 || box.y + box.h > h - 2) continue;
        let cost = 0;
        const padded = { x: box.x - 3, y: box.y - 2, w: box.w + 6, h: box.h + 4 }; // breathing room
        for (const p of placed) cost += areaOverlap(p, padded);
        if (cost === 0) return commit(ctx, name, stat, withStat, size, box, cx, cy, radius, placed);
        const score = cost + ring * 0.5 + (withStat ? 0 : 40);
        if (!best || score < best.score) best = { score, size, withStat, box };
      }
    }
  }
  // Don't pin a name on a neighbour just to place it — skip low-priority labels that still collide.
  if (best && best.score < (opts.modest ? 16 : 28)) return commit(ctx, name, stat, best.withStat, best.size, best.box, cx, cy, radius, placed);
  if (opts.modest) return false;
  ctx.font = "600 11px \"Barlow Condensed\", sans-serif";
  ink(ctx, name, cx - ctx.measureText(name).width / 2, cy + 3);
}

function commit(ctx, name, stat, withStat, size, box, cx, cy, radius, placed) {
  placed.push(box);
  const { x, y } = box;
  if (Math.hypot(x + box.w / 2 - cx, y + box.h / 2 - cy) > radius + 10) {
    // Leader from the district centre to the nearest edge of the label.
    const ex = Math.max(x, Math.min(cx, x + box.w));
    const ey = Math.max(y, Math.min(cy, y + box.h));
    ctx.strokeStyle = "rgba(30, 30, 36, 0.8)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = "#1e1e24";
    ctx.beginPath();
    ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.font = `600 ${size}px "Barlow Condensed", sans-serif`;
  ink(ctx, name, x, y + size);
  if (withStat) {
    ctx.font = "12px \"Barlow Condensed\", sans-serif";
    ink(ctx, stat, x, y + size + 13);
  }
}

function subchains(pts, jump = 150) {
  const out = [];
  let cur = [];
  for (const pt of pts) {
    const prev = cur[cur.length - 1];
    if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > jump) {
      if (cur.length > 1) out.push(cur);
      cur = [pt];
    } else cur.push(pt);
  }
  if (cur.length > 1) out.push(cur);
  return out.length ? out : [pts];
}
function screenLen(view, pts, w, h) {
  const jump = view.mercator ? 80000 : 150;
  let n = 0;
  for (let i = 1; i < pts.length; i++) {
    if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) > jump) continue;
    const a = ptLoc(view, pts[i - 1], w, h);
    const b = ptLoc(view, pts[i], w, h);
    n += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  return n;
}

function shieldAt(ctx, text, x, y, placed, w, h) {
  ctx.font = "700 11px \"Barlow Condensed\", sans-serif";
  const tw = ctx.measureText(text).width + 12;
  const box = { x: x - tw / 2, y: y - 8, w: tw, h: 16 };
  if (box.x < 2 || box.y < 2 || box.x + box.w > w - 2 || box.y + box.h > h - 2) return false;
  if (placed.some((p) => overlaps(p, box))) return false;
  placed.push(box);
  ctx.fillStyle = "#1e1e24";
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = "#e89a2e";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
  ctx.fillStyle = "#f5f0e8";
  ctx.fillText(text, box.x + 6, box.y + 12);
  return true;
}

function legend(ctx, lens, w, h) {
  const title = lens === "av" ? "AV sessions" : lens === "headroom" ? "Headroom (estimate)" : "Cars / day";
  const x = 12;
  const y = Math.max(8, h - 48);
  ctx.fillStyle = "rgba(245, 240, 232, 0.88)";
  ctx.fillRect(x, y, 168, 24);
  ctx.strokeStyle = "#1e1e24";
  ctx.strokeRect(x, y, 168, 24);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = heatColor(lens, i / 7);
    ctx.fillRect(x + 6 + i * 10, y + 6, 10, 12);
  }
  ctx.fillStyle = "#1e1e24";
  ctx.font = "600 11px \"Barlow Condensed\", sans-serif";
  ctx.fillText(title, x + 90, y + 16);
}

function forcedLabel(ctx, text, x, y, placed) {
  ctx.font = "700 12px \"Barlow Condensed\", sans-serif";
  const tw = ctx.measureText(text).width;
  const box = { x, y: y - 12, w: tw + 4, h: 16 };
  placed.push(box);
  ink(ctx, text, x, y);
}

function mileBasemap(ctx, view, plan, w, h) {
  const grid = plan.grid;
  if (!grid || !grid.step) return;
  const { step } = grid;
  const x0 = grid.x - Math.ceil(grid.x / step) * step;
  const y0 = grid.y - Math.ceil(grid.y / step) * step;
  const xs = [];
  const ys = [];
  for (let gx = x0; gx <= view.fw + step; gx += step) if (gx >= -step) xs.push(gx);
  for (let gy = y0; gy <= view.fh + step; gy += step) if (gy >= -step) ys.push(gy);
  ctx.save();
  for (let i = 0; i < xs.length - 1; i++) {
    const ax = locate(view, xs[i], 0, w, h)[0];
    const bx = locate(view, xs[i + 1], 0, w, h)[0];
    if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > w) continue;
    for (let j = 0; j < ys.length - 1; j++) {
      if (((i + j) & 1) === 0) continue;
      const a = locate(view, xs[i], ys[j], w, h);
      const b = locate(view, xs[i + 1], ys[j + 1], w, h);
      if (Math.max(a[1], b[1]) < 0 || Math.min(a[1], b[1]) > h) continue;
      ctx.fillStyle = "rgba(30, 30, 36, 0.04)";
      ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    }
  }
  ctx.strokeStyle = "rgba(30, 30, 36, 0.18)";
  ctx.lineWidth = 1;
  for (const gx of xs) {
    const a = locate(view, gx, 0, w, h);
    const b = locate(view, gx, view.fh, w, h);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  for (const gy of ys) {
    const a = locate(view, 0, gy, w, h);
    const b = locate(view, view.fw, gy, w, h);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTicks(ctx, view, w, h) {
  const bounds = view.bounds;
  if (!bounds) return;
  const [west, south, east, north] = bounds;
  const R = 6378137;
  const rad = Math.PI / 180;
  const mx = (lon) => R * lon * rad;
  const my = (lat) => {
    const s = Math.sin(lat * rad);
    return (R * Math.log((1 + s) / (1 - s))) / 2;
  };
  const x0 = mx(west);
  const y0 = my(south);
  ctx.save();
  ctx.strokeStyle = "rgba(20, 60, 90, 0.45)";
  ctx.fillStyle = "#14324a";
  ctx.font = "600 12px \"Barlow Condensed\", sans-serif";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (let lon = Math.ceil(west * 10) / 10; lon < east - 0.01; lon += 0.1) {
    const x = mx(lon) - x0;
    const a = locate(view, x, 0, w, h);
    const b = locate(view, x, view.fh, w, h);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillText(`${Math.abs(lon).toFixed(1)}°W`, a[0] + 3, Math.min(a[1], b[1]) + 14);
    ctx.setLineDash([4, 4]);
  }
  for (let lat = Math.ceil(south * 10) / 10; lat < north - 0.01; lat += 0.1) {
    const y = my(lat) - y0;
    const a = locate(view, 0, y, w, h);
    const b = locate(view, view.fw, y, w, h);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillText(`${lat.toFixed(1)}°N`, a[0] + 4, a[1] - 4);
    ctx.setLineDash([4, 4]);
  }
  ctx.restore();
}


// Western desert metros get a sand fringe; everyone else fades into paler residential lots.
const ARID = new Set(["38060", "46060", "29820", "41100", "10740", "21340", "39900", "24300", "22380", "12540", "41740", "31080"]);

function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
  }
  return inside;
}

function inParks(plan, u, v) {
  const parks = plan.parks || [];
  for (const ring of parks) if (ring && ring.length > 2 && inRing(ring, u, v)) return true;
  return false;
}

function landKind(plan, u, v, cx, cy, span) {
  if (inParks(plan, u, v)) return "park";
  const dx = (u - cx) / span;
  const dy = (v - cy) / span;
  const r = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const seed = hashStr(plan.cityId || "") + ((u * 17) | 0) * 13 + ((v * 11) | 0);
  const jitter = unit(seed) - 0.5;
  // One industrial wedge on the mid-ring so freight districts read at a glance.
  const wedge = (plan.cityId || "").length % 6;
  const a0 = -Math.PI + wedge * (Math.PI / 3);
  if (r > 0.22 && r < 0.62 && Math.abs(((ang - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.55) return "industrial";
  if (r + jitter * 0.08 < 0.2) return "commercial";
  if (r + jitter * 0.1 < 0.58) return "residential";
  if (r + jitter * 0.08 < 0.78) return unit(seed + 9) < 0.55 ? "residential" : (ARID.has(plan.cityId) ? "desert" : "residential");
  return ARID.has(plan.cityId) ? "desert" : (unit(seed + 3) < 0.2 ? "park" : "residential");
}

// SimCity-style tiled ground for every metro. Vector freeways, water and labels paint on top.
function paintLandUse(ctx, view, plan, w, h) {
  const img = (k) => artImage("landTile", k);
  const desert = img("desert") || img("residential");
  const residential = img("residential") || desert;
  const commercial = img("commercial") || residential;
  const industrial = img("industrial") || commercial;
  const park = img("park") || residential;
  if (!desert || !residential) return false;
  const tiles = { desert, residential, commercial, industrial, park };
  ctx.fillStyle = "#ece5d6";
  ctx.fillRect(0, 0, w, h);
  const fw = view.mercator ? view.fw : 1;
  const fh = view.mercator ? view.fh : 1;
  const grid = plan.grid;
  const step = (view.mercator && grid && grid.step) ? grid.step : (view.mercator ? Math.min(fw, fh) / 18 : 0.07);
  const cx = view.mercator ? (view.focus?.cx ?? fw / 2) : 0.5;
  const cy = view.mercator ? (view.focus?.cy ?? fh / 2) : 0.5;
  const span = view.mercator ? Math.max(view.focus?.cw || fw, view.focus?.ch || fh) * 0.62 : 0.55;
  const x0 = view.mercator && grid ? grid.x - Math.ceil((grid.x || 0) / step) * step : (view.mercator ? 0 : (view.minx ?? 0));
  const y0 = view.mercator && grid ? grid.y - Math.ceil((grid.y || 0) / step) * step : (view.mercator ? 0 : (view.miny ?? 0));
  const x1 = view.mercator ? fw + step : (view.maxx ?? 1);
  const y1 = view.mercator ? fh + step : (view.maxy ?? 1);
  const pats = {};
  for (const [k, im] of Object.entries(tiles)) {
    pats[k] = ctx.createPattern(im, "repeat");
    // r13: the denser tiles read at city scale when drawn at about half size.
    try { pats[k].setTransform(new DOMMatrix().scale(0.5)); } catch { /* older canvas */ }
  }
  for (let u = x0; u < x1; u += step) {
    for (let v = y0; v < y1; v += step) {
      const kind = landKind(plan, u + step / 2, v + step / 2, cx, cy, span);
      const a = locate(view, u, v, w, h);
      const b = locate(view, u + step, v + step, w, h);
      const x = Math.min(a[0], b[0]);
      const y = Math.min(a[1], b[1]);
      const rw = Math.abs(b[0] - a[0]) + 1;
      const rh = Math.abs(b[1] - a[1]) + 1;
      if (x + rw < 0 || y + rh < 0 || x > w || y > h) continue;
      const seed = hashStr(plan.cityId || "") + ((u / step) | 0) * 31 + ((v / step) | 0);
      // r13: one continuous pattern per land use so neighbouring cells of the same kind join seamlessly
      // (the old per-cell offset made a quilt once the tiles gained real detail).
      const off = 0; void seed;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, rw, rh);
      ctx.clip();
      ctx.translate(off, off);
      ctx.fillStyle = pats[kind] || pats.residential;
      ctx.fillRect(x - off - 1, y - off - 1, rw + 2, rh + 2);
      ctx.restore();
    }
  }
  ctx.fillStyle = `rgba(245,240,232,${VEIL[plan.cityId] ?? 0.1})`;
  ctx.fillRect(0, 0, w, h);
  return true;
}

function paintPlate(ctx, view, plan, w, h) {
  const base = artImage("districtBase", plan.cityId);
  if (!base) return;
  let rx = 0, ry = 0, rw = w, rh = h;
  if (view.mercator) {
    const a = locate(view, 0, view.fh, w, h);
    const b = locate(view, view.fw, 0, w, h);
    rx = a[0]; ry = a[1]; rw = b[0] - a[0]; rh = b[1] - a[1];
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(rx, ry, rw, rh);
  ctx.clip();
  const s = Math.max(rw / base.naturalWidth, rh / base.naturalHeight);
  const dw = base.naturalWidth * s;
  const dh = base.naturalHeight * s;
  ctx.globalAlpha = 0.42;
  ctx.drawImage(base, rx + (rw - dw) / 2, ry + (rh - dh) / 2, dw, dh);
  ctx.restore();
}

export function drawDistrict(ctx, w, h, plan, lens, focus, opts = {}) {
  const view = viewFor(plan);
  ctx.clearRect(0, 0, w, h);
  // SimCity-style land-use tiles are the default ground for every metro. Vector freeways, water
  // and labels paint on top. Pass ?art=0 to fall back to the plain vector grid.
  const artOff = new URLSearchParams(location.search).get("art") === "0";
  const tiled = !artOff && paintLandUse(ctx, view, plan, w, h);
  if (tiled) {
    // Softly keep the Phoenix / LA / NYC painted cores so those three still feel specific,
    // without leaving empty bands around the 4:3 plate.
    // Painted cores are refreshed from the same tile set; no old-plate overlay.
  } else if (view.mercator) {
    ctx.fillStyle = "#f4f0e8";
    ctx.fillRect(0, 0, w, h);
    mileBasemap(ctx, view, plan, w, h);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#f3ead6");
    g.addColorStop(1, "#c9b48a");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    cityFabric(ctx, w, h, plan.ang || 0);
  }
  if (!view.mercator) hills(ctx, w, h, plan.hills);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Real geography is baked for one frame. Anything outside it (coast scraps, road tails)
  // is cut at the frame edge instead of floating in the margin.
  const clipToFrame = () => {
    if (!view.mercator) return;
    const a = locate(view, 0, view.fh, w, h);
    const b = locate(view, view.fw, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    ctx.clip();
  };
  const unclip = () => { if (view.mercator) ctx.restore(); };
  if (view.mercator) {
    // Test hook: does the baked frame cover the whole canvas (no empty bands)?
    const a = locate(view, 0, view.fh, w, h);
    const b = locate(view, view.fw, 0, w, h);
    plan._covers = a[0] <= 0.5 && a[1] <= 0.5 && b[0] >= w - 0.5 && b[1] >= h - 0.5;
  }
  clipToFrame();
  if (plan.parks && plan.parks.length) {
    // Large named parks (Central Park, Prospect Park, Griffith Park...) from OSM.
    ctx.beginPath();
    for (const ring of plan.parks) {
      ring.forEach((pt, i) => {
        const p = ptLoc(view, pt, w, h);
        if (i === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      });
      ctx.closePath();
    }
    ctx.fillStyle = "rgba(140, 183, 112, 0.28)";
    ctx.fill();
    ctx.strokeStyle = "rgba(76, 120, 66, 0.7)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (plan.wpoly && plan.wpoly.length) {
    // Baked OSM water as real polygons: sea, bays, and rivers wide enough to matter.
    ctx.beginPath();
    for (const poly of plan.wpoly) {
      for (const ring of poly) {
        ring.forEach((pt, i) => {
          const p = ptLoc(view, pt, w, h);
          if (i === 0) ctx.moveTo(p[0], p[1]);
          else ctx.lineTo(p[0], p[1]);
        });
        ctx.closePath();
      }
    }
    ctx.fillStyle = "#9ccbdc";
    ctx.fill("evenodd");
    ctx.strokeStyle = "rgba(26, 111, 134, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.strokeStyle = "#1a6f86";
  ctx.lineWidth = 6;
  for (const line of plan.water || []) strokeChain(ctx, view, w, h, line);
  ctx.strokeStyle = "#1493b0";
  ctx.lineWidth = 8;
  for (const line of plan.coast || []) strokeChain(ctx, view, w, h, line);
  unclip();
  const centers = plan.districts.map((d) => locate(view, d.cx, d.cy, w, h));
  const vals = plan.districts.map((d) => valueOf(d, lens));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  plan.districts.forEach((d, i) => {
    let gap = Math.min(w, h) * 0.18;
    centers.forEach((c, j) => {
      if (i === j) return;
      gap = Math.min(gap, Math.hypot(centers[i][0] - c[0], centers[i][1] - c[1]));
    });
    // Dense cores: circles shrink with their nearest neighbour (down to 20 px on phones) instead of piling up,
    // which left no room for names next to their own circle.
    const radius = Math.max(w < 600 ? 16 : 24, Math.min(64, gap * 0.30));
    d._r = radius;
    d._p = centers[i];
    const t = hi === lo ? 0.55 : (valueOf(d, lens) - lo) / (hi - lo);
    ctx.fillStyle = heatColor(lens, t);
    ctx.beginPath();
    ctx.arc(centers[i][0], centers[i][1], radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = d.id === focus ? "#00d4f5" : "rgba(30, 30, 36, 0.45)";
    ctx.lineWidth = d.id === focus ? 3 : 1;
    ctx.stroke();
  });
  const roads = (plan.roads || []).map(asRoad).filter((r) => r.pts && r.pts.length > 1);
  clipToFrame();
  // Casings first, then cores, arterials under freeways, so parallel or crossing roads join cleanly.
  const ordered = [...roads.filter((r) => r.k === "a"), ...roads.filter((r) => r.k !== "a")];
  for (const [kind, casing, core] of [["a", 4, 2.2], ["f", 9, 4.6]]) {
    const set = ordered.filter((r) => (r.k === "a") === (kind === "a"));
    ctx.strokeStyle = kind === "a" ? "rgba(30, 30, 36, 0.28)" : "rgba(30, 30, 36, 0.45)";
    ctx.lineWidth = casing;
    for (const road of set) strokeChain(ctx, view, w, h, road.pts);
    ctx.strokeStyle = kind === "a" ? "#6b5a3e" : "#e89a2e";
    ctx.lineWidth = core;
    for (const road of set) strokeChain(ctx, view, w, h, road.pts);
  }
  unclip();
  // r14: hand the drawn road network (logical px) to the traffic overlay.
  {
    const runs = [];
    for (const road of roads) {
      for (const run of subchains(road.pts, view.mercator ? 80000 : 150)) {
        const pts = run.map((pt) => ptLoc(view, pt, w, h));
        if (pts.some(([x, y]) => x > -40 && y > -40 && x < w + 40 && y < h + 40)) runs.push({ k: road.k === "a" ? "a" : "f", pts });
      }
    }
    const depots = (plan.depots || []).map((pin) => locate(view, pin.x, pin.y, w, h));
    plan._traffic = { key: `${plan.cityId}:${Math.round(w)}x${Math.round(h)}:${runs.length}:${depots.length}`, runs, depots };
  }
  const placed = [];
  ctx.textBaseline = "alphabetic";
  // 1. Markers first, so district names are placed around them and never under them.
  const markers = [];
  for (const lot of plan.lots) {
    const [x, y] = locate(view, lot.x, lot.y, w, h);
    ctx.fillStyle = "rgba(245, 240, 232, 0.85)";
    ctx.fillRect(x - 12, y - 8, 24, 16);
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = "rgba(245, 240, 232, 0.95)";
    ctx.lineWidth = 3.5;
    ctx.strokeRect(x - 12, y - 8, 24, 16);
    ctx.strokeStyle = "#0a7f99";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 12, y - 8, 24, 16);
    ctx.setLineDash([]);
    placed.push({ x: x - 13, y: y - 9, w: 26, h: 18 });
    markers.push({ text: "Open lot", x, y, r: 12 });
  }
  function stampMarker(img, x, y, size) {
    if (img && img.naturalWidth) {
      const h = size * (img.naturalHeight / img.naturalWidth);
      ctx.drawImage(img, x - size / 2, y - h * 0.72, size, h);
      return { x: x - size / 2, y: y - h * 0.72, w: size, h };
    }
    return null;
  }
  for (const pin of plan.depots || []) {
    const [x, y] = locate(view, pin.x, pin.y, w, h);
    const box = stampMarker(artImage("markers", "zaps"), x, y, 22);
    if (!box) {
      // Fallback: Zaps red on a red demand circle vanished, so use a dark rim and a white keyline.
      ctx.fillStyle = "#1e1e24";
      ctx.fillRect(x - 10, y - 10, 20, 20);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x - 8.5, y - 8.5, 17, 17);
      ctx.fillStyle = "#e63225";
      ctx.fillRect(x - 7, y - 7, 14, 14);
      placed.push({ x: x - 11, y: y - 11, w: 22, h: 22 });
    } else placed.push(box);
    markers.push({ text: pin.name === "Downtown" ? "Zaps station" : `Zaps · ${pin.name}`, x, y, r: 9 });
  }
  if (plan.rival) {
    const [x, y] = locate(view, plan.rival.x, plan.rival.y, w, h);
    const box = stampMarker(artImage("markers", "rival"), x, y, 20);
    if (!box) {
      ctx.fillStyle = plan.rival.color;
      ctx.fillRect(x - 7, y - 7, 14, 14);
      ctx.strokeStyle = "#1e1e24";
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 7, y - 7, 14, 14);
      placed.push({ x: x - 8, y: y - 8, w: 16, h: 16 });
    } else placed.push(box);
    markers.push({ text: `${plan.rival.name} · locked`, x, y, r: 9 });
  }
  // Keep every district centre clear, so a name never sits on a neighbour's circle and reads as its label.
  plan.districts.forEach((d) => placed.push({ x: d._p[0] - 9, y: d._p[1] - 9, w: 18, h: 18 }));
  // 2. District names, most important first (Zaps depots, then the biggest demand).
  const order = plan.districts.map((d, i) => i).sort((a, b) => {
    const da = plan.depots?.some((p) => p.district === plan.districts[a].id) ? 1 : 0;
    const db = plan.depots?.some((p) => p.district === plan.districts[b].id) ? 1 : 0;
    return db - da || valueOf(plan.districts[b], lens) - valueOf(plan.districts[a], lens);
  });
  let rank = 0;
  for (const i of order) {
    const d = plan.districts[i];
    const stat = lens === "av" ? `${d.av.toLocaleString("en-US")} AV/day`
      : lens === "headroom" ? `${d.headroom} MW est.`
        : `${d.cars.toLocaleString("en-US")} cars/day`;
    const isDepot = plan.depots?.some((p) => p.district === d.id);
    const modest = w < 600 && rank >= 3 && !isDepot;
    rank += 1;
    placeName(ctx, d.name, stat, d._p[0], d._p[1], d._r, w, h, placed, { modest, dropStat: modest });
  }
  // 3. Marker captions: only when a clear gap exists (the dashed lot box is enough without "Open lot" on a name).
  ctx.font = "700 12px \"Barlow Condensed\", sans-serif";
  for (const m of markers) {
    if (m.text === "Open lot" && w < 720) continue; // phones: the dashed pad is the lot; skip the colliding caption
    const tw = ctx.measureText(m.text).width + 4;
    const pad = m.text === "Open lot" ? 8 : 0;
    const spots = [
      [m.x - tw / 2, m.y + m.r + 14], [m.x - tw / 2, m.y - m.r - 4],
      [m.x + m.r + 4, m.y + 4], [m.x - m.r - 4 - tw, m.y + 4],
      [m.x - tw / 2, m.y + m.r + 28], [m.x + m.r + 4, m.y + 20],
    ];
    let pick = null;
    for (const [x, y] of spots) {
      const box = { x, y: y - 12, w: tw, h: 16 };
      const padded = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
      if (box.x < 2 || box.y < 2 || box.x + box.w > w - 2 || box.y + box.h > h - 2) continue;
      const cost = placed.reduce((sum, p) => sum + areaOverlap(p, padded), 0);
      if (!pick || cost < pick.cost) pick = { cost, x, y, box };
      if (cost === 0) break;
    }
    if (!pick || pick.cost > 0) continue;
    placed.push(pick.box);
    ink(ctx, m.text, pick.x, pick.y);
  }
  // 4. Route shields sit on their own route, away from every other route and from labels.
  const runsOf = (road) => subchains(road.pts, view.mercator ? 80000 : 150).map((run) => run.map((pt) => ptLoc(view, pt, w, h)));
  // Every drawn road counts for clearance (unlabelled tollways too), only numbered routes get shields.
  const screenRoads = roads.map((road, idx) => ({ ref: road.ref || `#${idx}`, runs: runsOf(road), named: !!road.ref }));
  const sepFrom = (x, y, ref) => {
    let best = 1e9;
    for (const sr of screenRoads) {
      if (sr.ref === ref) continue;
      for (const run of sr.runs) {
        for (let i = 1; i < run.length; i++) best = Math.min(best, segDist(x, y, run[i - 1], run[i]));
      }
    }
    return best;
  };
  const byRef = new Map();
  for (const sr of screenRoads) {
    if (!sr.named) continue;
    for (const run of sr.runs) {
      let len = 0;
      for (let i = 1; i < run.length; i++) len += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
      const prev = byRef.get(sr.ref);
      if (len >= 48 && (!prev || len > prev.len)) byRef.set(sr.ref, { run, len });
    }
  }
  for (const [ref, { run }] of byRef) {
    const spots = [];
    for (let i = 1; i < run.length; i++) {
      const [ax, ay] = run[i - 1];
      const [bx, by] = run[i];
      const seg = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.floor(seg / 14));
      for (let k = 0; k < n; k++) {
        const x = ax + ((bx - ax) * k) / n;
        const y = ay + ((by - ay) * k) / n;
        if (x < 24 || y < 14 || x > w - 24 || y > h - 14) continue;
        if (centers.some((c, j) => Math.hypot(x - c[0], y - c[1]) < plan.districts[j]._r + 8)) continue;
        spots.push({ x, y, sep: sepFrom(x, y, ref), d: Math.hypot(x - w / 2, y - h / 2) });
      }
    }
    // Clear of other routes first (at least 22px), then closest to the middle of the map.
    spots.sort((a, b) => (Math.min(b.sep, 22) - Math.min(a.sep, 22)) || (a.d - b.d));
    for (const spot of spots) {
      if (shieldAt(ctx, ref, spot.x, spot.y, placed, w, h)) break;
    }
  }
  if (opts.ticks && view.mercator) drawTicks(ctx, view, w, h);
  legend(ctx, lens || "demand", w, h);
}

export function hitDistrict(plan, w, h, px, py, focus) {
  const view = viewFor(plan, focus);
  const near = (u, v, r) => {
    const [x, y] = locate(view, u, v, w, h);
    return Math.hypot(px - x, py - y) < r;
  };
  for (const pin of plan.depots || []) {
    if (near(pin.x, pin.y, 16)) return { kind: "depot", id: pin.id };
  }
  if (plan.rival && near(plan.rival.x, plan.rival.y, 16)) return { kind: "rival" };
  for (const lot of plan.lots) if (near(lot.x, lot.y, 18)) return { kind: "lot", lot };
  let best = null;
  let bestD = 1e9;
  for (const d of plan.districts) {
    const [x, y] = locate(view, d.cx, d.cy, w, h);
    const dist = Math.hypot(px - x, py - y);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  if (best && bestD < Math.min(w, h) * 0.18) return { kind: "district", district: best };
  return null;
}
