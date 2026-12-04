// Clip downloaded OpenStreetMap freeways and place names, plus Natural Earth
// rivers and coastline, into data/map/districts.json.
// Roads and names: Map data (c) OpenStreetMap contributors (ODbL).
// Rivers and coastline: Natural Earth, public domain.
//
// Expected caches (not committed), from Overpass `out geom` / `out`:
//   /tmp/roads-sw.json /tmp/roads-se.json /tmp/roads-nw.json /tmp/roads-ne.json
//   /tmp/places-sw.json ... place=city|town|suburb nodes
//   /tmp/airports.json  aerodrome nodes with an IATA code
//   /tmp/named.json     a few neighbourhood names (Downtown, Mid-Wilshire, ...)
//   /tmp/ne/*.shp       Natural Earth 10m rivers and coastline
import { createRequire } from "module";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "fs";
import { makeGrid } from "../vendor/usaciv/js/hex.js";

const require = createRequire(import.meta.url);
const shapefile = require("/tmp/node_modules/shapefile");
const cities = require("../data/map/cities.json");
const list = cities.cities || cities;

const RAD = Math.PI / 180;
const RE = 6371.0088;
const p1 = 29.5 * RAD;
const p2 = 45.5 * RAD;
const p0 = 37.5 * RAD;
const nn = (Math.sin(p1) + Math.sin(p2)) / 2;
const cc = Math.cos(p1) ** 2 + 2 * nn * Math.sin(p1);
const rho0 = (RE * Math.sqrt(cc - 2 * nn * Math.sin(p0))) / nn;
const lon0 = -96;
const minX = -2350.109311515341;
const maxY = 1559.2228881834299;
const margin = 200;
const grid = makeGrid({ radius: 25, cols: 117, rows: 90 });

function lonLat(cell) {
  const X = grid.cx(cell) + minX - margin;
  const Y = maxY + margin - grid.cy(cell);
  const dy = rho0 - Y;
  const rho = Math.hypot(X, dy);
  const s = (cc - ((rho * nn) / RE) ** 2) / (2 * nn);
  return [lon0 + Math.atan2(X, dy) / nn / RAD, Math.asin(Math.max(-1, Math.min(1, s))) / RAD];
}

const JUNK = /\b(trailer|mobile|estate|estates|phase|villa|villas|apartment|apartments|resort|ranch|condominium|homes|subdivision|golf|landing|pointe)\b/i;
const BRAND = /\b(walmart|target|costco|starbucks|mcdonald|shell|chevron|tesla|chargepoint|evgo|electrify|amazon|kroger|safeway|walgreens)\b/i;

function keepName(name) {
  if (!name || name.length < 3 || name.length > 26) return false;
  if (JUNK.test(name) || BRAND.test(name) || /\d/.test(name)) return false;
  return true;
}

function slug(name) {
  return String(name).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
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
    const bx = pts[b][0];
    const by = pts[b][1];
    const abx = bx - ax;
    const aby = by - ay;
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

function lineLen(pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return n;
}

function bounds(pts) {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lon, lat] of pts) {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

function overlaps(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function quant(pts, box) {
  const [w, s, e, n] = box;
  const lines = [];
  let cur = [];
  const flush = () => { if (cur.length >= 2) lines.push(cur); cur = []; };
  for (const [lon, lat] of pts) {
    const x = ((lon - w) / (e - w)) * 1000;
    const y = ((n - lat) / (n - s)) * 1000;
    if (x < -30 || x > 1030 || y < -30 || y > 1030) { flush(); continue; }
    const px = Math.max(0, Math.min(1000, Math.round(x)));
    const py = Math.max(0, Math.min(1000, Math.round(y)));
    const last = cur[cur.length - 1];
    if (!last || last[0] !== px || last[1] !== py) cur.push([px, py]);
  }
  flush();
  return lines;
}

const HILLS = {
  38060: "s",
  19740: "w",
  41620: "e",
  42660: "e",
  38900: "e",
  31080: "n",
  29820: "w",
  10740: "e",
  46060: "n",
  40900: "e",
  41740: "e",
};

const targets = list.map((city) => {
  const [lon, lat] = lonLat(city.cell);
  const box = [lon - 0.38, lat - 0.3, lon + 0.38, lat + 0.3];
  return { id: String(city.id), name: city.name, lon, lat, box, roads: [], water: [], coast: [] };
});
const byId = new Map(targets.map((c) => [c.id, c]));
let cells = new Map();
function rebuildIndex() {
  cells = new Map();
  for (const city of targets) {
    const [w, s, e, n] = city.box;
    for (let lon = Math.floor(w); lon <= Math.floor(e); lon++) {
      for (let lat = Math.floor(s); lat <= Math.floor(n); lat++) {
        const k = `${lon}:${lat}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(city);
      }
    }
  }
}
rebuildIndex();
function nearby(b) {
  const out = [];
  const seen = new Set();
  for (let lon = Math.floor(b[0]); lon <= Math.floor(b[2]); lon++) {
    for (let lat = Math.floor(b[1]); lat <= Math.floor(b[3]); lat++) {
      for (const city of cells.get(`${lon}:${lat}`) || []) {
        if (seen.has(city.id) || !overlaps(city.box, b)) continue;
        seen.add(city.id);
        out.push(city);
      }
    }
  }
  return out;
}

function takeLines(file, into, limit) {
  if (!existsSync(file) || statSync(file).size < 100000) { console.log("skip", file); return; }
  console.log("read", file);
  const json = JSON.parse(readFileSync(file, "utf8"));
  let used = 0;
  for (const el of json.elements || []) {
    const g = el.geometry;
    if (!g || g.length < 2) continue;
    const pts = g.map((p) => [p.lon, p.lat]);
    const b = bounds(pts);
    if (lineLen(pts) < 0.01) continue;
    const kind = into === "roads" && el.tags && el.tags.highway === "motorway" ? "f" : "a";
    const ref = into === "roads" ? routeShield(el.tags) : "";
    for (const city of nearby(b)) {
      const pieces = quant(pts, city.box).map((q) => dp(q, 8));
      for (const q of pieces) {
        let span = 0;
        for (let i = 1; i < q.length; i++) span += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
        if (span < 12) continue;
        city[into].push(into === "roads" ? { k: kind, q, len: span, ref } : { q, len: span });
        used += 1;
      }
      const bag = city[into];
      if (bag.length > 500) {
        bag.sort((a, b) => b.len - a.len);
        bag.length = 280;
      }
    }
  }
  console.log("  ways", (json.elements || []).length, "clips", used);
}

function longest(lines, box, limit) {
  return lines
    .map((item) => {
      const q = item.q || item;
      return { item, n: q.length };
    })
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((row) => row.item);
}

function loadNodes(file) {
  if (!existsSync(file)) return [];
  let json;
  try { json = JSON.parse(readFileSync(file, "utf8")); }
  catch { console.log("skip bad", file); return []; }
  return (json.elements || []).filter((e) => e.type === "node" && e.tags && e.tags.name).map((e) => ({
    name: e.tags.name,
    kind: e.tags.place || e.tags.aeroway || "",
    lon: e.lon,
    lat: e.lat,
  }));
}

async function loadShp(file, into) {
  if (!existsSync(file)) { console.log("missing", file); return; }
  console.log("shp", file);
  const src = await shapefile.open(file);
  let rec;
  let n = 0;
  while (!(rec = await src.read()).done) {
    const geom = rec.value && rec.value.geometry;
    if (!geom) continue;
    const lines = geom.type === "LineString" ? [geom.coordinates]
      : geom.type === "MultiLineString" ? geom.coordinates
        : [];
    for (const coords of lines) {
      if (!coords || coords.length < 2) continue;
      const pts = coords.map((p) => [p[0], p[1]]);
      const b = bounds(pts);
      if (b[2] < -130 || b[0] > -60 || b[3] < 20 || b[1] > 55) continue;
      for (const city of nearby(b)) {
        for (const q of quant(pts, city.box).map((line) => dp(line, 10))) {
          let span = 0;
          for (let i = 1; i < q.length; i++) span += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
          if (span < 20) continue;
          city[into].push({ q, len: span });
        }
      }
      n += 1;
    }
  }
  console.log("  lines", n);
}

const places = [];
const airports = [];
for (const name of readdirSync("/tmp")) {
  if (!/^places-.*\.json$/.test(name) && name !== "named.json" && name !== "airports.json") continue;
  for (const node of loadNodes(`/tmp/${name}`)) {
    if (node.kind === "aerodrome") airports.push(node);
    else places.push(node);
  }
}
for (const city of targets) {
  const hit = places.find((p) => p.kind === "city" && p.name.toLowerCase() === city.name.toLowerCase()
    && Math.abs(p.lon - city.lon) < 0.8 && Math.abs(p.lat - city.lat) < 0.6);
  if (!hit) continue;
  city.lon = hit.lon;
  city.lat = hit.lat;
  city.box = [hit.lon - 0.34, hit.lat - 0.28, hit.lon + 0.34, hit.lat + 0.28];
}
rebuildIndex();
const roadFiles = readdirSync("/tmp").filter((name) => /^roads.*\.json$/.test(name)).map((name) => `/tmp/${name}`);
for (const file of roadFiles) takeLines(file, "roads", 16);
await loadShp("/tmp/ne/ne_10m_rivers_lake_centerlines.shp", "water");
await loadShp("/tmp/ne/ne_10m_coastline.shp", "coast");

console.log("places", places.length, "airports", airports.length);

function xy(city, lon, lat) {
  const [w, s, e, n] = city.box;
  return [
    Math.max(0, Math.min(1000, Math.round(((lon - w) / (e - w)) * 1000))),
    Math.max(0, Math.min(1000, Math.round(((n - lat) / (n - s)) * 1000))),
  ];
}

function stitchLines(lines) {
  const left = lines.map((pts) => pts.map((p) => p.slice()));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < left.length; i++) {
      for (let j = i + 1; j < left.length; j++) {
        const a = left[i];
        const b = left[j];
        const pairs = [[0, 0], [0, b.length - 1], [a.length - 1, 0], [a.length - 1, b.length - 1]];
        for (const [ia, ib] of pairs) {
          if (Math.hypot(a[ia][0] - b[ib][0], a[ia][1] - b[ib][1]) > 28) continue;
          const aa = ia === 0 ? a.slice().reverse() : a;
          const bb = ib === b.length - 1 ? b.slice().reverse() : b;
          left[i] = aa.concat(bb.slice(1));
          left.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return left;
}
function qlen(pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return n;
}
function emit(lines, limit) {
  return stitchLines(lines)
    .map((pts) => ({ pts, len: qlen(pts) }))
    .filter((item) => item.len > 40 && item.pts.length >= 2)
    .sort((a, b) => b.len - a.len)
    .slice(0, limit)
    .map((item) => item.pts);
}
function routeShield(tags) {
  const raw = String((tags && tags.ref) || "").split(";")[0].split("/")[0].trim();
  let m;
  if (/loop/i.test(raw) && (m = raw.match(/(\d{2,3})/))) return `Loop ${m[1]}`;
  if (/^AZ[\s-]*101\b/i.test(raw)) return "Loop 101";
  if ((m = raw.match(/^I[\s-]*(\d{1,3})\b/i))) return `I-${m[1]}`;
  if ((m = raw.match(/^US[\s-]*(\d{1,3})\b/i))) return `US-${m[1]}`;
  if ((m = raw.match(/^(?:SR|State)[\s-]*(\d{1,3})\b/i))) return `SR-${m[1]}`;
  if ((m = raw.match(/^(?:Loop|LP|Belt)[\s-]*(\d{1,3})\b/i))) return `Loop ${m[1]}`;
  if ((m = raw.match(/^[A-Z]{2}[\s-]+(\d{1,3})\b/))) return `SR-${m[1]}`;
  return "";
}
function smooth(pts) {
  if (pts.length < 4) return pts;
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    out.push([Math.round((a[0] * 3 + b[0]) / 4), Math.round((a[1] * 3 + b[1]) / 4)]);
    out.push([Math.round((a[0] + b[0] * 3) / 4), Math.round((a[1] + b[1] * 3) / 4)]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function stitchRoads(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.ref || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item.q);
  }
  const out = [];
  for (const [ref, lines] of groups) {
    const stitched = stitchLines(lines)
      .map((pts) => ({ pts: smooth(pts), len: qlen(pts) }))
      .filter((item) => item.len > (ref ? 36 : 110) && item.pts.length >= 2)
      .sort((a, b) => b.len - a.len)
      .slice(0, ref ? 2 : 3);
    for (const item of stitched) out.push({ ref, pts: item.pts });
  }
  out.sort((a, b) => qlen(b.pts) - qlen(a.pts));
  return out.slice(0, 16);
}
function stitchPlain(items, limit) {
  return emit(items.map((item) => item.q || item), limit);
}
const outCities = {};
for (const city of targets) {
  const areas = [];
  const seen = new Set();
  const add = (name, lon, lat, id) => {
    const key = id || slug(name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const [x, y] = xy(city, lon, lat);
    areas.push({ id: key, n: name, x, y });
  };
  add("Downtown", city.lon, city.lat, "downtown");
  const here = places.filter((p) => p.lon >= city.box[0] && p.lon <= city.box[2] && p.lat >= city.box[1] && p.lat <= city.box[3] && keepName(p.name));
  const rank = (p) => (p.kind === "city" ? 6 : p.kind === "town" ? 4 : p.kind === "neighbourhood" ? 5 : 3)
    + (/tempe|scottsdale|mesa|pasadena|hollywood|santa monica|mid-?\s*wilshire|oakland|berkeley|brooklyn|long beach|anaheim|irvine|glendale|chandler/i.test(p.name) ? 5 : 0);
  here.sort((a, b) => rank(b) - rank(a) || Math.hypot(a.lon - city.lon, a.lat - city.lat) - Math.hypot(b.lon - city.lon, b.lat - city.lat));
  for (const p of here) {
    if (areas.length >= 8) break;
    if (p.name.toLowerCase() === city.name.toLowerCase()) continue;
    let name = p.name;
    let id = null;
    if (/mid-?\s*wilshire/i.test(name)) { name = "Mid-Wilshire"; id = "mid-wilshire"; }
    else if (/^midtown\b/i.test(name)) { name = "Midtown"; id = "midtown"; }
    else if (/civic center/i.test(name)) { name = "Civic Center"; id = "civic-center"; }
    else if (/^downtown\b/i.test(name)) continue;
    else if (/sky harbor/i.test(name)) { name = "Sky Harbor area"; id = "sky-harbor"; }
    const [x, y] = xy(city, p.lon, p.lat);
    if (areas.some((a) => Math.hypot(a.x - x, a.y - y) < 70)) continue;
    add(name, p.lon, p.lat, id);
  }
  const air = airports
    .filter((a) => a.lon >= city.box[0] && a.lon <= city.box[2] && a.lat >= city.box[1] && a.lat <= city.box[3])
    .map((a) => ({ ...a, d: Math.hypot(a.lon - city.lon, a.lat - city.lat) }))
    .sort((a, b) => a.d - b.d)[0];
  if (city.id === "38060") add("Sky Harbor area", -112.011, 33.436, "sky-harbor");
  if (city.id === "31080") add("Mid-Wilshire", -118.338, 34.062, "mid-wilshire");
  if (air && areas.length < 8) {
    let label = air.name
      .replace(/\b(international|intercontinental|regional|municipal|county|executive|memorial)\b/ig, "")
      .replace(/\b(airport|airfield|airpark|field)\b/ig, "")
      .replace(/\s+/g, " ")
      .trim();
    if (/sky harbor/i.test(air.name)) label = "Sky Harbor";
    if (label && keepName(label) || /harbor/i.test(label)) add(`${label} area`, air.lon, air.lat, /sky harbor/i.test(air.name) ? "sky-harbor" : slug(`${label} area`));
  }
  const roads = stitchRoads(city.roads);
  const water = stitchPlain(city.water, 4);
  const coast = stitchPlain(city.coast, 3);
  const ang = gridAngle(roads);
  outCities[city.id] = {
    ang,
    hills: HILLS[city.id] || "",
    roads,
    water,
    coast,
    areas,
  };
}

function gridAngle(roads) {
  const bins = new Map();
  for (const road of roads) {
    const pts = road.pts || road[1];
    if (!pts) continue;
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i - 1][1] - pts[i][1];
      const L = Math.hypot(dx, dy);
      if (L < 12) continue;
      let a = Math.atan2(dy, dx);
      a = ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
      if (a > Math.PI / 4) a -= Math.PI / 2;
      const key = Math.round(a / (Math.PI / 36));
      bins.set(key, (bins.get(key) || 0) + L);
    }
  }
  let best = 0;
  let bestW = 0;
  for (const [key, w] of bins) if (w > bestW) { bestW = w; best = key; }
  return bestW ? Math.round(best * (Math.PI / 36) * 1000) / 1000 : 0;
}

const outPath = new URL("../data/map/districts.json", import.meta.url);
const payload = { attr: "Map data (c) OpenStreetMap contributors", cities: outCities };
writeFileSync(outPath, JSON.stringify(payload));
const sample = ["38060", "31080", "41860", "35620"];
for (const id of sample) {
  const c = outCities[id];
  if (!c) continue;
  console.log(id, "roads", c.roads.length, "water", c.water.length, "coast", c.coast.length, "areas", c.areas.map((a) => a.n).join(", "));
}
console.log("bytes", readFileSync(outPath).length, "cities", Object.keys(outCities).length);
