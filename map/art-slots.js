// Swap-in slots for generated art. Vector labels stay drawn on top.
// Set a URL with setArtSlot("districtBase", "assets/art/phoenix-base.png")
// or setArtSlot("yardGround", "assets/art/yard-ground.png"). Empty keeps the vector base.

export const artSlots = {
  districtBase: "",
  yardGround: "",
};

const cache = new Map();

export function setArtSlot(name, url) {
  if (!Object.prototype.hasOwnProperty.call(artSlots, name)) return;
  artSlots[name] = url || "";
  if (url && !cache.has(url)) {
    const img = new Image();
    img.src = url;
    cache.set(url, img);
  }
}

export function artImage(name) {
  const url = artSlots[name];
  const img = url && cache.get(url);
  return img && img.complete && img.naturalWidth ? img : null;
}
