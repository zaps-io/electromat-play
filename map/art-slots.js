// Swap-in slots for generated art. Vector labels, freeways, water and shields stay drawn on top.
// districtBase: ground-only texture per metro id (no roads, water, text or logos), cover-fit to the
//               district canvas. Metros without an entry keep the vector base.
// yardGround:   seamless asphalt grain, overlaid on Zaps yard tiles in the yard view.
// Override at runtime with setArtSlot("districtBase", url, metroId). An empty url clears it.
// Art made with the OpenAI image API, Dec 2026. Sprites live in assets/sprites/sprites.json.

export const artSlots = {
  // Reusable SimCity-style land-use tiles, painted under vector freeways / water / labels.
  landTile: {
    residential: "assets/art/tiles/residential.webp?v=r13b",
    commercial: "assets/art/tiles/commercial.webp?v=r13b",
    industrial: "assets/art/tiles/industrial.webp?v=r13b",
    desert: "assets/art/tiles/desert.webp?v=r13b",
    park: "assets/art/tiles/park.webp?v=r13b",
  },
  // Optional painted cores (Phoenix / LA / NYC). Soft overlay on the tile mosaic.
  districtBase: {
    "38060": "assets/art/phoenix-base.webp", // Phoenix
    "31080": "assets/art/la-base.webp", // Los Angeles
    "35620": "assets/art/nyc-base.webp", // New York
  },
  yardGround: "assets/art/yard-ground.webp",
  markers: {
    zaps: "assets/sprites/markers/marker_zaps.webp",
    rival: "assets/sprites/markers/marker_rival.webp",
  },
};

const cache = new Map();

function announce(url) {
  try { window.dispatchEvent(new CustomEvent("empire-art-ready", { detail: { url } })); } catch { /* ignore */ }
}

function load(url) {
  if (!url || cache.has(url)) return;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => announce(url);
  img.src = url;
  cache.set(url, img);
}

function urlOf(name, key) {
  const slot = artSlots[name];
  if (slot && typeof slot === "object") return key == null ? "" : slot[key] || "";
  return slot || "";
}

export function setArtSlot(name, url, key) {
  if (!Object.prototype.hasOwnProperty.call(artSlots, name)) return;
  if (artSlots[name] && typeof artSlots[name] === "object") {
    if (key == null) return;
    artSlots[name][key] = url || "";
  } else artSlots[name] = url || "";
  load(url);
  if (!url) announce("");
}

export function artImage(name, key) {
  const url = urlOf(name, key);
  const img = url && cache.get(url);
  return img && img.complete && img.naturalWidth ? img : null;
}

for (const slot of Object.values(artSlots)) {
  if (slot && typeof slot === "object") Object.values(slot).forEach(load);
  else load(slot);
}
