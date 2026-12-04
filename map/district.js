// A clickable district map for one metro. Names are generic. No company marks.
import { forecast } from "./charge.js";

const NAMES = ["Harbor", "Midtown", "North End", "West Side", "Civic Center", "Riverside", "University", "Airport"];

function hashStr(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function unit(seed) {
  const n = Math.imul(seed ^ (seed >>> 16), 2246822519);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967295;
}

export function cityPlan(city, site) {
  const f = city.forecast || forecast(city);
  const seed = hashStr(city.id || city.name);
  const pinned = ["Civic Center", "Harbor", "Midtown"];
  const rest = NAMES.filter((n) => !pinned.includes(n)).sort((a, b) => hashStr(seed + a) - hashStr(seed + b)).slice(0, 3);
  const order = [...pinned, ...rest];
  const weights = order.map((_, i) => 0.55 + unit(seed + i * 17) * 0.9);
  const sum = weights.reduce((a, b) => a + b, 0);
  const cols = 3;
  const rows = 2;
  const districts = order.map((name, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const jitter = (unit(seed + i * 9) - 0.5) * 0.04;
    const share = weights[i] / sum;
    const cars = Math.round(f.cars * share);
    const av = Math.round(f.av * share);
    const raw = 1.2 + unit(seed + i * 3) * 4 - Math.min(3.2, f.mw * share * 0.05);
    const headroom = Math.round(Math.max(0.2, raw) * 10) / 10;
    return {
      id: name.toLowerCase().replace(/\s+/g, "-"),
      name,
      col,
      row,
      x: 0.06 + col * 0.3 + jitter,
      y: 0.1 + row * 0.42 + jitter * 0.5,
      w: 0.26,
      h: 0.34,
      cars,
      av,
      headroom,
    };
  });
  const civic = districts.find((d) => d.id === "civic-center") || districts[0];
  const midtown = districts.find((d) => d.id === "midtown") || civic;
  const depot = site?.owner === 1 ? { district: civic.id, x: 0.5, y: 0.46 } : null;
  const rival = site?.owner > 1 ? { district: midtown.id, name: site.factionName || "Rival", color: site.color || "#e89a2e" } : null;
  const pinHost = depot ? civic : (rival ? midtown : null);
  if (depot) {
    depot.x = civic.x + civic.w * 0.42;
    depot.y = civic.y + civic.h * 0.48;
  }
  if (rival) {
    rival.x = midtown.x + midtown.w * 0.42;
    rival.y = midtown.y + midtown.h * 0.48;
  }
  const lots = [];
  if (!rival) districts.forEach((d, i) => {
    if (pinHost && d.id === pinHost.id) return;
    if (lots.length >= 4) return;
    if (unit(seed + i * 13) < 0.25 && lots.length >= 2) return;
    lots.push({
      id: `lot-${d.id}`,
      district: d.id,
      name: d.name,
      x: d.x + d.w * 0.62,
      y: d.y + d.h * 0.62,
    });
  });
  return { districts, lots, depot, rival, civic: civic.id };
}

function heatColor(lens, t) {
  const u = Math.max(0, Math.min(1, t));
  if (lens === "av") return `rgb(${28 + u * 36}, ${78 + u * 70}, ${128 + u * 50})`;
  if (lens === "headroom") {
    const r = Math.round(168 - u * 110);
    const g = Math.round(72 + u * 100);
    return `rgb(${r}, ${g}, 58)`;
  }
  return `rgb(${148 + u * 70}, ${78 + u * 36}, 32)`;
}

function valueOf(d, lens) {
  if (lens === "av") return d.av;
  if (lens === "headroom") return d.headroom;
  return d.cars;
}

export function drawDistrict(ctx, w, h, plan, lens, focus) {
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#1c3f2a");
  g.addColorStop(1, "#c4b07a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(245, 240, 232, 0.45)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w * 0.04, h * 0.48);
  ctx.lineTo(w * 0.96, h * 0.48);
  ctx.stroke();
  for (const t of [0.34, 0.64]) {
    ctx.beginPath();
    ctx.moveTo(w * t, h * 0.06);
    ctx.lineTo(w * t, h * 0.94);
    ctx.stroke();
  }
  const vals = plan.districts.map((d) => valueOf(d, lens));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  for (const d of plan.districts) {
    const t = hi === lo ? 0.5 : (valueOf(d, lens) - lo) / (hi - lo);
    ctx.fillStyle = heatColor(lens, t);
    ctx.strokeStyle = d.id === focus ? "#00d4f5" : "rgba(30, 30, 36, 0.55)";
    ctx.lineWidth = d.id === focus ? 4 : 2;
    const x = d.x * w;
    const y = d.y * h;
    ctx.fillRect(x, y, d.w * w, d.h * h);
    ctx.strokeRect(x, y, d.w * w, d.h * h);
    ctx.fillStyle = "#1e1e24";
    ctx.font = "600 16px Palatino, Georgia, serif";
    ctx.fillText(d.name, x + 10, y + 24);
    ctx.font = "13px sans-serif";
    ctx.fillStyle = "#1e1e24";
    const label = lens === "av" ? `${d.av.toLocaleString("en-US")} AV/day`
      : lens === "headroom" ? `${d.headroom} MW est.`
        : `${d.cars.toLocaleString("en-US")} cars/day`;
    ctx.fillText(label, x + 10, y + 44);
  }
  for (const lot of plan.lots) {
    const x = lot.x * w;
    const y = lot.y * h;
    ctx.strokeStyle = "#00d4f5";
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x - 16, y - 12, 32, 24);
    ctx.setLineDash([]);
    ctx.font = "600 11px sans-serif";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#1e1e24";
    ctx.strokeText("Open lot", x - 22, y + 32);
    ctx.fillStyle = "#f5f0e8";
    ctx.fillText("Open lot", x - 22, y + 32);
  }
  if (plan.depot) {
    const x = plan.depot.x * w;
    const y = plan.depot.y * h;
    ctx.fillStyle = "#e63225";
    ctx.fillRect(x - 10, y - 10, 20, 20);
    ctx.font = "700 12px sans-serif";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#1e1e24";
    ctx.strokeText("Zaps station", x + 14, y + 4);
    ctx.fillStyle = "#f5f0e8";
    ctx.fillText("Zaps station", x + 14, y + 4);
  }
  if (plan.rival) {
    const x = plan.rival.x * w;
    const y = plan.rival.y * h;
    ctx.fillStyle = plan.rival.color;
    ctx.fillRect(x - 10, y - 10, 20, 20);
    ctx.strokeStyle = "#1e1e24";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 10, y - 10, 20, 20);
    ctx.font = "700 12px sans-serif";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#1e1e24";
    const tag = `${plan.rival.name} · locked`;
    ctx.strokeText(tag, x + 14, y + 4);
    ctx.fillStyle = "#f5f0e8";
    ctx.fillText(tag, x + 14, y + 4);
  }
}

export function hitDistrict(plan, w, h, px, py) {
  const x = px / w;
  const y = py / h;
  if (plan.depot) {
    const dx = plan.depot.x * w;
    const dy = plan.depot.y * h;
    if (Math.abs(px - dx) < 18 && Math.abs(py - dy) < 18) return { kind: "depot" };
  }
  if (plan.rival) {
    const rx = plan.rival.x * w;
    const ry = plan.rival.y * h;
    if (Math.abs(px - rx) < 18 && Math.abs(py - ry) < 18) return { kind: "rival" };
  }
  for (const lot of plan.lots) {
    const lx = lot.x * w;
    const ly = lot.y * h;
    if (Math.abs(px - lx) < 22 && Math.abs(py - ly) < 20) return { kind: "lot", lot };
  }
  for (const d of plan.districts) {
    if (x >= d.x && x <= d.x + d.w && y >= d.y && y <= d.y + d.h) return { kind: "district", district: d };
  }
  return null;
}
