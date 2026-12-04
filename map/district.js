// Stylized district map. Geometry is baked from OpenStreetMap and simplified.
// Map data (c) OpenStreetMap contributors. No business names, no map tiles.
import { forecast } from "./charge.js";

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
    const nx = area.x / 1000;
    const ny = area.y / 1000;
    const raw = 1.1 + unit(seed + i * 3) * 3.6 - Math.min(2.8, f.mw * share * 0.05);
    return {
      id: area.id || slug(area.n),
      name: area.n,
      x: Math.max(0.02, nx - 0.09),
      y: Math.max(0.02, ny - 0.07),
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
        x: Math.min(0.92, d.cx + 0.045),
        y: Math.min(0.9, d.cy + 0.04),
      });
    }
  }
  return {
    districts,
    lots,
    depot,
    depots,
    rival,
    civic: downtown.id,
    roads: layout?.roads || [],
    water: layout?.water || [],
    coast: layout?.coast || [],
    ang: layout?.ang || 0,
    hills: layout?.hills || "",
  };
}

function heatColor(lens, t) {
  const u = Math.max(0, Math.min(1, t));
  if (lens === "av") return `rgba(${36 + u * 30}, ${110 + u * 60}, ${170 + u * 40}, 0.55)`;
  if (lens === "headroom") {
    const r = Math.round(168 - u * 90);
    const g = Math.round(90 + u * 80);
    return `rgba(${r}, ${g}, 64, 0.5)`;
  }
  return `rgba(${176 + u * 50}, ${96 + u * 24}, 36, 0.5)`;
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

function proj(view, u, v, w, h) {
  const nx = (u - view.minx) / Math.max(0.08, view.maxx - view.minx);
  const ny = (v - view.miny) / Math.max(0.08, view.maxy - view.miny);
  return [nx * w, ny * h];
}

function poly(ctx, view, w, h, pts) {
  if (!pts || pts.length < 2) return;
  ctx.beginPath();
  const p0 = proj(view, pts[0][0] / 1000, pts[0][1] / 1000, w, h);
  ctx.moveTo(p0[0], p0[1]);
  for (let i = 1; i < pts.length; i++) {
    const p = proj(view, pts[i][0] / 1000, pts[i][1] / 1000, w, h);
    ctx.lineTo(p[0], p[1]);
  }
  ctx.stroke();
}

function streetGrid(ctx, w, h, ang) {
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(ang || 0);
  ctx.strokeStyle = "rgba(30, 30, 36, 0.16)";
  ctx.lineWidth = 1;
  const span = Math.hypot(w, h);
  for (let i = -8; i <= 8; i++) {
    const o = i * span * 0.055;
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
  else if (side === "s") ctx.fillText(label, 16, h - 16);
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

function placeLabel(ctx, text, anchorX, anchorY, w, h, placed, font) {
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const boxH = 16;
  const tries = [
    [12, -18], [12, 14], [-tw - 14, -18], [-tw - 14, 14], [12, -34], [-tw - 14, -34],
  ];
  for (const [dx, dy] of tries) {
    const box = { x: anchorX + dx, y: anchorY + dy - 12, w: tw + 4, h: boxH };
    if (box.x < 4 || box.y < 4 || box.x + box.w > w - 4 || box.y + box.h > h - 4) continue;
    if (placed.some((p) => overlaps(p, box))) continue;
    placed.push(box);
    if (Math.hypot(dx, dy) > 22) {
      ctx.strokeStyle = "rgba(30, 30, 36, 0.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(box.x + (dx > 0 ? 0 : box.w), box.y + box.h / 2);
      ctx.stroke();
    }
    ctx.fillStyle = "#1e1e24";
    ctx.fillText(text, box.x, box.y + 12);
    return box;
  }
  return null;
}

function shield(ctx, text, x, y, placed, w, h) {
  ctx.font = "700 11px sans-serif";
  const tw = ctx.measureText(text).width + 10;
  const box = { x: x - tw / 2, y: y - 8, w: tw, h: 16 };
  if (box.x < 2 || box.y < 2 || box.x + box.w > w - 2 || box.y + box.h > h - 2) return;
  if (placed.some((p) => overlaps(p, box))) return;
  placed.push(box);
  ctx.fillStyle = "#1e1e24";
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = "#e89a2e";
  ctx.lineWidth = 1;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.fillStyle = "#f5f0e8";
  ctx.fillText(text, box.x + 5, box.y + 12);
}

export function drawDistrict(ctx, w, h, plan, lens, focus) {
  const view = viewFor(plan, focus);
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#efe6d4");
  g.addColorStop(1, "#cbb892");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  if ((plan.roads || []).length < 2) {
    ctx.save();
    ctx.globalAlpha = 0.9;
    streetGrid(ctx, w, h, plan.ang || 0);
    ctx.restore();
  } else streetGrid(ctx, w, h, plan.ang || 0);
  hills(ctx, w, h, plan.hills);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#1a6f86";
  ctx.lineWidth = 5;
  for (const line of plan.water || []) poly(ctx, view, w, h, line);
  ctx.strokeStyle = "#00a8c4";
  ctx.lineWidth = 7;
  for (const line of plan.coast || []) poly(ctx, view, w, h, line);
  const centers = plan.districts.map((d) => proj(view, d.cx, d.cy, w, h));
  const vals = plan.districts.map((d) => valueOf(d, lens));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  plan.districts.forEach((d, i) => {
    let gap = Math.min(w, h) * 0.16;
    centers.forEach((c, j) => {
      if (i === j) return;
      gap = Math.min(gap, Math.hypot(centers[i][0] - c[0], centers[i][1] - c[1]));
    });
    const radius = Math.max(28, Math.min(78, gap * 0.36));
    d._r = radius;
    d._p = centers[i];
    const t = hi === lo ? 0.5 : (valueOf(d, lens) - lo) / (hi - lo);
    ctx.fillStyle = heatColor(lens, t);
    ctx.beginPath();
    ctx.arc(centers[i][0], centers[i][1], radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = d.id === focus ? "#00d4f5" : "rgba(30, 30, 36, 0.35)";
    ctx.lineWidth = d.id === focus ? 3 : 1;
    ctx.stroke();
  });
  ctx.strokeStyle = "#e89a2e";
  ctx.lineWidth = 4;
  const roads = (plan.roads || []).map(asRoad);
  for (const road of roads) poly(ctx, view, w, h, road.pts);
  const placed = plan.districts.map((d) => ({
    x: d._p[0] - d._r, y: d._p[1] - d._r, w: d._r * 2, h: d._r * 2,
  }));
  ctx.textBaseline = "alphabetic";
  for (const road of roads) {
    if (!road.ref || !road.pts || road.pts.length < 2) continue;
    const mid = road.pts[Math.floor(road.pts.length / 2)];
    const [x, y] = proj(view, mid[0] / 1000, mid[1] / 1000, w, h);
    shield(ctx, road.ref, x, y, placed, w, h);
  }
  for (const d of plan.districts) {
    const stat = lens === "av" ? `${d.av.toLocaleString("en-US")} AV/day`
      : lens === "headroom" ? `${d.headroom} MW est.`
        : `${d.cars.toLocaleString("en-US")} cars/day`;
    const named = placeLabel(ctx, d.name, d._p[0], d._p[1], w, h, placed, "600 15px Palatino, Georgia, serif");
    if (!named) {
      ctx.font = "600 12px Palatino, Georgia, serif";
      const tw = ctx.measureText(d.name).width;
      const box = { x: d._p[0] - tw / 2, y: d._p[1] + Math.min(18, d._r * 0.45), w: tw, h: 14 };
      if (box.x > 4 && box.x + box.w < w - 4 && !placed.some((p) => overlaps(p, box))) {
        placed.push(box);
        ctx.fillStyle = "#1e1e24";
        ctx.fillText(d.name, box.x, box.y + 12);
      }
    }
    placeLabel(ctx, stat, d._p[0], d._p[1] + 8, w, h, placed, "12px sans-serif");
  }
  ctx.font = "600 11px sans-serif";
  for (const lot of plan.lots) {
    const [x, y] = proj(view, lot.x, lot.y, w, h);
    ctx.strokeStyle = "#00d4f5";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x - 14, y - 10, 28, 20);
    ctx.setLineDash([]);
    placeLabel(ctx, "Open lot", x, y, w, h, placed, "600 11px sans-serif");
  }
  ctx.font = "700 12px sans-serif";
  for (const pin of plan.depots || []) {
    const [x, y] = proj(view, pin.x, pin.y, w, h);
    ctx.fillStyle = "#e63225";
    ctx.fillRect(x - 8, y - 8, 16, 16);
    placeLabel(ctx, pin.name === "Downtown" ? "Zaps station" : `Zaps · ${pin.name}`, x, y + 10, w, h, placed, "700 12px sans-serif");
  }
  if (plan.rival) {
    const [x, y] = proj(view, plan.rival.x, plan.rival.y, w, h);
    ctx.fillStyle = plan.rival.color;
    ctx.fillRect(x - 8, y - 8, 16, 16);
    ctx.strokeStyle = "#1e1e24";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 8, y - 8, 16, 16);
    placeLabel(ctx, `${plan.rival.name} · locked`, x, y + 10, w, h, placed, "700 12px sans-serif");
  }
}

export function hitDistrict(plan, w, h, px, py, focus) {
  const view = viewFor(plan, focus);
  const near = (u, v, r) => {
    const [x, y] = proj(view, u, v, w, h);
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
    const [x, y] = proj(view, d.cx, d.cy, w, h);
    const dist = Math.hypot(px - x, py - y);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  if (best && bestD < Math.min(w, h) * 0.18) return { kind: "district", district: best };
  return null;
}
