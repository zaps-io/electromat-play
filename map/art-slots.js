// Swap-in slots for generated art. Vector labels, freeways and shields stay drawn on top.
// districtBase: ground-only Phoenix texture (no roads, no text), stretched to the district canvas.
// yardGround:   seamless asphalt grain, overlaid on Zaps yard tiles in the yard view.
// Override at runtime with setArtSlot("districtBase", url). An empty string keeps the vector base.
// Art made with the OpenAI image API, Dec 2026. Sprites live in assets/sprites/sprites.json.

export const artSlots = {
  districtBase: "assets/art/phoenix-base.webp",
  yardGround: "assets/art/yard-ground.webp",
};

const cache = new Map();

function load(url) {
  if (!url || cache.has(url)) return;
  const img = new Image();
  img.onload = () => {
    try { window.dispatchEvent(new CustomEvent("empire-art-ready", { detail: { url } })); } catch { /* ignore */ }
  };
  img.src = url;
  cache.set(url, img);
}

export function setArtSlot(name, url) {
  if (!Object.prototype.hasOwnProperty.call(artSlots, name)) return;
  artSlots[name] = url || "";
  load(url);
  if (!url) {
    try { window.dispatchEvent(new CustomEvent("empire-art-ready", { detail: { url: "" } })); } catch { /* ignore */ }
  }
}

export function artImage(name) {
  const url = artSlots[name];
  const img = url && cache.get(url);
  return img && img.complete && img.naturalWidth ? img : null;
}

for (const url of Object.values(artSlots)) load(url);
