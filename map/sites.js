// Empire depots drawn on the usaciv hex map. The hex painter lives in vendor/usaciv (MIT).
import { hexPath } from "../vendor/usaciv/js/render/map.js";

const FACTION_ID = { 1: "zaps", 2: "voltspan", 3: "gridhawk", 4: "arcway", 5: "rednode", 6: "ampfield" };

export function empireSites(getEmpire, pack) {
  let live = null;
  try { live = getEmpire?.() || null; } catch { live = null; }
  const cities = live?.cities?.() || [];
  const byId = new Map(cities.map((c) => [c.id, c]));
  const factions = new Map((pack.factions || []).map((f) => [f.id, f]));
  return (pack.sites || []).map((site) => {
    const g = byId.get(site.id);
    const owner = g ? g.owner || 0 : 0;
    const factionId = FACTION_ID[owner] || null;
    const faction = factionId ? factions.get(factionId) : null;
    let kits = { dc: 0, mcs: 0, bess: 0, lounge: 0, market: 0, hq: 0 };
    try { if (live?.kits) kits = { ...kits, ...live.kits(site.id) }; } catch { /* yard not ready */ }
    return {
      ...site,
      owner,
      factionId,
      factionName: faction?.name || (owner ? "Rival" : ""),
      color: faction?.color || "#E8D7A2",
      locked: !!(g && g.lockedRival) || site.role === "rival" || (owner > 1),
      kits,
    };
  });
}

function strokeCells(ctx, grid, w, cells, color, alpha, width) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  for (const cell of cells) {
    if (cell < 0 || w.water[cell]) continue;
    hexPath(ctx, grid, cell);
    ctx.fill();
  }
  ctx.globalAlpha = Math.min(1, alpha + 0.45);
  for (const cell of cells) {
    if (cell < 0 || w.water[cell]) continue;
    hexPath(ctx, grid, cell);
    ctx.stroke();
  }
  ctx.restore();
}

function kitGlyph(ctx, kind, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  if (kind === "dc") {
    ctx.fillStyle = "#E63225";
    ctx.fillRect(1, 3, s - 2, 3);
    ctx.fillStyle = "#F5F0E8";
    ctx.fillRect(3, 6, 2, s - 8);
    ctx.fillRect(s - 5, 6, 2, s - 8);
  } else if (kind === "mcs") {
    ctx.fillStyle = "#1A1C20";
    ctx.fillRect(1, 2, 2, s - 3);
    ctx.fillRect(s - 3, 2, 2, s - 3);
    ctx.fillRect(1, 2, s - 2, 3);
    ctx.fillStyle = "#F5C518";
    ctx.fillRect(s / 2 - 1, 5, 2, s - 8);
  } else if (kind === "bess") {
    ctx.fillStyle = "#F5F0E8";
    ctx.fillRect(1, 4, s - 2, s - 7);
    ctx.fillStyle = "#00D4F5";
    ctx.fillRect(3, 6, 2, 3);
    ctx.fillRect(s / 2 - 1, 6, 2, 3);
    ctx.fillRect(s - 5, 6, 2, 3);
  } else if (kind === "lounge") {
    ctx.fillStyle = "#E89A2E";
    ctx.fillRect(1, 3, s - 2, 3);
    ctx.fillStyle = "#F5F0E8";
    ctx.fillRect(2, 6, s - 4, s - 8);
  } else if (kind === "market") {
    ctx.fillStyle = "#E63225";
    ctx.beginPath();
    ctx.moveTo(1, 5);
    ctx.lineTo(s / 2, 2);
    ctx.lineTo(s - 1, 5);
    ctx.lineTo(s - 3, 8);
    ctx.lineTo(3, 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#F5F0E8";
    ctx.fillRect(3, 8, s - 6, s - 10);
  }
  ctx.restore();
}

export function createEmpireLayer(getEmpire, pack) {
  const cache = { list: [], key: "" };
  const read = () => {
    const list = empireSites(getEmpire, pack);
    const key = list.map((s) => `${s.id}:${s.owner}:${s.kits.dc},${s.kits.mcs},${s.kits.bess},${s.kits.lounge},${s.kits.market}`).join("|");
    if (key !== cache.key) { cache.key = key; cache.list = list; }
    return cache.list;
  };
  return {
    id: "empire-sites",
    z: 64,
    sig() { read(); return cache.key; },
    draw(ctx, vp, w, o) {
      const list = read();
      const { grid } = w;
      const width = Math.max(1.4 / (o.s || 1), grid.R * 0.045);
      for (const site of list) {
        const city = w.cityByCell.get(site.cell);
        const cells = new Set([site.cell]);
        if (site.owner && city?.footprint) for (const c of city.footprint) cells.add(c);
        const owned = site.owner > 0;
        strokeCells(ctx, grid, w, cells, site.color, owned ? 0.28 : 0.12, width);
      }
      if (o.Rpx < 8) return;
      o.screen();
      const gw = 12;
      for (const site of list) {
        const marks = ["dc", "mcs", "bess", "lounge", "market"].filter((k) => site.kits[k] > 0);
        if (!marks.length) continue;
        const [sx, sy] = o.toScreen(grid.cx(site.cell), grid.cy(site.cell) + grid.R * 0.78);
        let x = sx - (marks.length * (gw + 2) - 2) / 2;
        for (const kind of marks) {
          kitGlyph(ctx, kind, x, sy, gw);
          x += gw + 2;
        }
      }
    },
  };
}
