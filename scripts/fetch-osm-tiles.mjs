// Download OSM tiles for scripts/clip-districts.mjs. One request at a time.
// Map data (c) OpenStreetMap contributors.
import { writeFileSync, statSync, existsSync } from "fs";

const EP = "https://overpass.openstreetmap.fr/api/interpreter";

function log(msg) {
  process.stdout.write(msg + "\n");
}

async function grab(name, query, minBytes) {
  const path = `/tmp/${name}`;
  if (existsSync(path) && statSync(path).size >= minBytes) {
    log("skip " + name);
    return;
  }
  const res = await fetch(EP, {
    method: "POST",
    headers: { "User-Agent": "electromat-play-district-bake/1.0", "Content-Type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(query),
  });
  const text = await res.text();
  writeFileSync(path, text);
  let count = 0;
  let remark = "";
  try {
    const json = JSON.parse(text);
    count = (json.elements || []).length;
    remark = json.remark || "";
  } catch { remark = "not-json"; }
  log(`${count > 0 && !remark ? "ok" : "bad"} ${name} n=${count} bytes=${text.length} ${remark}`);
}

const lats = [[24, 31], [31, 38], [38, 45], [45, 50]];
const lons = [[-125, -115], [-115, -105], [-105, -95], [-95, -85], [-85, -75], [-75, -67]];
const jobs = [];
for (const [s, n] of lats) {
  for (const [w, e] of lons) {
    const tag = `${s}_${String(w).replace("-", "m")}`;
    jobs.push([
      `places-${tag}.json`,
      `[out:json][timeout:35];(node["place"~"^(city|town|suburb)$"]["name"](${s},${w},${n},${e});node["place"="neighbourhood"]["name"~"^(Downtown|Midtown|Mid-Wilshire|Mid Wilshire|Civic Center|Hollywood)$",i](${s},${w},${n},${e});node["aeroway"="aerodrome"]["iata"](${s},${w},${n},${e}););out;`,
      800,
    ]);
    const covered = n <= 36 && e <= -100 && w >= -125;
    if (covered) continue;
    jobs.push([
      `roads-${tag}.json`,
      `[out:json][timeout:40];way["highway"~"^(motorway|trunk)$"](${s},${w},${n},${e});out geom;`,
      4000,
    ]);
  }
}

for (const [name, query, minBytes] of jobs) {
  try { await grab(name, query, minBytes); }
  catch (err) { log("fail " + name + " " + err.message); }
}
log("fetch done");
