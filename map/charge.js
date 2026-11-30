// Charging numbers painted on city banners. Zaps depots read the live yard.
// Other metros get a demand estimate from population and job mix.
import { compact } from "../vendor/usaciv/js/format.js";

export const CHARGE_YIELDS = [
  { key: "chargers", icon: "y-production", emoji: "●", label: "DC chargers", color: "#E63225" },
  { key: "mcs", icon: "r-gas_plant", emoji: "●", label: "MCS bays", color: "#d9823b" },
  { key: "mw", icon: "r-battery", emoji: "●", label: "MW", color: "#7ec8e3" },
  { key: "trucks", icon: "l-commute", emoji: "●", label: "Trucks / day", color: "#ee8a1e" },
  { key: "revenue", icon: "y-gold", emoji: "●", label: "Revenue / day", color: "#f2c94c" },
];

function demandOf(city) {
  const pop = city.population || 100000;
  const jobs = city.jobs || {};
  const transport = jobs.transportation || 0;
  const freight = (jobs.manufacturing || 0) + (jobs.wholesale || 0) + transport;
  const chargers = Math.max(1, Math.round(pop / 160000 + transport / 7000));
  const mcs = Math.max(0, Math.round(pop / 850000 + freight / 50000));
  const trucks = Math.max(12, Math.round(pop / 8500 + transport / 90));
  const mw = Math.round((chargers * 0.3 + mcs) * 10) / 10;
  const revenue = trucks * 38;
  return { chargers, mcs, mw, trucks, revenue };
}

function textOf(stats) {
  const mw = stats.mw.toFixed(1).replace(/\.0$/, "");
  return {
    chargers: String(stats.chargers),
    mcs: String(stats.mcs),
    mw,
    trucks: compact(stats.trucks),
    revenue: "$" + compact(stats.revenue),
  };
}

function capOf(trucks) {
  return (trucks >= 1000 ? compact(trucks) : String(trucks)) + "/d";
}

/** Write capLabel, yieldText, and yieldStamp onto each city. Zaps uses the yard. */
export function stampCharge(cities, sites, bag) {
  const byCity = new Map((sites || []).map((s) => [s.city, s]));
  const day = Math.max(1 / 24, (bag?.time || 0) / 192);
  const live = bag && bag.time > 30;
  for (const city of cities) {
    const site = byCity.get(city.id);
    let stats = demandOf(city);
    if (site?.owner === 1) {
      const chargers = site.kits?.dc || 0;
      const mcs = site.kits?.mcs || 0;
      const mw = Math.round((chargers * 0.3 + mcs) * 10) / 10;
      const trucks = live ? Math.round((bag.served || 0) / day) : (bag.served || 0);
      const revenue = live ? Math.round((bag.paid || 0) / day) : Math.round(bag.paid || 0);
      stats = { chargers, mcs, mw, trucks, revenue };
    } else if (site?.owner > 1) {
      stats = {
        chargers: Math.max(1, Math.round(stats.chargers * 0.4)),
        mcs: Math.max(0, Math.round(stats.mcs * 0.45)),
        trucks: Math.max(8, Math.round(stats.trucks * 0.45)),
        mw: 0,
        revenue: 0,
      };
      stats.mw = Math.round((stats.chargers * 0.3 + stats.mcs) * 10) / 10;
      stats.revenue = stats.trucks * 34;
    }
    const stamp = `${stats.chargers}|${stats.mcs}|${stats.mw}|${stats.trucks}|${stats.revenue}`;
    if (city.yieldStamp === stamp) continue;
    city.yieldStamp = stamp;
    city.capLabel = capOf(stats.trucks);
    city.yieldText = textOf(stats);
  }
}
