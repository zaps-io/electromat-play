// Rebuild Phoenix, Los Angeles, and New York district geometry from ordered
// OSM route relations, in one Web Mercator frame shared with the district
// centroids. Caches (not committed), from Overpass `out geom`:
//   /tmp/phx-route-geom.json  /tmp/la-route-geom.json  /tmp/nyc-route-geom.json
//   /tmp/phx-water.json       /tmp/la-water.json       /tmp/nyc-water.json
// Water polygons (LA coast, NYC rivers and bays) come from scripts/osm-water.py, which turns
// OSM natural=coastline and natural=water into polygons in lon/lat (committed in scripts/osm/).
// `node scripts/bake-routes.mjs --water-only` keeps the baked roads and only refreshes polygons.
// Map data (c) OpenStreetMap contributors.
import { readFileSync, writeFileSync, existsSync } from "fs";

const R = 6378137;
const RAD = Math.PI / 180;
const MILE = 1609.344;

function mx(lon) { return R * lon * RAD; }
function my(lat) {
  const s = Math.sin(lat * RAD);
  const c = Math.max(-0.9999, Math.min(0.9999, s));
  return R * Math.log((1 + c) / (1 - c)) / 2;
}
function ground(a, b) {
  const lat = (a[1] + b[1]) / 2;
  const dx = (a[0] - b[0]) * 111320 * Math.cos(lat * RAD);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
}
function dp(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0;
    let idx = -1;
    const ax = pts[a][0];
    const ay = pts[a][1];
    const abx = pts[b][0] - ax;
    const aby = pts[b][1] - ay;
    const ab2 = abx * abx + aby * aby || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * abx + (pts[i][1] - ay) * aby) / ab2));
      const d = Math.hypot(pts[i][0] - (ax + t * abx), pts[i][1] - (ay + t * aby));
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol && idx > a) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
function lengthM(pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return n;
}

function assemble(rel, ways, gapM) {
  const pieces = [];
  let chain = null;
  let cursor = null;
  for (const member of rel.members || []) {
    if (member.type !== "way") continue;
    const way = ways.get(member.ref);
    if (!way || !way.geometry || way.geometry.length < 2) continue;
    let coords = way.geometry.map((p) => [p.lon, p.lat]);
    if (!cursor) {
      chain = coords;
      cursor = coords[coords.length - 1];
      continue;
    }
    const ds = ground(cursor, coords[0]);
    const de = ground(cursor, coords[coords.length - 1]);
    if (Math.min(ds, de) > gapM) {
      if (chain.length > 1) pieces.push(chain);
      chain = coords;
      cursor = coords[coords.length - 1];
      continue;
    }
    if (de < ds) coords = coords.slice().reverse();
    chain = chain.concat(coords.slice(1));
    cursor = chain[chain.length - 1];
  }
  if (chain && chain.length > 1) pieces.push(chain);
  return pieces;
}

function joinEnds(a, endA, b, endB) {
  const aa = endA === 0 ? a.slice().reverse() : a.slice();
  const bb = endB === 1 ? b.slice().reverse() : b.slice();
  return aa.concat(bb.slice(1));
}

function stitchPieces(pieces, tolM) {
  let list = pieces.filter((p) => p.length > 1);
  for (let guard = 0; guard < 30 && list.length > 1; guard++) {
    let best = null;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        for (const endA of [0, 1]) {
          for (const endB of [0, 1]) {
            const pa = endA === 0 ? a[0] : a[a.length - 1];
            const pb = endB === 0 ? b[0] : b[b.length - 1];
            const d = ground(pa, pb);
            if (d > tolM) continue;
            if (!best || d < best.d) best = { i, j, endA, endB, d };
          }
        }
      }
    }
    if (!best) break;
    const merged = joinEnds(list[best.i], best.endA, list[best.j], best.endB);
    list = list.filter((_, k) => k !== best.i && k !== best.j);
    list.push(merged);
  }
  return list;
}

function shieldOf(tags) {
  const net = tags.network || "";
  const ref = String(tags.ref || "").trim();
  if (!ref || /historic|express/i.test(net)) return "";
  if (net === "US:AZ:Loop") return `Loop ${ref}`;
  if (net === "US:I") return `I-${ref}`;
  if (net === "US:US") return `US-${ref}`;
  if (net === "US:AZ") return `SR-${ref}`;
  return "";
}

function loadGeom(path) {
  if (!existsSync(path)) throw new Error(`missing ${path}`);
  const data = JSON.parse(readFileSync(path, "utf8"));
  const ways = new Map();
  const rels = [];
  for (const el of data.elements || []) {
    if (el.type === "way") ways.set(el.id, el);
    else if (el.type === "relation") rels.push(el);
  }
  return { ways, rels };
}

function routesFrom(path) {
  const { ways, rels } = loadGeom(path);
  const groups = new Map();
  for (const rel of rels) {
    const name = shieldOf(rel.tags || {});
    if (!name) continue;
    const pieces = stitchPieces(assemble(rel, ways, 180), 160);
    const total = pieces.reduce((n, p) => n + lengthM(p.map((c) => [mx(c[0]), my(c[1])])), 0);
    const prev = groups.get(name);
    if (!prev || total > prev.total) groups.set(name, { pieces, total });
  }
  const roads = [];
  for (const [ref, group] of groups) {
    for (const line of group.pieces) {
      if (lengthM(line.map((c) => [mx(c[0]), my(c[1])])) < 2500) continue;
      roads.push({ ref, k: "f", ll: line });
    }
  }
  return roads;
}

function watersFrom(path, names) {
  const { ways } = loadGeom(path);
  const buckets = new Map();
  for (const way of ways.values()) {
    const tags = way.tags || {};
    const name = tags.name || (tags.natural === "coastline" ? "coast" : "");
    if (!name) continue;
    if (names && !names.has(name)) continue;
    const coords = (way.geometry || []).map((p) => [p.lon, p.lat]);
    if (coords.length < 2) continue;
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name).push(coords);
  }
  const rivers = [];
  const coasts = [];
  for (const [name, lines] of buckets) {
    const pieces = stitchPieces(lines, 220)
      .map((line) => dp(line, 0.0004))
      .filter((line) => lengthM(line.map((c) => [mx(c[0]), my(c[1])])) > (name === "coast" ? 2500 : 1500))
      .sort((a, b) => lengthM(b.map((c) => [mx(c[0]), my(c[1])])) - lengthM(a.map((c) => [mx(c[0]), my(c[1])])));
    const keep = pieces.slice(0, name === "coast" ? 6 : 3);
    for (const line of keep) {
      if (name === "coast") coasts.push(line);
      else rivers.push(line);
    }
  }
  return { rivers, coasts };
}

function project(ll, west, south) {
  return [mx(ll[0]) - mx(west), my(ll[1]) - my(south)];
}

function clipMeters(pts, fw, fh) {
  const margin = 400;
  const out = [];
  let cur = [];
  for (const p of pts) {
    const inside = p[0] >= -margin && p[1] >= -margin && p[0] <= fw + margin && p[1] <= fh + margin;
    if (!inside) {
      if (cur.length > 1) out.push(cur);
      cur = [];
      continue;
    }
    const q = [Math.round(p[0]), Math.round(p[1])];
    const last = cur[cur.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) cur.push(q);
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

function nearestKm(lines, lon, lat) {
  let best = 1e9;
  for (const line of lines) {
    for (const p of line) {
      best = Math.min(best, ground(p, [lon, lat]));
    }
  }
  return best / 1000;
}

const METROS = [
  {
    id: "38060",
    routes: "/tmp/phx-route-geom.json",
    water: "/tmp/phx-water.json",
    rivers: new Set(["Salt River", "Gila River"]),
    box: [-112.58, 33.16, -111.52, 33.82],
    grid: [-112.074, 33.448],
    areas: [
      ["downtown", "Downtown", -112.074, 33.448, 0],
      ["glendale", "Glendale", -112.186, 33.538, 1],
      ["peoria", "Peoria", -112.237, 33.580, 7],
      ["scottsdale", "Scottsdale", -111.926, 33.494, 3],
      ["tempe", "Tempe", -111.940, 33.425, 2],
      ["mesa", "Mesa", -111.831, 33.415, 5],
      ["chandler", "Chandler", -111.841, 33.306, 4],
      ["avondale", "Avondale", -112.350, 33.436, 6],
      ["sky-harbor", "Sky Harbor area", -112.012, 33.434, 8],
    ],
  },
  {
    id: "31080",
    routes: "/tmp/la-route-geom.json",
    water: "/tmp/la-water.json",
    rivers: new Set(["Los Angeles River"]),
    waterPoly: "scripts/osm/la-water-poly.json",
    wet: [[-118.55, 34.0, 1], [-118.62, 33.95, 1], [-118.15, 33.72, 1], [-118.45, 34.02, 0], [-118.25, 34.05, 0], [-118.50, 34.08, 0]],
    box: [-118.70, 33.70, -117.70, 34.34],
    grid: [-118.247, 34.041],
    areas: [
      ["downtown", "Downtown", -118.247, 34.041],
      ["glendale", "Glendale", -118.255, 34.143],
      ["pasadena", "Pasadena", -118.145, 34.148],
      ["santa-monica", "Santa Monica", -118.491, 34.019],
      ["west-hollywood", "West Hollywood", -118.362, 34.090],
      ["mid-wilshire", "Mid-Wilshire", -118.338, 34.062],
      ["north-hollywood", "North Hollywood", -118.379, 34.187],
      ["north-long-beach", "North Long Beach", -118.189, 33.805],
    ],
  },
  {
    id: "35620",
    routes: "/tmp/nyc-route-geom.json",
    water: "/tmp/nyc-water.json",
    rivers: new Set([]),
    waterPoly: "scripts/osm/nyc-water-poly.json",
    wet: [[-74.015, 40.76, 1], [-74.04, 40.69, 1], [-73.88, 40.61, 1], [-74.08, 40.54, 1], [-73.9985, 40.7058, 1], [-73.9857, 40.7484, 0], [-73.9654, 40.7829, 0], [-74.1745, 40.6895, 0], [-74.1143, 40.6687, 0], [-73.94, 40.678, 0]],
    box: [-74.30, 40.52, -73.72, 40.94],
    grid: [-74.006, 40.713],
    areas: [
      ["downtown", "Downtown", -74.006, 40.713],
      ["brooklyn", "Brooklyn", -73.944, 40.678],
      ["bayonne", "Bayonne", -74.114, 40.669],
      ["newark", "Newark", -74.172, 40.736],
      ["passaic", "Passaic", -74.128, 40.857],
      ["elizabeth", "Elizabeth", -74.211, 40.664],
      ["weehawken", "Weehawken", -74.020, 40.770],
      ["fairview", "Fairview", -74.002, 40.812],
    ],
  },
];

function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inPoly(pt, poly) {
  if (!inRing(pt, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) if (inRing(pt, poly[i])) return false;
  return true;
}

/** Project osm-water.py output into the metro's Web Mercator frame (metres from the SW corner). */
function waterPolys(metro) {
  const [west, south] = metro.box;
  const doc = JSON.parse(readFileSync(new URL("../" + metro.waterPoly, import.meta.url), "utf8"));
  const toM = (p) => [mx(p[0]) - mx(west), my(p[1]) - my(south)];
  const round = (pts, tol) => dp(pts.map(toM), tol).map((p) => [Math.round(p[0]), Math.round(p[1])]);
  return {
    water: doc.polys.map((poly) => poly.map((ring) => round(ring, 25)).filter((ring) => ring.length > 3)),
    parks: (doc.parks || []).map((ring) => round(ring, 20)).filter((ring) => ring.length > 3),
  };
}

function build(metro) {
  const [west, south, east, north] = metro.box;
  const fw = mx(east) - mx(west);
  const fh = my(north) - my(south);
  const toM = (lon, lat) => [mx(lon) - mx(west), my(lat) - my(south)];
  const roads = [];
  for (const road of routesFrom(metro.routes)) {
    const meters = road.ll.map((p) => toM(p[0], p[1]));
    for (const piece of clipMeters(dp(meters, 40), fw, fh)) {
      if (lengthM(piece) < 2000) continue;
      roads.push({ ref: road.ref, k: "f", pts: piece });
    }
  }
  roads.sort((a, b) => lengthM(b.pts) - lengthM(a.pts));
  const waterSrc = watersFrom(metro.water, metro.rivers);
  const emitWater = (lines) => lines.flatMap((line) => {
    const meters = line.map((p) => toM(p[0], p[1]));
    return clipMeters(dp(meters, 50), fw, fh).filter((piece) => lengthM(piece) > 1500);
  });
  const water = emitWater(waterSrc.rivers);
  const coast = emitWater(waterSrc.coasts);
  const areas = metro.areas.map(([id, n, lon, lat, key], i) => {
    const [x, y] = toM(lon, lat);
    // k is the stable key for cars/day weights. Never derive it from list position.
    return { id, n, x: Math.round(x), y: Math.round(y), k: key ?? i };
  });
  const [glon, glat] = metro.grid;
  const [gx, gy] = toM(glon, glat);
  const step = MILE / Math.cos(glat * RAD);
  return {
    proj: "mercator",
    bounds: metro.box,
    frame: [Math.round(fw), Math.round(fh)],
    grid: { x: Math.round(gx), y: Math.round(gy), step: Math.round(step) },
    ang: 0,
    hills: "",
    roads,
    water,
    coast,
    areas,
  };
}

function withWaterPolys(city, metro) {
  if (!metro.waterPoly) return city;
  const wp = waterPolys(metro);
  city.wpoly = wp.water;
  city.parks = wp.parks;
  // Polygons own the coast and the wide rivers. Keep only narrow rivers drawn as lines.
  city.coast = [];
  if (!metro.rivers.size) city.water = [];
  return city;
}

const outPath = new URL("../data/map/districts.json", import.meta.url);
const doc = JSON.parse(readFileSync(outPath, "utf8"));
const failures = [];
const WATER_ONLY = process.argv.includes("--water-only");
for (const metro of METROS) {
  if (WATER_ONLY && !metro.waterPoly) continue;
  const city = WATER_ONLY ? doc.cities[metro.id] : withWaterPolys(build(metro), metro);
  if (WATER_ONLY) {
    const fresh = withWaterPolys({ water: city.water, coast: city.coast }, metro);
    city.wpoly = fresh.wpoly;
    city.parks = fresh.parks;
    city.coast = [];
    if (!metro.rivers.size) city.water = [];
  }
  doc.cities[metro.id] = city;
  console.log(metro.id, "roads", city.roads.length, "water", city.water.length, "coast", city.coast.length,
    "frame km", (city.frame[0] / 1000).toFixed(1), "x", (city.frame[1] / 1000).toFixed(1));
  console.log("  refs", [...new Set(city.roads.map((r) => r.ref))].join(", "));
}

function kmTo(city, ref, lon, lat) {
  const [west, south] = city.bounds;
  const lines = [];
  for (const road of city.roads) {
    if (road.ref !== ref) continue;
    lines.push(road.pts.map((p) => [(mx(west) + p[0]) / R / RAD, (2 * Math.atan(Math.exp((my(south) + p[1]) / R)) - Math.PI / 2) / RAD]));
  }
  if (!lines.length) return 999;
  let best = 1e9;
  const target = [lon, lat];
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const steps = Math.max(1, Math.ceil(ground(a, b) / 250));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        best = Math.min(best, ground(p, target));
      }
    }
  }
  return best / 1000;
}

const phx = doc.cities["38060"];
const la = doc.cities["31080"];
const nyc = doc.cities["35620"];
const expect = [
  ["38060", "I-10", -112.0965, 33.4624, 1.3, "I-10 at the Stack"],
  ["38060", "I-10", -112.00, 33.418, 1.6, "I-10 south of Sky Harbor"],
  ["38060", "I-10", -112.30, 33.462, 1.2, "I-10 in the west valley"],
  ["38060", "I-17", -112.0965, 33.4624, 1.6, "I-17 at the Stack"],
  ["38060", "US-60", -111.83, 33.393, 1.6, "US-60 through Mesa"],
  ["38060", "Loop 101", -112.24, 33.66, 3.5, "Loop 101 north of Peoria"],
  ["38060", "Loop 202", -111.83, 33.45, 2.5, "Loop 202 through Mesa"],
  ["31080", "I-10", -118.27, 34.03, 1.8, "I-10 through downtown LA"],
  ["31080", "I-405", -118.47, 34.05, 2.5, "I-405 through West LA"],
  ["31080", "I-5", -118.23, 34.08, 3.0, "I-5 near downtown LA"],
  ["35620", "I-95", -74.16, 40.72, 3.0, "I-95 near Newark"],
  ["35620", "I-278", -73.98, 40.68, 3.0, "I-278 in Brooklyn"],
];
for (const [id, ref, lon, lat, maxKm, label] of expect) {
  const d = kmTo(doc.cities[id], ref, lon, lat);
  const ok = d <= maxKm;
  console.log(`${ok ? "OK" : "FAIL"} ${label}: ${d.toFixed(2)} km`);
  if (!ok) failures.push(label);
}
function waterKm(city, lon, lat) {
  const [west, south] = city.bounds;
  let best = 1e9;
  for (const line of city.water) {
    for (const p of line) {
      const ll = [(mx(west) + p[0]) / R / RAD, (2 * Math.atan(Math.exp((my(south) + p[1]) / R)) - Math.PI / 2) / RAD];
      best = Math.min(best, ground(ll, [lon, lat]));
    }
  }
  return best / 1000;
}
const saltKm = waterKm(phx, -111.94, 33.433);
const gilaKm = waterKm(phx, -112.32, 33.37);
console.log(`${saltKm < 1.5 ? "OK" : "FAIL"} Salt River at Tempe: ${saltKm.toFixed(2)} km`);
console.log(`${gilaKm < 4 ? "OK" : "FAIL"} Gila River south of the west valley: ${gilaKm.toFixed(2)} km`);
if (saltKm >= 1.5) failures.push("Salt River");
if (gilaKm >= 4) failures.push("Gila River");

const i17 = [];
{
  const [west, south] = phx.bounds;
  for (const road of phx.roads) {
    if (road.ref !== "I-17") continue;
    for (const p of road.pts) {
      i17.push((2 * Math.atan(Math.exp((my(south) + p[1]) / R)) - Math.PI / 2) / RAD);
    }
  }
}
const i17n = Math.max(...i17);
const i17s = Math.min(...i17);
console.log(`${i17n > 33.7 && i17s < 33.5 ? "OK" : "FAIL"} I-17 runs north from the stack: ${i17s.toFixed(2)} to ${i17n.toFixed(2)}`);
if (!(i17n > 33.7 && i17s < 33.5)) failures.push("I-17 extent");

for (const metro of METROS) {
  if (!metro.wet) continue;
  const city = doc.cities[metro.id];
  const [west, south] = metro.box;
  for (const [lon, lat, wet] of metro.wet) {
    const pt = [mx(lon) - mx(west), my(lat) - my(south)];
    const inside = city.wpoly.some((poly) => inPoly(pt, poly));
    const ok = inside === !!wet;
    console.log(`${ok ? "OK" : "FAIL"} ${metro.id} ${lon},${lat} should be ${wet ? "water" : "land"}`);
    if (!ok) failures.push(`${metro.id} water ${lon},${lat}`);
  }
}
if (failures.length) { console.error("FAILED:", failures.join("; ")); process.exit(1); }
writeFileSync(outPath, JSON.stringify(doc));
console.log("bytes", readFileSync(outPath).length);
if (failures.length) {
  console.error("geometry checks failed:", failures.join("; "));
  process.exit(1);
}
