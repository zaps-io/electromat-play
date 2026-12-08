// Empire world map. The painter, camera, banners, lenses and minimap are usaciv
// (Copyright 2026 Andrej Karpathy, MIT). See LICENSES/usaciv-MIT.txt.
import { Camera } from "../vendor/usaciv/js/camera.js";
import { prepareWorld, applyLens, stateIndex } from "../vendor/usaciv/js/world.js";
import { drawStatic, drawOverlay, OCEAN_BG, layerActive } from "../vendor/usaciv/js/render/map.js";
import { drawBanners } from "../vendor/usaciv/js/render/banners.js";
import { showCellTooltip, showHtmlTooltip, hideTooltip } from "../vendor/usaciv/js/ui/tooltip.js";
import { initLensDock } from "../vendor/usaciv/js/ui/lenses.js";
import { Minimap } from "../vendor/usaciv/js/ui/minimap.js";
import { icon, glyph } from "../vendor/usaciv/js/ui/icon.js";
import { compact, esc, popShort } from "../vendor/usaciv/js/format.js";
import { createModel } from "../vendor/usaciv/js/ext/layers/model.js";
import { makeLayers } from "../vendor/usaciv/js/ext/layers/layers.js";
import { tips } from "../vendor/usaciv/js/ext/layers/tips.js";
import { createEmpireLayer, empireSites } from "./sites.js";
import { CHARGE_YIELDS, forecast, stampCharge } from "./charge.js?v=r14";
import { buildNetworkLenses } from "./network-lenses.js";
import { cityPlan, drawDistrict, hitDistrict } from "./district.js?v=r14";
import { createTraffic } from "./traffic.js?v=r14";
import { artImage, setArtSlot } from "./art-slots.js?v=r14";

const TOP = 40;
const $ = (id) => document.getElementById(id);

const DATA_V = "r14";
async function loadJSON(name) {
  const r = await fetch(`data/map/${name}.json?v=${DATA_V}`);
  if (!r.ok) throw new Error(`data/map/${name}.json HTTP ${r.status}`);
  return r.json();
}

function empire() {
  return window.__EMPIRE__ || null;
}

function main(bundle) {
  const { world, cities, nation, lenses, empire: pack, infrastructure, trade, districts: districtPack } = bundle;
  const layouts = districtPack?.cities || {};
  // Street, water and park geometry lives in one small file per metro (data/map/geo/<id>.json),
  // fetched the first time that district opens, so the boot payload stays light.
  function ensureGeo(id) {
    const lay = layouts[id];
    if (!lay || lay.roads || !lay.geo) return Promise.resolve(lay);
    if (!lay.geoLoading) {
      lay.geoLoading = fetch(`data/map/geo/${id}.json?v=${DATA_V}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((g) => { if (g) Object.assign(lay, g); return lay; })
        .catch(() => lay);
    }
    return lay.geoLoading;
  }
  const lensFile = lenses && Array.isArray(lenses.lenses) ? lenses : { groups: [], lenses: [] };
  const w = prepareWorld(world, cities, {});
  lensFile.groups = [...(lensFile.groups || []), { id: "network", name: "Charging" }];
  lensFile.lenses = [...buildNetworkLenses(w, cities), ...(lensFile.lenses || [])];
  const state = {
    cities,
    nation,
    lens: null,
    band: null,
    hoverCell: -1,
    selectedCity: null,
    selectedState: null,
    showResources: false,
    highlight: null,
    cityBadges: new Map(),
    bannerBounds: null,
    bannerFocus: null,
  };
  const lensById = new Map(lensFile.lenses.map((l) => [l.id, l]));
  const canvas = $("map");
  const ctx = canvas.getContext("2d");
  const cam = new Camera(world.width, world.height);
  let dpr = 1;
  let hits = [];
  let queued = false;
  let userMoved = false;
  let lastFrame = 0;
  const held = new Set();

  const layersOn = { roads: true, rail: true, hubs: true, military: false, wonders: false, trade: false };
  const model = createModel(w);
  model.setData("infrastructure", infrastructure);
  model.setData("trade", trade);
  const artLayers = makeLayers(model, layersOn, { tips, app: null });
  const freight = artLayers.find((l) => l.id === "trade");
  if (freight) freight.minRpx = 11;
  const empireLayer = createEmpireLayer(empire, pack);
  const staticLayers = [...artLayers, empireLayer];

  const minimap = new Minimap($("hex-minimap"), w, cam, (x, y) => {
    userMoved = true;
    cam.centerOn(x, y);
    hideTooltip();
    requestDraw();
    scheduleHash();
  });

  const cache = { cv: document.createElement("canvas"), key: null, vp: null, hits: { resources: [] } };
  const cctx = cache.cv.getContext("2d");
  const layersSig = () => staticLayers.map((l) => {
    let vis = 1;
    let sig = "";
    try {
      vis = typeof l.visible !== "function" || l.visible() !== false ? 1 : 0;
      sig = vis && typeof l.sig === "function" ? String(l.sig() ?? "") : "";
    } catch (err) {
      console.warn("layer sig", l.id, err);
    }
    return `${l.id}:${vis}:${sig}`;
  }).join(";");
  const cacheKey = () =>
    `${state.lens?.id ?? "terrain"}|${state.band ? state.band.join(",") : ""}|${dpr}|${cam.w}x${cam.h}|${layersSig()}`;

  function renderStatic() {
    const s = cam.scale;
    const v = cam.view();
    const m = 160 / s;
    const vp = {
      x0: v.x0 - m, y0: v.y0 - m, x1: v.x1 + m, y1: v.y1 + m, s, dpr,
      cssW: cam.w + 320, cssH: cam.h + 320,
    };
    const W = Math.max(1, Math.ceil(vp.cssW * dpr));
    const H = Math.max(1, Math.ceil(vp.cssH * dpr));
    if (cache.cv.width !== W || cache.cv.height !== H) {
      cache.cv.width = W;
      cache.cv.height = H;
    }
    const hitsOut = {};
    drawStatic(cctx, vp, w, {
      lens: state.lens, showResources: false, selectedCity: state.selectedCity, hits: hitsOut,
      layers: staticLayers,
    });
    cache.hits = { resources: hitsOut.resources || [] };
    cache.vp = vp;
    cache.key = cacheKey();
  }

  function dockBox() {
    const adv = $("advisors");
    const sheet = $("site-sheet");
    return {
      l: adv && !adv.hidden ? 364 : 0,
      r: sheet && !sheet.hidden ? 344 : 0,
    };
  }

  function refreshBadges() {
    const badges = new Map();
    for (const site of empireSites(empire, pack)) {
      if (site.owner === 1) {
        const n = Math.max(1, (empire()?.depots?.(site.id) || []).length);
        badges.set(site.city, { label: n > 1 ? `ZAPS ×${n}` : "ZAPS", color: "#E63225" });
      }
      else if (site.owner > 1) badges.set(site.city, { label: site.factionName.toUpperCase(), color: site.color });
      else if (site.role === "open") badges.set(site.city, { label: "OPEN", color: "#C9A45C" });
    }
    state.cityBadges = badges;
  }

  function draw(moving) {
    const v = cam.view();
    const c = cache.vp;
    const same = c && cache.key === cacheKey();
    const covers = same && v.x0 >= c.x0 && v.y0 >= c.y0 && v.x1 <= c.x1 && v.y1 <= c.y1;
    const ratio = c ? cam.scale / c.s : 1;
    if (!covers || (!moving && Math.abs(ratio - 1) > 1e-3) || ratio > 2) renderStatic();
    const vp = cache.vp;
    const k = cam.scale / vp.s;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = OCEAN_BG;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [dx, dy] = cam.toScreen(vp.x0, vp.y0);
    ctx.drawImage(cache.cv, dx, dy, vp.cssW * k, vp.cssH * k);
    // Soft cream wash so the US hex map sits closer to the SimCity district tiles.
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.10;
    ctx.fillStyle = "#F5F0E8";
    ctx.fillRect(0, 0, cam.w, cam.h);
    ctx.restore();
    const s = cam.scale;
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (cam.w / 2 - cam.x * s), dpr * (cam.h / 2 - cam.y * s));
    drawOverlay(ctx, cam, w, state);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const box = dockBox();
    state.bannerBounds = { x0: box.l, x1: cam.w - box.r };
    refreshBadges();
    const bag = empire()?.resources?.() || {};
    stampCharge(cities, empireSites(empire, pack), bag);
    hits = drawBanners(ctx, cam, w, state, CHARGE_YIELDS, nation);
    drawSiteMarkers(ctx);
    minimap.draw();
  }

  function drawSiteMarkers(ctx) {
    const zaps = artImage("markers", "zaps");
    const rival = artImage("markers", "rival");
    if (!zaps && !rival) return;
    const s = Math.max(16, Math.min(26, 10 * cam.scale));
    for (const site of empireSites(empire, pack)) {
      const city = cities.find((c) => c.id === site.city);
      if (!city) continue;
      const img = site.owner === 1 ? zaps : site.owner > 1 ? rival : null;
      if (!img) continue;
      const [sx, sy] = city.cell != null
        ? cam.toScreen(w.grid.cx(city.cell), w.grid.cy(city.cell))
        : cam.toScreen(city.x, city.y);
      if (sx < -20 || sy < -20 || sx > cam.w + 20 || sy > cam.h + 20) continue;
      const h = s * (img.naturalHeight / img.naturalWidth);
      ctx.drawImage(img, sx - s / 2, sy - h * 0.35, s, h);
    }
  }

  function requestDraw() {
    if (!queued) {
      queued = true;
      requestAnimationFrame(frame);
    }
  }
  function frame(now) {
    queued = false;
    const dt = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
    const moving = cam.step(dt);
    if (document.body.classList.contains("view-map")) draw(moving);
    lastFrame = moving ? now : 0;
    if (moving) requestDraw();
  }

  const landBox = (() => {
    const g = w.grid;
    const own = w.raw.owner;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < g.size; i++) {
      if (!(own[i] >= 0)) continue;
      const x = g.cx(i), y = g.cy(i);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { x0: x0 - g.R, y0: y0 - g.R, x1: x1 + g.R, y1: y1 + g.R };
  })();

  function visible() {
    const d = dockBox();
    return { x0: d.l, y0: TOP, x1: cam.w - d.r, y1: cam.h };
  }
  function fitScale() {
    const a = visible();
    const s = Math.min((a.x1 - a.x0 - 160) / (landBox.x1 - landBox.x0), (a.y1 - a.y0 - 48) / (landBox.y1 - landBox.y0));
    return s > 0 && Number.isFinite(s) ? s : 0.3;
  }
  function home() {
    if (!(cam.w > 160 && cam.h > 160)) return false;
    const s = fitScale();
    const a = visible();
    const cx = (landBox.x0 + landBox.x1) / 2;
    const cy = (landBox.y0 + landBox.y1) / 2;
    cam.stop();
    cam.scale = s;
    cam.fitScale = s;
    cam.minScale = s * 0.72;
    cam.maxScale = 4;
    cam.x = cx - ((a.x0 + a.x1) / 2 - cam.w / 2) / s;
    cam.y = cy - ((a.y0 + a.y1) / 2 - cam.h / 2) / s;
    cam.clamp();
    return true;
  }
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, innerWidth);
    const ch = Math.max(1, innerHeight);
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    cam.resize(cw, ch);
    if (!userMoved) home();
    else cam.minScale = fitScale() * 0.72;
    requestDraw();
  }
  function flyTo(x, y, scale, ms = 700) {
    const a = visible();
    const s = cam.clampScale(scale);
    const vx = (a.x0 + a.x1) / 2;
    const vy = (a.y0 + a.y1) / 2;
    cam.flyTo(x - (vx - cam.w / 2) / s, y - (vy - cam.h / 2) / s, s, ms);
    userMoved = true;
    requestDraw();
  }

  const dock = initLensDock({
    lenses: lensFile,
    sources: [],
    w,
    onPick: (lens) => setLens(lens),
    onBand: (band) => {
      state.band = band;
      applyLens(w, state.lens, band);
      minimap.rebuild();
      requestDraw();
    },
  });

  function setLens(lens) {
    state.lens = lens;
    state.band = null;
    applyLens(w, lens, null);
    dock.render(lens, null);
    minimap.rebuild();
    requestDraw();
    scheduleHash();
  }

  function siteOf(city) {
    if (!city) return null;
    return empireSites(empire, pack).find((s) => s.city === city.id) || null;
  }

  function renderSheet(city) {
    const sheet = $("site-sheet");
    if (!city) { sheet.hidden = true; syncDocks(); return; }
    sheet.hidden = false;
    const site = siteOf(city);
    const st = (city.states || []).join(" · ");
    $("sheet-name").textContent = city.name;
    $("sheet-meta").textContent = `${popShort(city.population)} · ${city.full || st || "Metro"}`;
    stampCharge(cities, empireSites(empire, pack), empire()?.resources?.() || {});
    $("sheet-yields").innerHTML = CHARGE_YIELDS.map((y) => {
      const v = city.yieldText?.[y.key] ?? "–";
      return `<span class="yp" style="color:${esc(y.color)}" title="${esc(y.label)}">${glyph(y, 13)} ${esc(v)}</span>`;
    }).join("");
    const role = $("sheet-role");
    const enter = $("sheet-enter");
    const found = $("sheet-found");
    enter.hidden = true;
    found.hidden = true;
    if (site?.owner === 1) {
      role.textContent = "Zaps depot. Enter the yard to build on the pads.";
      enter.hidden = false;
    } else if (site && site.owner > 1) {
      role.textContent = `${site.factionName} holds this depot. Rival sites never become Zaps.`;
    } else if (site?.role === "open") {
      const gate = empire()?.canFound?.(site.id);
      role.textContent = gate?.ok
        ? "Open corridor. Found a depot here, then build it in the yard."
        : `Open corridor. ${gate?.reason || "Not ready to found."}`;
      found.hidden = false;
      found.disabled = !gate?.ok;
      found.title = gate?.reason || "Found a Zaps station on this corridor.";
    } else {
      role.textContent = "A metro on the freight map. Zaps depots are the marked corridors.";
    }
    const kits = site?.kits;
    $("sheet-kits").textContent = kits
      ? `DC fast ${kits.dc || 0} · BESS ${kits.bess || 0} · Lounge ${kits.lounge || 0} · Market ${kits.market || 0} · MCS ${kits.mcs || 0}`
      : "";
    syncDocks();
    scheduleHash();
  }

  function paintCityDemand(city, yard) {
    if (!city) return;
    const f = city.forecast || forecast(city);
    const site = siteOf(city);
    const activeId = yard?.id || site?.id;
    const kits = activeId && empire()?.kits ? empire().kits(activeId) : {};
    const metroLine = `Metro total: ${compact(f.cars)} cars/day · ${compact(f.av)} AV sessions/day`;
    const extras = (empire()?.depots?.(site?.id) || []).filter((d) => d.id !== site?.id);
    const plan = cityPlan(city, site, layouts[city.id], extras);
    const yardName = yard?.district || (site?.owner === 1 ? "Downtown" : "");
    const share = plan.districts.find((d) => d.name === yardName || d.id === String(yardName || "").toLowerCase().replace(/\s+/g, "-"));
    const yardLine = share
      ? `This yard (${yardName}): ${compact(share.cars)} cars/day · ${compact(share.av)} AV sessions/day`
      : "";
    const line = yardLine ? `${metroLine}. ${yardLine}` : metroLine;
    const built = `On this pad: ${kits.dc || 0} DC dispensers · ${kits.bess || 0} BESS ·${kits.mcs ? ` ${kits.mcs} MCS ·` : ""} ${kits.lounge || 0} lounge · ${kits.market || 0} market`;
    const depots = empire()?.depots?.(site?.id) || [];
    if ($("cv-name")) {
      $("cv-name").textContent = yard?.metro ? yard.name : city.name;
      $("cv-line").textContent = line;
      $("cv-built").textContent = site?.owner === 1 ? built : (site?.owner > 1 ? `${site.factionName} holds this depot. It cannot be taken.` : "No Zaps station yet. Found one, then open the yard.");
      const box = $("cv-depots");
      if (box) {
        box.innerHTML = depots.map((d) =>
          `<button type="button" data-yard="${esc(d.id)}">${esc(d.district)}${d.id === activeId ? " · this yard" : ""}</button>`).join("");
      }
    }
    const demand = $("sheet-demand");
    if (demand) demand.textContent = line;
  }

  const district = { city: null, plan: null, lens: "demand", focus: "", view: { z: 1, x: 0, y: 0 }, lastPan: 0 };
  // Pinch/drag zoom on the district map (touch). z=1 is the fitted map.
  function clampDistrictView(w, h) {
    const v = district.view;
    v.z = Math.max(1, Math.min(4, v.z));
    v.x = Math.min(0, Math.max(w - w * v.z, v.x));
    v.y = Math.min(0, Math.max(h - h * v.z, v.y));
  }
  function districtPoint(rect, cx, cy) {
    const k = districtScale(rect.width, rect.height);
    const v = district.view;
    return { k, x: (cx - rect.left - v.x) / (k * v.z), y: (cy - rect.top - v.y) / (k * v.z) };
  }
  function hideDistrict() {
    const el = $("district-view");
    if (el) el.hidden = true;
    district.city = null;
  }
  function districtScale(w, h) {
    return Math.max(0.78, Math.min(1, Math.min(w / 620, h / 420)));
  }
  const traffic = createTraffic({
    getCanvas: () => $("district-canvas"),
    getPlan: () => district.plan,
    getView: () => district.view,
    getScale: (w, h) => districtScale(w, h),
    visible: () => !!district.city && !$("district-view").hidden,
  });
  window.__TRAFFIC__ = traffic;
  function paintDistrict() {
    const canvas = $("district-canvas");
    const city = district.city;
    if (!canvas || !city || !district.plan) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    // Small screens: lay the map out on a larger logical page and scale it down,
    // so labels keep their spacing instead of piling up.
    const k = districtScale(w, h);
    clampDistrictView(w, h);
    const v = district.view;
    ctx.setTransform(dpr * k * v.z, 0, 0, dpr * k * v.z, dpr * v.x, dpr * v.y);
    drawDistrict(ctx, w / k, h / k, district.plan, district.lens, district.focus, {
      ticks: new URLSearchParams(location.search).has("ticks"),
    });
    traffic.start();
    $("district-name").textContent = city.name;
    const f = city.forecast || forecast(city);
    const site = siteOf(city);
    const hold = site?.owner > 1 ? `${site.factionName} holds this depot.` : "";
    $("district-demand").textContent = hold
      ? `${compact(f.cars)} cars/day · ${compact(f.av)} AV sessions/day. ${hold}`
      : `${compact(f.cars)} cars/day · ${compact(f.av)} AV sessions/day`;
    $("district-estimate").hidden = district.lens !== "headroom";
    const yardBtn = $("district-yard");
    yardBtn.hidden = site?.owner !== 1;
    const rivalBtn = district.plan.rival
      ? `<button type="button" data-rival="1">${esc(district.plan.rival.name)} station · locked</button>` : "";
    $("district-list").innerHTML = district.plan.districts.map((d) =>
      `<button type="button" data-district="${esc(d.id)}">${esc(d.name)}</button>`).join("")
      + rivalBtn
      + district.plan.lots.map((lot) =>
        `<button type="button" data-lot="${esc(lot.id)}">Open lot · ${esc(lot.name)}</button>`).join("");
    for (const b of $("district-lenses").querySelectorAll("button")) {
      b.classList.toggle("on", b.dataset.lens === district.lens);
    }
  }
  function openDistrict(city, focus = "") {
    if (!city) return;
    hideTooltip();
    selectCity(city, { fly: false });
    $("site-sheet").hidden = true;
    district.city = city;
    const site = siteOf(city);
    const extras = (empire()?.depots?.(site?.id) || []).filter((d) => d.id !== site?.id);
    district.plan = cityPlan(city, site, layouts[city.id], extras);
    if (layouts[city.id]?.geo && !layouts[city.id].roads) {
      ensureGeo(city.id).then(() => {
        if (district.city !== city) return;
        district.plan = cityPlan(city, site, layouts[city.id], extras);
        paintDistrict();
      });
    }
    district.lens = "demand";
    district.focus = focus || "";
    district.view = { z: 1, x: 0, y: 0 };
    // Phones in portrait: the district list starts folded so the map gets the screen,
    // and the 4:3 map opens zoomed to fill the canvas height (pinch/drag to look around).
    const portraitPhone = window.matchMedia && window.matchMedia("(max-width: 760px) and (min-height: 521px)").matches;
    {
      const card = $("district-card");
      const fold = $("district-fold");
      card.classList.toggle("folded", !!portraitPhone);
      fold.textContent = portraitPhone ? "▴" : "▾";
      fold.setAttribute("aria-expanded", portraitPhone ? "false" : "true");
    }
    const view = $("district-view");
    view.hidden = false;
    requestAnimationFrame(() => paintDistrict());
    const lenses = $("district-lenses");
    if (!lenses.childElementCount) {
      lenses.innerHTML = [
        ["demand", "Charge demand"],
        ["av", "AV density"],
        ["headroom", "Grid headroom"],
      ].map(([id, label]) => `<button type="button" data-lens="${id}">${label}</button>`).join("");
    }
    paintDistrict();
    syncDocks();
  }
  function openCityView(city, focus = "") {
    openDistrict(city, focus);
  }

  function selectCity(city, { fly = true } = {}) {
    state.selectedCity = city;
    state.selectedState = null;
    renderSheet(city);
    if (fly && city?.cell != null && cam.scale < 0.55) {
      flyTo(w.grid.cx(city.cell), w.grid.cy(city.cell), Math.max(0.72, cam.scale));
    }
    requestDraw();
    scheduleHash();
  }
  function selectState(idx) {
    state.selectedCity = null;
    state.selectedState = idx;
    const sheet = $("site-sheet");
    const name = w.raw.states[idx]?.name || "State";
    sheet.hidden = false;
    $("sheet-name").textContent = name;
    $("sheet-meta").textContent = w.raw.states[idx]?.abbr || "";
    $("sheet-yields").innerHTML = "";
    $("sheet-role").textContent = "State outline. Depots sit on the metros, not on the state itself.";
    $("sheet-kits").textContent = "";
    $("sheet-enter").hidden = true;
    $("sheet-found").hidden = true;
    syncDocks();
    requestDraw();
    scheduleHash();
  }
  function clearSelection() {
    state.selectedCity = null;
    state.selectedState = null;
    $("site-sheet").hidden = true;
    syncDocks();
    requestDraw();
    scheduleHash();
  }

  function enterSelected() {
    const site = siteOf(state.selectedCity);
    if (!site) return false;
    if (site.owner === 1) {
      empire()?.enterYard(site.id);
      if (cam.scale > 1.2) {
        cam.stop();
        cam.scale = 1.05;
        cam.clamp();
      }
      scheduleHash();
      return true;
    }
    if (site.owner > 1) toast(`${site.factionName} keeps ${site.name}. No takeovers.`);
    return false;
  }

  function foundSelected() {
    const site = siteOf(state.selectedCity);
    if (!site || site.owner) return;
    const res = empire()?.foundSite(site.id);
    if (res?.ok) {
      toast(`Depot founded in ${site.name}.`);
      renderSheet(state.selectedCity);
      requestDraw();
      empire()?.enterYard(site.id);
    } else toast(res?.reason || "Cannot found here.");
  }

  const advisor = { tab: "network" };
  function advisorHtml() {
    const e = empire();
    const bag = e?.resources?.() || {};
    const sites = empireSites(empire, pack);
    const rec = (act, id, label, focus = "") =>
      `<button type="button" class="adv-rec" data-act="${esc(act)}" data-id="${esc(id)}" data-focus="${esc(focus)}">${esc(label)}</button>`;
    if (advisor.tab === "energy") {
      const ess = sites.reduce((n, s) => n + (s.owner === 1 ? (s.kits.bess || 0) : 0), 0);
      const dc = sites.reduce((n, s) => n + (s.owner === 1 ? (s.kits.dc || 0) : 0), 0);
      return `<p>Grid ${bag.grid ?? 0}/${bag.gridCap ?? 0} MW in use. ${dc} DC dispensers and ${ess} BESS on Zaps pads.</p>
        <p>Headroom is the spare megawatts after passenger and robotaxi load.</p>
        ${rec("lens", "headroom", "Show grid headroom")}
        ${rec("district", "38060", "Show the Downtown district in Phoenix", "downtown")}
        ${(() => {
          const phxCity = cities.find((c) => c.id === "38060");
          if (!phxCity) return "";
          const owned = (empire()?.depots?.("phoenix") || []).filter((d) => d.id !== "phoenix");
          const plan = cityPlan(phxCity, siteOf(phxCity), layouts["38060"], owned);
          const ranked = plan.lots.slice().sort((a, b) => {
            const ha = plan.districts.find((d) => d.id === a.district)?.headroom || 0;
            const hb = plan.districts.find((d) => d.id === b.district)?.headroom || 0;
            return hb - ha;
          });
          const lot = ranked[0];
          return lot ? rec("lot", "38060", `Second depot: the ${lot.name} lot has the most headroom (estimate)`, lot.district) : "";
        })()}
        ${rec("yard", "phoenix", "Open the Phoenix yard and add a BESS")}`;
    }
    if (advisor.tab === "fleet") {
      const hubs = [...cities].map((c) => ({ c, av: (c.forecast || forecast(c)).av }))
        .sort((a, b) => b.av - a.av).slice(0, 5);
      const rows = hubs.map(({ c, av }) => `<li><b>${esc(c.name)}</b><span>${esc(compact(av))} AV/day</span></li>`).join("");
      return `<p>Robotaxi sessions pile up in a few dense metros. Partnerships follow that heat.</p>
        <ul class="adv-list">${rows}</ul>
        ${rec("lens", "av", "Show AV density")}
        ${rec("district", "41860", "Show the Downtown district in San Francisco", "downtown")}
        ${rec("district", "31080", "Show Mid-Wilshire in Los Angeles — a rival depot", "mid-wilshire")}`;
    }
    if (advisor.tab === "finance") {
      const lm = e?.pacing?.().lastMonth;
      return `${lm ? `<p>Last month: ${esc("$" + compact(lm.paid))} fares − ${esc("$" + compact(lm.cost))} upkeep = <b>${esc((lm.net < 0 ? "−$" : "+$") + compact(Math.abs(lm.net)))}</b>. Next station: ${esc("$" + compact(e.pacing().hqCost.capital))} + ${e.pacing().hqCost.permits} permits.</p>` : ""}<p>Capital ${esc("$" + compact(bag.capital || 0))}. Passenger sessions are the fare. AV sessions pay more per visit.</p>
        <p>${esc(bag.age || "Pilot age")}${e?.ageGate?.() ? ` · ${esc(e.ageGate())}` : ""}</p>
        ${rec("lens", "demand", "Show charging demand")}
        ${rec("yard", "phoenix", "Open Phoenix and use the build bar")}`;
    }
    if (advisor.tab === "freight") {
      const routes = (trade.routes || []).slice().sort((a, b) => a.rank - b.rank).slice(0, 8);
      const zone = new Map((trade.zones || []).map((z) => [z.id, z.short || z.name]));
      const rows = routes.map((r) => `<li><b>${esc(zone.get(r.a) || r.a)} ⇄ ${esc(zone.get(r.b) || r.b)}</b><span>${esc(compact((r.value_musd || 0) * 1e6))}</span></li>`).join("");
      return `<p>Copper ${Math.floor(bag.copper || 0)} · Steel ${Math.floor(bag.steel || 0)}. Truck arcs are the thick freight between metros.</p><ol class="adv-list">${rows}</ol>`;
    }
    if (advisor.tab === "rivals") {
      const rows = sites.filter((s) => s.owner > 1).map((s) => `<li><i style="background:${esc(s.color)}"></i><b>${esc(s.name)}</b><span>${esc(s.factionName)}</span></li>`).join("");
      return `<p>Rival depots stay rival depots. Zaps expands only along open corridors.</p><ul class="adv-list">${rows}</ul>`;
    }
    const owned = sites.filter((s) => s.owner === 1);
    const rows = owned.map((s) => `<li><i style="background:${esc(s.color)}"></i><b>${esc(s.name)}</b><span>DC fast ${s.kits.dc}</span></li>`).join("");
    const gate = e?.ageGate?.() || "";
    const g = e?.goal?.();
    return `${g ? `<p class="adv-goal${g.urgent ? " urgent" : ""}"><b>Goal:</b> ${esc(g.text)}</p>` : ""}
      <p>${esc(bag.age || "Pilot age")}${gate ? ` · ${esc(gate)}` : " · age gate open"}</p>
      <p>Grid ${esc(String(bag.grid ?? 0))}/${esc(String(bag.gridCap ?? 0))} MW · Permits ${Math.floor(bag.permits || 0)} · Crews ${bag.crewsIdle ?? 0}/${bag.crewsAll ?? 0}</p>
      <ul class="adv-list">${rows || "<li>No depot yet.</li>"}</ul>`;
  }
  function renderAdvisor() {
    $("adv-body").innerHTML = advisorHtml();
    for (const b of document.querySelectorAll("#adv-tabs button")) b.classList.toggle("on", b.dataset.tab === advisor.tab);
  }
  function openAdvisor(tab) {
    if (tab) advisor.tab = tab;
    $("advisors").hidden = false;
    renderAdvisor();
    syncDocks();
    if (!userMoved) home();
    requestDraw();
  }
  function closeAdvisor() {
    $("advisors").hidden = true;
    syncDocks();
    if (!userMoved) home();
    requestDraw();
  }
  function syncDocks() {
    const d = dockBox();
    document.documentElement.style.setProperty("--dock-left", d.l ? `${d.l}px` : "0px");
    document.documentElement.style.setProperty("--dock-right", d.r ? `${d.r}px` : "0px");
    document.body.classList.toggle("advisor-open", !$("advisors").hidden);
    document.body.classList.toggle("sheet-open", !$("site-sheet").hidden);
  }

  function paintYields() {
    const bag = empire()?.resources?.() || {};
    const rows = [
      { icon: "y-gold", emoji: "●", color: "#f2c94c", label: "Capital", value: "$" + compact(bag.capital || 0) },
      { icon: "r-battery", emoji: "●", color: "#7ec8e3", label: "Grid", value: `${bag.grid ?? 0}/${bag.gridCap ?? 0}` },
      { icon: "y-science", emoji: "●", color: "#4fa3e0", label: "Permits", value: compact(bag.permits || 0) },
      { icon: "r-copper", emoji: "●", color: "#e39b5a", label: "Copper / Steel", value: `${Math.floor(bag.copper || 0)}/${Math.floor(bag.steel || 0)}` },
      { icon: "pop", emoji: "●", color: "#d7c4a3", label: "Crews", value: `${bag.crewsIdle ?? 0}/${bag.crewsAll ?? 0}` },
    ];
    const el = $("yields");
    const html = rows.map((d, i) => `<button type="button" class="yield" data-yield="${i}" title="${esc(d.label)}">
      <span class="ico" style="color:${d.color}">${glyph(d, 16)}</span><span style="color:${d.color}">${esc(d.value)}</span></button>`).join("");
    if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
    const turn = $("turn");
    if (turn) turn.innerHTML = `<b>${esc(bag.age || "Pilot age")}</b>`;
  }

  let toastTimer = 0;
  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  let hashTimer = 0;
  function writeHash() {
    hashTimer = 0;
    const site = empire()?.yardId?.() || null;
    const view = document.body.classList.contains("view-yard") ? "yard" : "map";
    const parts = [];
    if (view === "yard") parts.push("view=yard");
    if (view === "yard" && site) parts.push(`site=${encodeURIComponent(site)}`);
    if (state.lens?.id) parts.push(`lens=${encodeURIComponent(state.lens.id)}`);
    if (state.selectedCity) parts.push(`city=${encodeURIComponent(state.selectedCity.id)}`);
    else if (state.selectedState != null) parts.push(`state=${encodeURIComponent(w.raw.states[state.selectedState].fips)}`);
    if (userMoved) {
      const z = Math.log2(cam.scale / (cam.fitScale || cam.scale));
      parts.push(`at=${Math.round(cam.x)},${Math.round(cam.y)},${z.toFixed(2)}`);
    }
    const hash = parts.length ? `#${parts.join("&")}` : "";
    const next = location.pathname + location.search + hash;
    if (next !== location.pathname + location.search + location.hash) {
      try { history.replaceState(null, "", next); } catch { /* ignore */ }
    }
  }
  function scheduleHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(writeHash, 280);
  }
  function applyHash(initial) {
    const p = new URLSearchParams(location.hash.replace(/^#/, ""));
    const lens = p.get("lens") ? lensById.get(p.get("lens")) || null : null;
    if (lens !== state.lens) setLens(lens);
    const city = p.get("city") ? cities.find((c) => c.id === p.get("city")) : null;
    const sIdx = p.get("state") ? stateIndex(w, p.get("state")) : -1;
    if (city) selectCity(city, { fly: !p.get("at") });
    else if (sIdx >= 0) selectState(sIdx);
    const at = (p.get("at") || "").split(",").map(Number);
    if (at.length === 3 && at.every(Number.isFinite)) {
      const s = cam.clampScale((cam.fitScale || fitScale()) * 2 ** at[2]);
      cam.stop();
      cam.x = at[0];
      cam.y = at[1];
      cam.scale = s;
      cam.clamp();
      userMoved = true;
    } else if (!initial && !city && sIdx < 0 && !userMoved) home();
    if (p.get("view") === "yard") {
      const id = p.get("site") || "phoenix";
      empire()?.enterYard?.(id);
    }
    requestDraw();
  }

  // Banners are small on a phone map: touch devices get at least a 44x44 px tap area around each one.
  const coarse = () => window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  function hitRect(h) {
    if (!coarse()) return { x: h.x, y: h.y, w: h.w, h: h.h };
    const w = Math.max(44, h.w);
    const hh = Math.max(44, h.h);
    return { x: h.x - (w - h.w) / 2, y: h.y - (hh - h.h) / 2, w, h: hh };
  }
  function hitBanner(mx, my) {
    let best = null;
    for (const h of hits) {
      const r = hitRect(h);
      if (mx < r.x || mx > r.x + r.w || my < r.y || my > r.y + r.h) continue;
      const d = Math.hypot(mx - (h.x + h.w / 2), my - (h.y + h.h / 2));
      if (!best || d < best.d) best = { d, city: h.city };
    }
    return best?.city || null;
  }
  function hoverAt(mx, my) {
    const city = hitBanner(mx, my);
    if (city) {
      showHtmlTooltip(mx, my, bannerTip(city));
      state.hoverCell = city.cell ?? -1;
      return;
    }
    const [x, y] = cam.toWorld(mx, my);
    const cell = w.grid.cellAt(x, y);
    state.hoverCell = cell;
    const Rpx = w.grid.R * cam.scale;
    for (let i = staticLayers.length - 1; i >= 0; i--) {
      const l = staticLayers[i];
      if (typeof l.hit !== "function" || !layerActive(l, Rpx)) continue;
      let item = null;
      try { item = l.hit(x, y, Rpx); } catch { item = null; }
      if (item && typeof l.tooltip === "function") {
        const html = l.tooltip(item);
        if (html) { showHtmlTooltip(mx, my, html); return; }
      }
    }
    if (cell >= 0) showCellTooltip(mx, my, w, cell, state.lens, false);
    else hideTooltip();
  }
  function bannerTip(city) {
    const site = siteOf(city);
    const line = city.yieldText
      ? `${esc(city.yieldText.cars)} cars/day · ${esc(city.yieldText.av)} AV sessions · ${esc(city.yieldText.chargers)} DC fast · ${esc(city.yieldText.mw)} MW · ${esc(city.yieldText.revenue)}/day`
      : esc(popShort(city.population));
    const bits = [`<b>${esc(city.name)}</b> <span class="muted">· ${line}</span>`];
    if (site?.owner === 1) bits.push(`<b style="color:#E63225">Zaps depot</b> · click for the city view`);
    else if (site?.owner > 1) bits.push(`<b style="color:${esc(site.color)}">${esc(site.factionName)}</b> · rival depot, no takeover`);
    else if (site?.role === "open") bits.push(`<span class="muted">Open corridor</span>`);
    else bits.push(`<span class="muted">Click to inspect</span>`);
    return bits.join("<br>");
  }

  function mountLayers() {
    const dockEl = $("lens-dock");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lens-btn";
    btn.textContent = "Map";
    btn.title = "Roads, rail, ports and freight";
    const pop = document.createElement("div");
    pop.className = "panel map-layers-pop";
    pop.hidden = true;
    pop.innerHTML = `<div class="ml-head">Map</div>` + [
      ["roads", "Roads"],
      ["rail", "Rail"],
      ["hubs", "Ports & air"],
      ["trade", "Freight arcs"],
    ].map(([id, label]) => `<button type="button" class="ml-row ${layersOn[id] ? "on" : ""}" data-layer="${id}">${label}</button>`).join("");
    dockEl.appendChild(btn);
    $("lens-area").appendChild(pop);
    btn.onclick = () => { pop.hidden = !pop.hidden; };
    pop.onclick = (e) => {
      const row = e.target.closest("[data-layer]");
      if (!row) return;
      const id = row.dataset.layer;
      layersOn[id] = !layersOn[id];
      row.classList.toggle("on", layersOn[id]);
      requestDraw();
    };
  }

  function bind() {
    window.addEventListener("resize", resize);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("wheel", (e) => {
      if (!document.body.classList.contains("view-map")) return;
      e.preventDefault();
      const site = siteOf(hitBanner(e.clientX, e.clientY) || state.selectedCity);
      if (e.deltaY < 0 && site?.owner === 1 && cam.scale >= 2.05) {
        enterSelected();
        return;
      }
      cam.zoomBy(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
      userMoved = true;
      hideTooltip();
      requestDraw();
      scheduleHash();
    }, { passive: false });
  let drag = null;
  let lastClick = { t: 0, city: null };
    // Two-finger pinch on the country map (one finger keeps panning via drag).
    const touchPts = new Map();
    let pinch = null;
    const pinchMid = () => {
      const [a, b] = [...touchPts.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch" || !document.body.classList.contains("view-map")) return;
      touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPts.size === 2) { pinch = pinchMid(); if (drag) drag.moved = true; }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "touch" || !touchPts.has(e.pointerId)) return;
      touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // Only while pinching: keep the one-finger drag anchor current so lifting a finger doesn't jump.
      // (This used to run for every touch move, so one-finger drags never panned and a swipe ended
      // as a tap that opened whatever city was under the finger.)
      if (pinch && drag && drag.id === e.pointerId) { drag.x = e.clientX; drag.y = e.clientY; }
      if (touchPts.size < 2 || !pinch) return;
      const m = pinchMid();
      cam.panBy(m.x - pinch.x, m.y - pinch.y);
      cam.zoomBy(m.x, m.y, m.d / pinch.d);
      pinch = m;
      userMoved = true;
      hideTooltip();
      requestDraw();
    });
    const touchEnd = (e) => {
      if (!touchPts.delete(e.pointerId)) return;
      if (touchPts.size < 2) { if (pinch) scheduleHash(); pinch = null; }
    };
    canvas.addEventListener("pointerup", touchEnd);
    canvas.addEventListener("pointercancel", touchEnd);
    canvas.addEventListener("pointerdown", (e) => {
      if (!document.body.classList.contains("view-map") || e.button !== 0) return;
      if (drag && touchPts.size > 1) return;
      drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!document.body.classList.contains("view-map")) return;
      if (pinch) return;
      if (drag && e.pointerId !== drag.id) return;
      if (drag && (drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > (e.pointerType === "touch" ? 10 : 4))) {
        drag.moved = true;
        cam.panBy(e.clientX - drag.x, e.clientY - drag.y);
        drag.x = e.clientX;
        drag.y = e.clientY;
        userMoved = true;
        hideTooltip();
        requestDraw();
        return;
      }
      hoverAt(e.clientX, e.clientY);
      requestDraw();
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!drag || e.button !== 0) return;
      if (e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    if (moved) { scheduleHash(); return; }
    const city = hitBanner(e.clientX, e.clientY);
    const now = performance.now();
    const dbl = !!(city && lastClick.city === city.id && now - lastClick.t < 360);
    lastClick = { t: now, city: city ? city.id : null };
    if (city) {
      if (dbl && siteOf(city)?.owner === 1) enterSelected();
      else openCityView(city);
      } else {
        const cell = w.grid.cellAt(...cam.toWorld(e.clientX, e.clientY));
        const at = cell >= 0 ? w.cityByCell.get(cell) : null;
        if (at) openCityView(at);
        else if (cell >= 0 && w.raw.owner[cell] >= 0) selectState(w.raw.owner[cell]);
        else clearSelection();
      }
    });
    canvas.addEventListener("pointerleave", () => { state.hoverCell = -1; hideTooltip(); });
    window.addEventListener("keydown", (e) => {
      if (!document.body.classList.contains("view-map")) return;
      if (e.target && e.target.matches && e.target.matches("input, textarea")) {
        if (e.key === "Escape") e.target.blur();
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "/" || (k === "k" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        $("search-input").focus();
        return;
      }
      if (["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k)) {
        held.add(k);
        syncHeld();
        e.preventDefault();
        return;
      }
      if (k === "+" || k === "=") { cam.zoomBy(innerWidth / 2, innerHeight / 2, 1.2); userMoved = true; requestDraw(); }
      if (k === "-" || k === "_") { cam.zoomBy(innerWidth / 2, innerHeight / 2, 1 / 1.2); userMoved = true; requestDraw(); }
      if (k === "h") { userMoved = false; home(); requestDraw(); scheduleHash(); }
      if (k === "enter") enterSelected();
      if (k === "escape") {
        if (!$("district-view").hidden) hideDistrict();
        else if (dock.pickerOpen) dock.closePicker();
        else if (!$("help-card").hidden) $("help-card").hidden = true;
        else if (!$("advisors").hidden) closeAdvisor();
        else clearSelection();
      }
      if (k === "l") {
        const ids = [null, ...lensFile.lenses.map((l) => l.id)];
        const i = ids.indexOf(state.lens?.id ?? null);
        const next = ids[(i + 1) % ids.length];
        setLens(next ? lensById.get(next) : null);
      }
    });
    window.addEventListener("keyup", (e) => {
      held.delete(e.key.toLowerCase());
      syncHeld();
    });
    function syncHeld() {
      cam.pan.x = (held.has("arrowright") ? 1 : 0) - (held.has("arrowleft") ? 1 : 0);
      cam.pan.y = (held.has("arrowdown") ? 1 : 0) - (held.has("arrowup") ? 1 : 0);
      cam.pan.x *= 640;
      cam.pan.y *= 640;
      if (cam.moving) requestDraw();
    }
    $("yields").onclick = (e) => {
      if (e.target.closest(".yield")) openAdvisor(advisor.tab || "network");
    };
    $("btn-advisors").onclick = () => ($("advisors").hidden ? openAdvisor("network") : closeAdvisor());
    $("adv-close").onclick = closeAdvisor;
    $("adv-tabs").onclick = (e) => {
      const b = e.target.closest("[data-tab]");
      if (!b) return;
      advisor.tab = b.dataset.tab;
      renderAdvisor();
    };
    $("adv-body").onclick = (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act === "lens") {
        const lens = lensById.get(b.dataset.id);
        if (lens) setLens(lens);
        return;
      }
      const site = pack.sites.find((s) => s.id === b.dataset.id);
      const city = b.dataset.act === "yard"
        ? cities.find((c) => c.id === site?.city)
        : cities.find((c) => c.id === b.dataset.id);
      if (!city) return;
      closeAdvisor();
      if (b.dataset.act === "yard") {
        hideDistrict();
        empire()?.enterYard(site.id);
        paintCityDemand(city);
        return;
      }
      openCityView(city, b.dataset.focus || "");
    };
    function useLot(lot) {
      const city = district.city;
      const site = siteOf(city);
      district.focus = lot.district;
      paintDistrict();
      if (site?.owner > 1) {
        toast(`${site.factionName} keeps ${city.name}. No takeovers.`);
        return;
      }
      if (site?.owner === 1) {
        const res = empire()?.foundDepot(site.id, lot.name);
        if (!res?.ok) { toast(res?.reason || "Cannot found there."); return; }
        hideDistrict();
        empire()?.enterYard(res.id);
        paintCityDemand(city);
        return;
      }
      if (site?.role === "open") {
        const res = empire()?.foundSite(site.id);
        if (res?.ok) {
          hideDistrict();
          empire()?.enterYard(site.id);
          paintCityDemand(city);
        } else toast(res?.reason || "Cannot build on that lot.");
        return;
      }
      toast("This metro is not an open corridor.");
    }
    $("cv-back")?.addEventListener("click", () => { hideDistrict(); empire()?.leaveYard(); });
    $("cv-toggle")?.addEventListener("click", () => {
      const card = $("city-demand");
      const collapsed = card.classList.toggle("collapsed");
      const btn = $("cv-toggle");
      btn.textContent = collapsed ? "Show" : "Hide";
      btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    });
    $("district-close").onclick = () => hideDistrict();
    $("district-fold").onclick = () => {
      const card = $("district-card");
      const folded = card.classList.toggle("folded");
      const btn = $("district-fold");
      btn.textContent = folded ? "▴" : "▾";
      btn.setAttribute("aria-expanded", folded ? "false" : "true");
    };
    if (window.ResizeObserver) {
      new ResizeObserver(() => { if (!$("district-view").hidden) paintDistrict(); }).observe($("district-canvas"));
    }
    {
      const dc = $("district-canvas");
      const pts = new Map();
      let last = null;
      const mid = () => {
        const a = [...pts.values()];
        if (a.length === 1) return { x: a[0].x, y: a[0].y, d: 0 };
        return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.max(20, Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y)) };
      };
      let moved = 0;
      dc.addEventListener("pointerdown", (e) => {
        if (e.pointerType !== "touch") return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 1) moved = 0;
        last = mid();
      });
      dc.addEventListener("pointermove", (e) => {
        if (e.pointerType !== "touch" || !pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const m = mid();
        if (!last || (pts.size >= 2) !== (last.d > 0)) { last = m; return; }
        const rect = dc.getBoundingClientRect();
        const v = district.view;
        const dx = m.x - last.x;
        const dy = m.y - last.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (pts.size === 1 && moved < 10 && v.z <= 1) return;
        if (pts.size === 1 && v.z <= 1) { last = m; return; }
        const f = m.d && last.d ? m.d / last.d : 1;
        const ax = m.x - rect.left;
        const ay = m.y - rect.top;
        const z = Math.max(1, Math.min(4, v.z * f));
        const r = z / v.z;
        v.x = ax - (ax - v.x - dx) * r;
        v.y = ay - (ay - v.y - dy) * r;
        v.z = z;
        last = m;
        if (moved > 10 || pts.size > 1) district.lastPan = performance.now();
        paintDistrict();
      });
      const end = (e) => {
        if (!pts.delete(e.pointerId)) return;
        last = pts.size ? mid() : null;
      };
      dc.addEventListener("pointerup", end);
      dc.addEventListener("pointercancel", end);
    }
    $("district-yard").onclick = () => {
      const site = siteOf(district.city);
      if (site?.owner !== 1) return;
      const city = district.city;
      hideDistrict();
      empire()?.enterYard(site.id);
      paintCityDemand(city);
    };
    $("district-lenses").onclick = (e) => {
      const b = e.target.closest("[data-lens]");
      if (!b || !district.city) return;
      district.lens = b.dataset.lens;
      paintDistrict();
    };
    $("district-list").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b || !district.plan) return;
      if (b.dataset.rival) {
        const site = siteOf(district.city);
        toast(`${site?.factionName || "That rival"} keeps ${district.city.name}. No takeovers.`);
        return;
      }
      if (b.dataset.district) {
        district.focus = b.dataset.district;
        paintDistrict();
        return;
      }
      const lot = district.plan.lots.find((l) => l.id === b.dataset.lot);
      if (lot) useLot(lot);
    };
    $("district-canvas").addEventListener("click", (e) => {
      if (!district.plan) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (performance.now() - district.lastPan < 350) return;
      const q = districtPoint(rect, e.clientX, e.clientY);
      const hit = hitDistrict(district.plan, rect.width / q.k, rect.height / q.k, q.x, q.y, district.focus);
      if (!hit) return;
      if (hit.kind === "depot") {
        const city = district.city;
        hideDistrict();
        empire()?.enterYard(hit.id);
        paintCityDemand(city);
        return;
      }
      if (hit.kind === "rival") {
        const site = siteOf(district.city);
        toast(`${site?.factionName || "That rival"} keeps ${district.city.name}. No takeovers.`);
        return;
      }
      if (hit.kind === "lot") useLot(hit.lot);
      if (hit.kind === "district") {
        district.focus = hit.district.id;
        paintDistrict();
      }
    });
    window.addEventListener("resize", () => { if (!$("district-view").hidden) paintDistrict(); });
    $("sheet-close").onclick = () => clearSelection();
    $("sheet-enter").onclick = () => enterSelected();
    $("sheet-found").onclick = () => foundSelected();
    $("btn-help").onclick = () => { $("help-card").hidden = !$("help-card").hidden; };
    $("help-close").onclick = () => { $("help-card").hidden = true; };
    $("btn-share").onclick = async () => {
      writeHash();
      const url = location.href;
      try {
        await navigator.clipboard.writeText(url);
        toast("Link copied.");
      } catch {
        toast(url);
      }
    };
    const input = $("search-input");
    const results = $("search-results");
    let sel = 0;
    const items = () => [...results.querySelectorAll("[data-pick]")];
    function runSearch() {
      const q = input.value.trim().toLowerCase();
      if (!q) { results.hidden = true; results.innerHTML = ""; return; }
      const cityHits = cities.filter((c) => c.name.toLowerCase().includes(q) || (c.full || "").toLowerCase().includes(q)).slice(0, 7);
      const stateHits = w.raw.states.map((st, i) => ({ st, i })).filter(({ st }) => st.name.toLowerCase().includes(q) || st.abbr.toLowerCase() === q).slice(0, 3);
      const html = [
        ...stateHits.map(({ st, i }) => `<button type="button" class="sr-item" data-pick="s${i}"><span class="sr-main">${esc(st.name)}</span><span class="muted">${esc(st.abbr)}</span></button>`),
        ...cityHits.map((c) => `<button type="button" class="sr-item" data-pick="c${c.id}"><span class="sr-main">${esc(c.name)}</span><span class="muted">${esc(popShort(c.population))}</span></button>`),
      ];
      results.innerHTML = html.join("") || `<div class="sr-item">No matches</div>`;
      results.hidden = false;
      sel = 0;
      placeSearch();
    }
    function placeSearch() {
      const r = input.getBoundingClientRect();
      results.style.left = `${r.left}px`;
      results.style.top = `${r.bottom + 6}px`;
      results.style.width = `${Math.max(240, r.width)}px`;
    }
    input.addEventListener("input", runSearch);
    input.addEventListener("focus", runSearch);
    input.addEventListener("keydown", (e) => {
      const list = items();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + list.length) % Math.max(1, list.length);
        list.forEach((el, i) => el.classList.toggle("sel", i === sel));
      } else if (e.key === "Enter" && list[sel]) {
        e.preventDefault();
        list[sel].click();
      }
    });
    results.onclick = (e) => {
      const b = e.target.closest("[data-pick]");
      if (!b) return;
      const id = b.dataset.pick;
      if (id.startsWith("s")) selectState(Number(id.slice(1)));
      else {
        const city = cities.find((c) => c.id === id.slice(1));
        if (city) {
          userMoved = true;
          flyTo(w.grid.cx(city.cell), w.grid.cy(city.cell), Math.max(cam.scale, 0.85));
          selectCity(city, { fly: false });
        }
      }
      results.hidden = true;
      input.blur();
    };
    document.addEventListener("pointerdown", (e) => {
      if (!results.hidden && !results.contains(e.target) && e.target !== input) results.hidden = true;
    });
    window.addEventListener("empire-view", () => {
      paintYields();
      if (document.body.classList.contains("view-yard")) paintYardCity();
      if (document.body.classList.contains("view-map")) {
        if (cam.scale > 1.15) { cam.stop(); cam.scale = 1.02; cam.clamp(); }
        resize();
      }
      if (state.selectedCity) renderSheet(state.selectedCity);
      scheduleHash();
      requestDraw();
    });
    const paintYardCity = () => {
      const yardId = empire()?.yardId?.();
      const live = (empire()?.cities?.() || []).find((c) => c.id === yardId);
      const parentId = live?.metro || yardId;
      const site = pack.sites.find((s) => s.id === parentId);
      const city = site && cities.find((c) => c.id === site.city);
      if (city) paintCityDemand(city, live);
    };
    $("cv-depots")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-yard]");
      if (!b) return;
      empire()?.enterYard(b.dataset.yard);
    });
    setInterval(() => {
      if (document.body.classList.contains("view-yard")) paintYardCity();
      if (!document.body.classList.contains("view-map")) return;
      paintYields();
      if (!$("advisors").hidden) renderAdvisor();
      const key = empireLayer.sig();
      if (key !== empireLayer._seen) {
        empireLayer._seen = key;
        requestDraw();
      }
    }, 400);
  }

  $("btn-share").innerHTML = `${icon("share", "🔗", { size: 15 })}<span class="lbl">Link</span>`;
  $("btn-help").innerHTML = icon("help", "?", { size: 15 });
  $("btn-advisors").innerHTML = `${icon("pedia", "⚑", { size: 15 })}<span class="lbl">Advisors</span>`;
  const searchIc = document.querySelector(".search-ic");
  if (searchIc) searchIc.innerHTML = icon("search", "🔍", { size: 14 });
  $("btn-minimap").innerHTML = icon("terrain", "🗺", { size: 16 });
  $("btn-minimap").onclick = () => {
    const on = document.body.classList.toggle("minimap-on");
    $("btn-minimap").setAttribute("aria-pressed", String(on));
  };

  mountLayers();
  bind();
  applyLens(w, null, null);
  dock.render(null, null);
  dock.remember("headroom");
  dock.remember("av");
  dock.remember("demand");
  resize();
  applyHash(true);
  const wantYard = () => {
    const q = new URLSearchParams(location.search);
    const h = new URLSearchParams(location.hash.replace(/^#/, ""));
    return q.get("yard") === "1" || q.has("shot") || h.get("view") === "yard";
  };
  if (wantYard()) {
    const id = new URLSearchParams(location.hash.replace(/^#/, "")).get("site") || "phoenix";
    let tries = 0;
    const kick = () => {
      if (empire()?.enterYard?.(id)) return;
      if (++tries < 40) setTimeout(kick, 100);
    };
    kick();
  }
  paintYields();
  minimap.rebuild();
  requestDraw();
  const loading = $("loading");
  if (loading) loading.remove();

  window.__MAP__ = {
    ready: true,
    home: () => { userMoved = false; home(); requestDraw(); },
    setLens: (id) => setLens(id ? lensById.get(id) || null : null),
    flyTo: (x, y, scale) => flyTo(x, y, scale),
    openAdvisor: (tab) => openAdvisor(tab || "network"),
    closeAdvisor,
    selectCity: (id) => {
      const city = cities.find((c) => c.id === id);
      if (city) selectCity(city, { fly: false });
    },
    enterSelected,
    selectSite: (siteId) => {
      const site = (pack.sites || []).find((x) => x.id === siteId);
      const city = site && cities.find((c) => c.id === site.city);
      if (!city) return false;
      selectCity(city, { fly: true });
      return true;
    },
    openCity: (id, focus) => { const city = cities.find((c) => c.id === id); if (city) openCityView(city, focus || ""); return !!city; },
    repaintDistrict: () => { if (district.city && district.plan && !$("district-view").hidden) paintDistrict(); },
    scale: () => cam.scale,
    districtView: () => ({ ...district.view }),
    bannerRect: (id) => { const h = hits.find((b) => b.city && b.city.id === id); return h ? hitRect(h) : null; },
    focusCity: (id, scale) => { const c = cities.find((x) => x.id === id); if (c) flyTo(c.x, c.y, scale || Math.max(cam.scale, cam.fitScale * 2.2), 500); return !!c; },
    districtCovers: () => !!district.plan?._covers,
    districtOpen: () => (district.city && !$("district-view").hidden ? district.city.id : null),
    advisorsOpen: () => !$("advisors").hidden,
    districtReady: () => !!(district.plan && (!layouts[district.city?.id]?.geo || layouts[district.city?.id]?.roads)),
  };
}

window.__ART_SLOTS__ = { get: artImage, set: setArtSlot };
window.addEventListener("empire-art-ready", () => window.__MAP__?.repaintDistrict?.());

const loading = $("loading");
Promise.all([
  loadJSON("world"), loadJSON("cities"), loadJSON("nation"), loadJSON("lenses"),
  loadJSON("empire"), loadJSON("infrastructure"), loadJSON("trade"), loadJSON("districts"),
]).then((rows) => {
  const [world, cities, nation, lenses, empirePack, infrastructure, trade, districts] = rows;
  main({ world, cities, nation, lenses, empire: empirePack, infrastructure, trade, districts });
}).catch((err) => {
  if (loading) {
    loading.classList.add("error");
    const dots = loading.querySelector(".ld-dots");
    if (dots) dots.textContent = "THE MAP FAILED TO LOAD"; else loading.textContent = "The map failed to load.";
  }
  console.error(err);
});
