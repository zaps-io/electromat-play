// Stylized district map. Geometry is baked from OpenStreetMap and simplified.
// Map data (c) OpenStreetMap contributors. No business names, no map tiles.
import { forecast } from "./charge.js";
import { artImage } from "./art-slots.js";

const PHOENIX_ID = "38060";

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
  const weights = areas.map((_, i) => 0.55 + unit(seed + i * 17) * 0.9);
  const sum = weights.reduce((a, b) => a + b, 0);
  const districts = areas.map((area, i) => {
    const share = weights[i] / sum;
    const nx = merc ? area.x : area.x / 1000;
    const ny = merc ? area.y : area.y / 1000;
    const raw = 1.1 + unit(seed + i * 3) * 3.6 - Math.min(2.8, f.mw * share * 0.05);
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
    coast: layout?.coast || [],
    ang: merc ? 0 : (layout?.ang || 0),
    hills: merc ? "" : (layout?.hills || ""),
    proj: merc ? "mercator" : "",
    frame: layout?.frame || null,
    bounds: layout?.bounds || null,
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
    return { mercator: true, fw: plan.frame[0], fh: plan.frame[1], bounds: plan.bounds };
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
    const scale = Math.min(w / view.fw, h / view.fh);
    const ox = (w - view.fw * scale) / 2;
    const oy = (h - view.fh * scale) / 2;
    return [ox + u * scale, oy + (view.fh - v) * scale];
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

function placeName(ctx, name, stat, cx, cy, radius, w, h, placed) {
  const dirs = [[1, -1], [1, 0.2], [1, 1], [-1, -1], [-1, 0.2], [-1, 1], [0, -1], [0, 1.15]];
  for (const size of [14, 12, 11]) {
    ctx.font = `600 ${size}px Palatino, Georgia, serif`;
    const nw = ctx.measureText(name).width;
    ctx.font = "12px \"Barlow Condensed\", sans-serif";
    const sw = ctx.measureText(stat).width;
    const bw = Math.max(nw, sw) + 4;
    const bh = size + 16;
    for (const [sx, sy] of dirs) {
      const x = sx === 0 ? cx - bw / 2 : sx > 0 ? cx + radius + 6 : cx - radius - 6 - bw;
      const y = cy + sy * (radius * 0.72 + 8) - bh / 2;
      const box = { x, y, w: bw, h: bh };
      if (box.x < 2 || box.y < 2 || box.x + box.w > w - 2 || box.y + box.h > h - 2) continue;
      if (placed.some((p) => overlaps(p, box))) continue;
      placed.push(box);
      if (Math.hypot(x + bw / 2 - cx, y + bh / 2 - cy) > radius + 10) {
        ctx.strokeStyle = "rgba(30, 30, 36, 0.55)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(x + bw / 2, y + 4);
        ctx.stroke();
      }
      ctx.font = `600 ${size}px Palatino, Georgia, serif`;
      ink(ctx, name, x, y + size);
      ctx.font = "12px \"Barlow Condensed\", sans-serif";
      ink(ctx, stat, x, y + size + 13);
      return;
    }
  }
  ctx.font = "600 11px Palatino, Georgia, serif";
  ink(ctx, name, cx - ctx.measureText(name).width / 2, cy + 3);
  ctx.font = "11px \"Barlow Condensed\", sans-serif";
  ink(ctx, stat, cx - ctx.measureText(stat).width / 2, cy + 16);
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
    for (let j = 0; j < ys.length - 1; j++) {
      if (((i + j) & 1) === 0) continue;
      const a = locate(view, xs[i], ys[j], w, h);
      const b = locate(view, xs[i + 1], ys[j + 1], w, h);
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

export function drawDistrict(ctx, w, h, plan, lens, focus, opts = {}) {
  const view = viewFor(plan);
  ctx.clearRect(0, 0, w, h);
  // The generated ground texture is Phoenix only. Other metros keep the vector base.
  const base = plan.cityId === PHOENIX_ID ? artImage("districtBase") : null;
  if (base) {
    // Cover-fit so the texture is never stretched. Freeways, water and labels are drawn on top.
    const s = Math.max(w / base.naturalWidth, h / base.naturalHeight);
    const dw = base.naturalWidth * s;
    const dh = base.naturalHeight * s;
    ctx.drawImage(base, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.fillStyle = "rgba(245,240,232,0.16)"; // light veil keeps labels readable
    ctx.fillRect(0, 0, w, h);
  }
  else if (view.mercator) {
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
  ctx.strokeStyle = "#1a6f86";
  ctx.lineWidth = 6;
  for (const line of plan.water || []) strokeChain(ctx, view, w, h, line);
  ctx.strokeStyle = "#1493b0";
  ctx.lineWidth = 8;
  for (const line of plan.coast || []) strokeChain(ctx, view, w, h, line);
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
    const radius = Math.max(26, Math.min(64, gap * 0.34));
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
  for (const road of roads) {
    ctx.strokeStyle = road.k === "a" ? "rgba(30, 30, 36, 0.28)" : "rgba(30, 30, 36, 0.45)";
    ctx.lineWidth = road.k === "a" ? 4 : 9;
    strokeChain(ctx, view, w, h, road.pts);
    ctx.strokeStyle = road.k === "a" ? "#6b5a3e" : "#e89a2e";
    ctx.lineWidth = road.k === "a" ? 2.2 : 4.6;
    strokeChain(ctx, view, w, h, road.pts);
  }
  const placed = [];
  ctx.textBaseline = "alphabetic";
  for (const d of plan.districts) {
    const stat = lens === "av" ? `${d.av.toLocaleString("en-US")} AV/day`
      : lens === "headroom" ? `${d.headroom} MW est.`
        : `${d.cars.toLocaleString("en-US")} cars/day`;
    placeName(ctx, d.name, stat, d._p[0], d._p[1], d._r, w, h, placed);
  }
  for (const lot of plan.lots) {
    const [x, y] = locate(view, lot.x, lot.y, w, h);
    ctx.strokeStyle = "#00d4f5";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x - 12, y - 8, 24, 16);
    ctx.setLineDash([]);
    ctx.font = "700 12px \"Barlow Condensed\", sans-serif";
    forcedLabel(ctx, "Open lot", x - 24, y + 26, placed);
  }
  for (const pin of plan.depots || []) {
    const [x, y] = locate(view, pin.x, pin.y, w, h);
    ctx.fillStyle = "#e63225";
    ctx.fillRect(x - 7, y - 7, 14, 14);
    ctx.font = "700 12px \"Barlow Condensed\", sans-serif";
    forcedLabel(ctx, pin.name === "Downtown" ? "Zaps station" : `Zaps · ${pin.name}`, x + 12, y + 18, placed);
  }
  if (plan.rival) {
    const [x, y] = locate(view, plan.rival.x, plan.rival.y, w, h);
    ctx.fillStyle = plan.rival.color;
    ctx.fillRect(x - 7, y - 7, 14, 14);
    ctx.strokeStyle = "#1e1e24";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 7, y - 7, 14, 14);
    ctx.font = "700 12px \"Barlow Condensed\", sans-serif";
    forcedLabel(ctx, `${plan.rival.name} · locked`, x + 12, y + 18, placed);
  }
  const byRef = new Map();
  for (const road of roads) {
    if (!road.ref) continue;
    const len = screenLen(view, road.pts, w, h);
    if (len < 48) continue;
    const prev = byRef.get(road.ref);
    if (!prev || len > prev.len) byRef.set(road.ref, { road, len });
  }
  for (const [ref, { road }] of byRef) {
    const run = subchains(road.pts, view.mercator ? 80000 : 150)
      .sort((a, b) => screenLen(view, b, w, h) - screenLen(view, a, w, h))[0];
    const candidates = [];
    const step = Math.max(1, Math.floor(run.length / 28));
    for (let i = 0; i < run.length; i += step) {
      const [x, y] = ptLoc(view, run[i], w, h);
      if (x < 10 || y < 10 || x > w - 10 || y > h - 10) continue;
      if (centers.some((c, k) => Math.hypot(x - c[0], y - c[1]) < plan.districts[k]._r + 26)) continue;
      candidates.push({ x, y, d: Math.hypot(x - w / 2, y - h / 2) });
    }
    candidates.sort((a, b) => a.d - b.d);
    for (const spot of candidates) {
      if (shieldAt(ctx, ref, spot.x, spot.y - 14, placed, w, h)) break;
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
