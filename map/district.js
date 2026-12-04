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

export function cityPlan(city, site, layout) {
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
  const depot = site?.owner === 1 ? {
    district: downtown.id,
    x: downtown.cx,
    y: downtown.cy,
  } : null;
  const rival = site?.owner > 1 ? {
    district: rivalHost.id,
    name: site.factionName || "Rival",
    color: site.color || "#e89a2e",
    x: rivalHost.cx,
    y: rivalHost.cy,
  } : null;
  const lots = [];
  if (!rival) {
    for (const d of districts) {
      if (depot && d.id === depot.district) continue;
      if (lots.length >= 4) break;
      lots.push({
        id: `lot-${d.id}`,
        district: d.id,
        name: d.name,
        x: Math.min(0.94, d.cx + 0.06),
        y: Math.min(0.92, d.cy + 0.05),
      });
    }
  }
  return {
    districts,
    lots,
    depot,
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

function poly(ctx, w, h, pts) {
  if (!pts || pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0] / 1000 * w, pts[0][1] / 1000 * h);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] / 1000 * w, pts[i][1] / 1000 * h);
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

export function drawDistrict(ctx, w, h, plan, lens, focus) {
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#efe6d4");
  g.addColorStop(1, "#cbb892");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  streetGrid(ctx, w, h, plan.ang || 0);
  hills(ctx, w, h, plan.hills);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#1a6f86";
  ctx.lineWidth = 5;
  for (const line of plan.water || []) poly(ctx, w, h, line);
  ctx.strokeStyle = "#00a8c4";
  ctx.lineWidth = 7;
  for (const line of plan.coast || []) poly(ctx, w, h, line);
  const vals = plan.districts.map((d) => valueOf(d, lens));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  for (const d of plan.districts) {
    const t = hi === lo ? 0.5 : (valueOf(d, lens) - lo) / (hi - lo);
    ctx.fillStyle = heatColor(lens, t);
    ctx.beginPath();
    ctx.arc(d.cx * w, d.cy * h, Math.min(w, h) * 0.09, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "#1e1e24";
  ctx.lineWidth = 1.6;
  for (const road of plan.roads || []) if (road[0] === "a") poly(ctx, w, h, road[1]);
  ctx.strokeStyle = "#e89a2e";
  ctx.lineWidth = 4;
  for (const road of plan.roads || []) if (road[0] === "f") poly(ctx, w, h, road[1]);
  ctx.textBaseline = "alphabetic";
  for (const d of plan.districts) {
    const x = d.cx * w;
    const y = d.cy * h;
    ctx.strokeStyle = d.id === focus ? "#00d4f5" : "rgba(30, 30, 36, 0.45)";
    ctx.lineWidth = d.id === focus ? 3 : 1;
    ctx.strokeRect(x - 6, y - 6, 12, 12);
    ctx.fillStyle = "#1e1e24";
    ctx.font = "600 15px Palatino, Georgia, serif";
    ctx.fillText(d.name, x + 14, y - 16);
    ctx.font = "12px sans-serif";
    const label = lens === "av" ? `${d.av.toLocaleString("en-US")} AV/day`
      : lens === "headroom" ? `${d.headroom} MW est.`
        : `${d.cars.toLocaleString("en-US")} cars/day`;
    ctx.fillText(label, x + 14, y + 2);
  }
  ctx.font = "600 11px sans-serif";
  for (const lot of plan.lots) {
    const x = lot.x * w;
    const y = lot.y * h;
    ctx.strokeStyle = "#00d4f5";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x - 14, y - 10, 28, 20);
    ctx.setLineDash([]);
    tag(ctx, "Open lot", x - 18, y + 28);
  }
  if (plan.depot) {
    const x = plan.depot.x * w;
    const y = plan.depot.y * h;
    ctx.fillStyle = "#e63225";
    ctx.fillRect(x - 9, y - 9, 18, 18);
    ctx.font = "700 12px sans-serif";
    tag(ctx, "Zaps station", x + 14, y + 20);
  }
  if (plan.rival) {
    const x = plan.rival.x * w;
    const y = plan.rival.y * h;
    ctx.fillStyle = plan.rival.color;
    ctx.fillRect(x - 9, y - 9, 18, 18);
    ctx.strokeStyle = "#1e1e24";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 9, y - 9, 18, 18);
    ctx.font = "700 12px sans-serif";
    tag(ctx, `${plan.rival.name} · locked`, x + 14, y + 4);
  }
}

export function hitDistrict(plan, w, h, px, py) {
  const near = (nx, ny, r) => Math.hypot(px - nx * w, py - ny * h) < r;
  if (plan.depot && near(plan.depot.x, plan.depot.y, 16)) return { kind: "depot" };
  if (plan.rival && near(plan.rival.x, plan.rival.y, 16)) return { kind: "rival" };
  for (const lot of plan.lots) if (near(lot.x, lot.y, 18)) return { kind: "lot", lot };
  let best = null;
  let bestD = 1e9;
  for (const d of plan.districts) {
    const dist = Math.hypot(px - d.cx * w, py - d.cy * h);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  if (best && bestD < Math.min(w, h) * 0.16) return { kind: "district", district: best };
  return null;
}
