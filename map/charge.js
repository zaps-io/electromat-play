// Passenger and robotaxi charging numbers on city banners.
// A Zaps depot reads the live yard. Other metros are a demand estimate.
import { compact } from "../vendor/usaciv/js/format.js";

export const CHARGE_YIELDS = [
  { key: "cars", icon: "l-commute", emoji: "●", label: "Cars / day", color: "#ee8a1e" },
  { key: "av", icon: "y-science", emoji: "●", label: "AV sessions / day", color: "#7ec8e3" },
  { key: "chargers", icon: "y-production", emoji: "●", label: "DC fast chargers", color: "#E63225" },
  { key: "mw", icon: "r-battery", emoji: "●", label: "MW", color: "#4fa3e0" },
  { key: "revenue", icon: "y-gold", emoji: "●", label: "Revenue / day", color: "#f2c94c" },
];

// Dense robotaxi hubs. Matched on the metro's short name.
const AV_HEAVY = new Set(["San Francisco", "Los Angeles", "Phoenix", "Austin", "Miami", "San Jose"]);
const AV_MID = new Set(["Seattle", "Las Vegas", "Atlanta", "Dallas", "New York", "Boston", "Washington", "San Diego"]);

export function forecast(city) { return demandOf(city); }

function demandOf(city) {
  const pop = city.population || 100000;
  const jobs = city.jobs || {};
  const riders = (jobs.professional || 0) + (jobs.information || 0) + (jobs.retail || 0) + (jobs.accommodation || 0) + (jobs.arts || 0);
  const cars = Math.max(40, Math.round(pop / 3800 + riders / 14));
  let avShare = 0.035;
  if (AV_HEAVY.has(city.name)) avShare = 0.36;
  else if (AV_MID.has(city.name)) avShare = 0.16;
  else if (pop > 4000000) avShare = 0.08;
  const av = Math.round(cars * avShare);
  const chargers = Math.max(1, Math.round(cars / 260 + av / 70));
  const mw = Math.round((chargers * 0.15) * 10) / 10;
  const revenue = Math.round(cars * 9 + av * 16);
  return { cars, av, chargers, mw, revenue };
}

function textOf(stats) {
  const mw = Number(stats.mw).toFixed(1).replace(/\.0$/, "");
  return {
    cars: compact(stats.cars),
    av: compact(stats.av),
    chargers: String(stats.chargers),
    mw,
    revenue: "$" + compact(stats.revenue),
  };
}

function capOf(cars) {
  return (cars >= 1000 ? compact(cars) : String(cars)) + "/d";
}

/** Write capLabel, yieldText, and yieldStamp onto each city. Zaps uses the yard. */
export function stampCharge(cities, sites, bag) {
  const byCity = new Map((sites || []).map((s) => [s.city, s]));
  const day = Math.max(1 / 24, (bag?.time || 0) / 192);
  const live = bag && bag.time > 30;
  for (const city of cities) {
    const site = byCity.get(city.id);
    let stats = demandOf(city);
    // Zaps sites show their own served/day once charging starts; until then the metro's demand
    // (a fresh Phoenix banner read "0/d" while the tutorial said the number is cars needing a charge).
    if (site?.owner === 1 && (bag?.served || 0) > 0) {
      const chargers = site.kits?.dc || 0;
      const mw = Math.round(chargers * 0.15 * 10) / 10;
      const cars = live ? Math.round((bag.served || 0) / day) : (bag.served || 0);
      const av = 0;
      const revenue = live ? Math.round((bag.paid || 0) / day) : Math.round(bag.paid || 0);
      stats = { cars, av, chargers, mw, revenue };
    } else if (site?.owner > 1) {
      stats = {
        cars: Math.max(20, Math.round(stats.cars * 0.42)),
        av: Math.max(0, Math.round(stats.av * 0.42)),
        chargers: Math.max(1, Math.round(stats.chargers * 0.4)),
        mw: 0,
        revenue: 0,
      };
      stats.mw = Math.round(stats.chargers * 0.15 * 10) / 10;
      stats.revenue = Math.round(stats.cars * 9 + stats.av * 16);
    }
    if (!city.forecast) city.forecast = demandOf(city);
    const stamp = `${stats.cars}|${stats.av}|${stats.chargers}|${stats.mw}|${stats.revenue}`;
    if (city.yieldStamp === stamp) continue;
    city.yieldStamp = stamp;
    city.capLabel = capOf(stats.cars);
    city.yieldText = textOf(stats);
  }
}
