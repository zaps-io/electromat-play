// First-timer tutorial: a click/tap-driven coach that walks the core loop one action at a time.
// Each step highlights its target and finishes when the player does the thing. Skippable,
// replayable from the Tutorial button. State: localStorage "zaps-tutorial-v1" = "done" | "skipped".
(function () {
  "use strict";
  const KEY = "zaps-tutorial-v1";
  const $ = (id) => document.getElementById(id);
  const touch = () => window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const word = (t) => t.replace(/\{tap\}/g, touch() ? "Tap" : "Click").replace(/\{tapl\}/g, touch() ? "tap" : "click");
  const E = () => window.__EMPIRE__ || {};
  const M = () => window.__MAP__ || {};
  const S = () => window.__EMPIRE_SMOKE__ || {};
  const inYard = () => document.body.classList.contains("view-yard");
  const count = (kind) => (E().kitsBuilt ? E().kitsBuilt(kind).length : 0);
  const done = (kind) => (E().kitsBuilt ? E().kitsBuilt(kind).filter(Boolean).length : 0);
  const res = () => (E().resources ? E().resources() : {});
  const sel = (q) => () => document.querySelector(q);
  const openBuildSheet = () => {
    if (document.body.classList.contains("view-yard") && !document.body.classList.contains("m-sheet-build") && getComputedStyle($("m-dock")).display !== "none") $("m-build").click();
  };
  // Point at the kit button until it is armed, then at a free pad for it.
  const kitTarget = (kind) => () => {
    openBuildSheet();
    if (S().buildMode && S().buildMode() === kind) {
      const p = E().suggestPad && E().suggestPad(kind);
      return p ? { x: p.x - 26, y: p.y - 18, w: 52, h: 36, pad: true } : null;
    }
    const btn = document.querySelector(`#cmd button[data-build=${kind}]`);
    if (btn) {
      // On phones the build bar scrolls sideways: bring the kit into view before pointing at it.
      const r = btn.getBoundingClientRect();
      if (r.width && (r.left < 0 || r.right > window.innerWidth || r.top < 0 || r.bottom > window.innerHeight)) btn.scrollIntoView({ block: "nearest", inline: "center" });
    }
    return btn;
  };

  const STEPS = [
    {
      id: "goal", title: "Welcome to Zaps Empire",
      text: "Your goal: build the biggest EV charging network in the US. Passenger cars and robotaxis (AV) pull into your stations, plug in, and pay you for every charge. Grow from one station in Phoenix into a network. This tour takes about 3 minutes.",
      next: "Let's go",
    },
    {
      id: "usmap", title: "The US map",
      text: "Each banner is a metro. The number on it is how many cars a day need a charge there. {tap} the Phoenix banner: that's your home city.",
      enter: () => {
        if (inYard() && E().leaveYard) E().leaveYard();
        const dv = $("district-view"); if (dv && !dv.hidden) $("district-close").click();
        if (M().focusCity) M().focusCity("38060");
        // Selected cities always get a banner, even on a small phone map where labels thin out.
        if (M().selectCity) M().selectCity("38060");
      },
      target: () => (M().bannerRect && M().bannerRect("38060")) || null,
      check: () => M().districtOpen && M().districtOpen() === "38060",
    },
    {
      id: "district", title: "Reading a city",
      text: "Phoenix on its real freeways. Darker circles = more cars a day needing a charge. The red square is your Zaps station; dashed squares are open lots for future stations (rival stations stay theirs).",
      target: sel("#district-canvas"), next: "Got it",
    },
    {
      id: "openyard", title: "Open your yard",
      text: "Your yard is the fenced lot where you build. {tap} Open yard.",
      target: sel("#district-yard"),
      check: () => inYard(),
    },
    {
      id: "hud", title: "Your yard",
      text: "Top bar: money ($), grid power (⚡) and crews. The build bar below lists what you can build; grey items unlock later.",
      target: () => document.querySelector(".chips"), next: "Next",
    },
    {
      id: "dc", title: "Place a charger",
      text: "{tap} DC dispenser in the build bar, then {tapl} the glowing spot inside the fence. That's a fast charger cars can use.",
      hint: "Key: W",
      enter: (st) => { st.base = count("dc"); E().grant && E().grant({ capital: 20000, copper: 10 }); },
      target: kitTarget("dc"),
      check: (st) => count("dc") > st.base,
    },
    {
      id: "crew", title: "Crews build it",
      text: "A crew truck drives over and builds it. {tap} 4 (top right) to run time 4× faster.",
      target: () => (E().speed && E().speed() < 4 ? $("spd-4") : null),
      check: () => count("dc") > 0 && done("dc") === count("dc"),
    },
    {
      id: "earn", title: "Charging pays",
      text: "Cars and robotaxis now pull in, plug in, and pay. Every green +$ is one charging session. Busy cities and lounges pay more.",
      enter: (st) => { st.paid = res().paid || 0; },
      target: () => document.querySelector(".chips .chip"),
      check: (st) => (res().paid || 0) > st.paid,
    },
    {
      id: "profit", title: "Your first income",
      text: () => {
        const r = res();
        const m = (v) => "$" + Math.round(v || 0).toLocaleString("en-US");
        return `So far charging has paid you ${m(r.paid)} from ${r.served || 0} sessions. Cash is the $ at the top left. More chargers, power and lounges mean more sessions an hour, so next we grow.`;
      },
      target: () => document.querySelector(".chips .chip"), next: "Next",
    },
    {
      id: "fleet", title: "Grow to 4 chargers",
      text: "The next age needs 4 DC dispensers and a Warehouse. Place them where the ring points; crews finish them one by one. The age plate shows what's missing. (Tutorial budget added.)",
      enter: () => E().grant && E().grant({ capital: 80000, copper: 40 }),
      target: () => {
        const gate = E().ageGate ? E().ageGate() : "";
        if (/DC/.test(gate) && count("dc") < 4) return kitTarget("dc")();
        if (/Warehouse/.test(gate) && count("warehouse") < 1) return kitTarget("warehouse")();
        // Everything is placed: crews are still building, so point at the speed control.
        if (gate && E().speed && E().speed() < 4) return $("spd-4");
        return $("age-plate");
      },
      check: () => !/DC|Warehouse/.test(E().ageGate ? E().ageGate() : "x"),
    },
    {
      id: "age", title: "Advance to the next age",
      text: "Everything is ready. {tap} Research Fleet on the age plate. A new age unlocks the power cabinet, the battery, the lounge, and new stations.",
      enter: () => E().grant && E().grant({ capital: 80000, steel: 40, permits: 20 }),
      target: sel("#btn-age"),
      check: () => (E().aging && E().aging() > 0) || (res().ageIndex || 0) >= 1,
    },
    {
      id: "aging", title: "Researching…",
      text: "Research takes about a minute of game time (seconds at 4×). It unlocks power cabinets, batteries and lounges.",
      target: () => (E().speed && E().speed() < 4 ? $("spd-4") : $("age-plate")),
      check: () => (res().ageIndex || 0) >= 1,
    },
    {
      id: "cabinet", title: "Add power",
      text: "Chargers need grid power. {tap} Power cabinet, then the glowing spot. It adds 5 MW so more chargers can run at once.",
      enter: (st) => { st.base = count("substation"); E().grant && E().grant({ capital: 70000, steel: 40, permits: 10 }); },
      target: kitTarget("substation"),
      check: (st) => count("substation") > st.base,
    },
    {
      id: "battery", title: "Add a battery",
      text: "A battery (BESS) stores power and adds 2 MW at busy times. {tap} BESS, then the glowing spot.",
      enter: (st) => { st.base = count("bess"); E().grant && E().grant({ capital: 40000, steel: 20 }); },
      target: kitTarget("bess"),
      check: (st) => count("bess") > st.base,
    },
    {
      id: "advisor", title: "Ask the advisors",
      text: "Your advisors read the whole network and suggest what to do next. {tap} Map, then Advisors at the top right.",
      target: () => (inYard() ? $("btn-map") : $("btn-advisors")),
      check: () => M().advisorsOpen && M().advisorsOpen(),
    },
    {
      id: "end", title: "You're ready",
      text: "The loop: place chargers, power them, cars pay, research the next age. Next goal: open another city and found a station on an open lot. Replay this from the Tutorial button any time.",
      next: "Finish",
    },
  ];

  let i = -1;
  let st = {};
  let timer = 0;
  let ui = null;

  function build() {
    if (ui) return ui;
    const coach = document.createElement("aside");
    coach.id = "coach";
    coach.className = "coach";
    coach.setAttribute("role", "dialog");
    coach.setAttribute("aria-label", "Tutorial");
    coach.hidden = true;
    coach.innerHTML = `<div class="coach-top"><span id="coach-step"></span><button type="button" id="coach-skip">Skip tutorial</button></div>
      <h3 id="coach-title"></h3><p id="coach-text"></p><p id="coach-hint" class="coach-hint"></p>
      <div class="coach-actions"><button type="button" id="coach-back">Back</button><button type="button" id="coach-next">Next</button></div>`;
    const ring = document.createElement("div");
    ring.id = "coach-ring";
    ring.hidden = true;
    const offer = document.createElement("aside");
    offer.id = "coach-offer";
    offer.className = "coach";
    offer.hidden = true;
    offer.innerHTML = `<h3>New to Zaps Empire?</h3><p>A 3-minute guided tour shows you how to play, one step at a time.</p>
      <div class="coach-actions"><button type="button" id="offer-no">Not now</button><button type="button" id="offer-start">Start tutorial</button></div>`;
    document.body.append(coach, ring, offer);
    $("coach-skip").onclick = () => stop("skipped");
    $("coach-next").onclick = () => go(i + 1);
    $("coach-back").onclick = () => go(Math.max(0, i - 1));
    $("offer-start").onclick = () => start();
    $("offer-no").onclick = () => { offer.hidden = true; try { localStorage.setItem(KEY, "skipped"); } catch {} };
    ui = { coach, ring, offer };
    return ui;
  }

  function go(n) {
    if (n >= STEPS.length) { stop("done"); return; }
    i = n;
    st = {};
    const s = STEPS[i];
    $("coach-step").textContent = `Step ${i + 1} of ${STEPS.length}`;
    $("coach-title").textContent = s.title;
    $("coach-text").textContent = word(typeof s.text === "function" ? s.text() : s.text);
    const hint = $("coach-hint");
    hint.textContent = s.hint && !touch() ? s.hint : "";
    hint.hidden = !hint.textContent;
    const next = $("coach-next");
    next.hidden = !s.next;
    next.textContent = s.next || "Next";
    $("coach-back").hidden = i === 0;
    ui.coach.dataset.step = s.id;
    try { if (s.enter) s.enter(st); } catch (e) { console.warn("tutorial step", s.id, e); }
    tick();
  }

  function place(rect) {
    const ring = ui.ring;
    if (!rect) { ring.hidden = true; ui.coach.classList.remove("flip"); return; }
    let r = rect.getBoundingClientRect ? rect.getBoundingClientRect() : rect;
    // Phone bars scroll sideways (top bar, build sheet): bring an off-screen button into view first.
    if (rect.scrollIntoView && r.width && (r.left < 0 || r.right > window.innerWidth + 1)) {
      rect.scrollIntoView({ block: "nearest", inline: "center" });
      r = rect.getBoundingClientRect();
    }
    if (!r || (!r.width && !r.w)) { ring.hidden = true; return; }
    const x = r.left ?? r.x;
    const y = r.top ?? r.y;
    const w = r.width ?? r.w;
    const h = r.height ?? r.h;
    ring.hidden = false;
    ring.classList.toggle("pad", !!rect.pad);
    ring.classList.toggle("wide", w > window.innerWidth * 0.6);
    ring.style.left = `${x - 4}px`;
    ring.style.top = `${y - 4}px`;
    ring.style.width = `${w + 8}px`;
    ring.style.height = `${h + 8}px`;
    // Keep the coach card off the target: it sits at the bottom unless the target is low on screen.
    // Measure both card positions and take the one that covers less of the target.
    const over = (c) => Math.max(0, Math.min(c.right, x + w) - Math.max(c.left, x)) * Math.max(0, Math.min(c.bottom, y + h) - Math.max(c.top, y));
    ui.coach.classList.remove("flip");
    const low = over(ui.coach.getBoundingClientRect());
    ui.coach.classList.add("flip");
    const high = over(ui.coach.getBoundingClientRect());
    const preferHigh = y + h / 2 > window.innerHeight * 0.5 && h < window.innerHeight * 0.5;
    ui.coach.classList.toggle("flip", high < low || (high === low && preferHigh));
  }

  function tick() {
    if (i < 0) return;
    const s = STEPS[i];
    let target = null;
    try { target = s.target ? s.target(st) : null; } catch { target = null; }
    place(target);
    let ok = false;
    try { ok = s.check ? !!s.check(st) : false; } catch { ok = false; }
    if (ok) go(i + 1);
  }

  function start() {
    build();
    ui.offer.hidden = true;
    ui.coach.hidden = false;
    ui.coach.classList.remove("flip");
    document.body.classList.add("tutorial-on");
    if (E().setQuiet) E().setQuiet(true); // no rival/brownout alerts while learning
    clearInterval(timer);
    timer = setInterval(tick, 250);
    go(0);
  }

  function stop(how) {
    clearInterval(timer);
    i = -1;
    if (!ui) return;
    ui.coach.hidden = true;
    ui.ring.hidden = true;
    document.body.classList.remove("tutorial-on");
    if (E().setQuiet) E().setQuiet(false);
    try { localStorage.setItem(KEY, how || "skipped"); } catch {}
  }

  window.__TUTORIAL__ = {
    start, stop, step: () => (i >= 0 ? STEPS[i].id : null), steps: () => STEPS.map((s) => s.id),
    next: () => { if (i >= 0 && STEPS[i].next) go(i + 1); },
  };

  function boot() {
    build();
    for (const id of ["btn-tutorial", "cv-tutorial"]) {
      const b = $(id);
      if (b) b.addEventListener("click", (e) => { e.stopPropagation(); start(); });
    }
    const q = new URLSearchParams(location.search);
    if (q.get("tutorial") === "1") { start(); return; }
    let seen = null;
    try { seen = localStorage.getItem(KEY); } catch {}
    const quiet = q.has("shot") || q.get("tutorial") === "0" || q.get("yard") === "1" || navigator.webdriver;
    if (!seen && !quiet) ui.offer.hidden = false;
  }
  const ready = () => (window.__MAP__?.ready && window.__EMPIRE__ ? boot() : setTimeout(ready, 200));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();
