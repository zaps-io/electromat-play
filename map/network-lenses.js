// Charging lenses painted from metro demand. Values are per hex, strongest near the city.
import { forecast } from "./charge.js?v=r11";

function domainOf(values) {
  const vals = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!vals.length) return [0, 1];
  const q = (p) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(p * (vals.length - 1))))];
  let d0 = q(0.08);
  let d1 = q(0.92);
  if (!(d1 > d0)) d1 = d0 + 1;
  return [d0, d1];
}

/** Three lenses: passenger charging demand, AV density, and grid headroom. */
export function buildNetworkLenses(w, cities) {
  const n = w.grid.size;
  const demand = new Array(n).fill(null);
  const av = new Array(n).fill(null);
  const head = new Array(n).fill(null);
  const forecasts = cities.map((c) => ({ c, f: c.forecast || forecast(c), x: c.x, y: c.y }));
  const reach = 280;
  for (let i = 0; i < n; i++) {
    if (!(w.raw.owner[i] >= 0)) continue;
    const x = w.grid.cx(i);
    const y = w.grid.cy(i);
    let best = null;
    let bestD = reach;
    for (const row of forecasts) {
      const d = Math.hypot(x - row.x, y - row.y);
      if (d < bestD) { bestD = d; best = row; }
    }
    if (!best) continue;
    const fall = 1 - bestD / reach;
    demand[i] = Math.round(best.f.cars * fall);
    av[i] = Math.round(best.f.av * fall);
    const developed = w.raw.pct?.developed?.[i] || 0;
    const room = 1.2 + developed * 0.08;
    head[i] = Math.round((room - best.f.mw * fall) * 10) / 10;
  }
  const base = { group: "network", scale: "linear", higher_is: "higher" };
  return [
    {
      ...base, id: "demand", name: "Charge demand", icon: "l-commute", emoji: "●", format: "int", unit: "cars/day",
      description: "Passenger EV charging demand. Strongest on the hexes around each metro.",
      values: demand, domain: domainOf(demand), ramp: ["#3a2a12", "#a86820", "#ee8a1e", "#ffd27a"],
    },
    {
      ...base, id: "av", name: "AV density", icon: "y-science", emoji: "●", format: "int", unit: "sessions/day",
      description: "Robotaxi sessions per day. San Francisco, Los Angeles, Phoenix, Austin, and Miami burn hottest.",
      values: av, domain: domainOf(av), ramp: ["#102030", "#1d4e89", "#3d8bfd", "#d6ecff"],
    },
    {
      ...base, id: "headroom", name: "Grid headroom", icon: "r-battery", emoji: "●", format: "float", unit: "MW",
      description: "Spare megawatts after passenger and AV charging. Low numbers are tight utility headroom.",
      values: head, domain: domainOf(head), ramp: ["#6b1d1d", "#d9823b", "#efe4c6", "#7fbf3f"], higher_is: "better",
    },
  ];
}
