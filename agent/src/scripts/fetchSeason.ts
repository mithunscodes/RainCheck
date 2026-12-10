// Fetch a real monsoon season once and save it, so the replay is reproducible and the data is auditable.
// Run: tsx src/scripts/fetchSeason.ts Mumbai 2025-06-01 2025-09-27
// Writes ../data/<zone>-<start>.json with both sources' daily rain and 10-year climate per week.

import { mkdirSync, writeFileSync } from "node:fs";
import { addDays, nasaPower, openMeteoArchive } from "../weather.js";
import { ZONES } from "../zones.js";

const [zoneName = "Mumbai", start = "2025-06-01", end = "2025-09-27"] = process.argv.slice(2);
const zone = ZONES.find((z) => z.name === zoneName);
if (!zone) throw new Error(`unknown zone ${zoneName}`);
const pt = { lat: zone.lat, lon: zone.lon, tz: "UTC" };

const [a, b] = await Promise.all([openMeteoArchive(pt, start, end), nasaPower(pt, start, end)]);
const y0 = Number(start.slice(0, 4));
const hist = await openMeteoArchive(pt, `${y0 - 10}-01-01`, `${y0 - 1}-12-31`);

const days: { date: string; a: number | null; b: number | null }[] = [];
for (let d = start; d <= end; d = addDays(d, 1)) days.push({ date: d, a: a.get(d) ?? null, b: b.get(d) ?? null });

// climate per replay week: same calendar days in each of the 10 previous years
const weeks: { start: string; climate: number[] }[] = [];
for (let w = 0; w * 7 < days.length; w++) {
  const ws = days[w * 7].date;
  const climate: number[] = [];
  for (let y = y0 - 10; y < y0; y++) {
    for (let i = 0; i < 7; i++) {
      const v = hist.get(`${y}${addDays(ws, i).slice(4)}`);
      if (v !== undefined) climate.push(v);
    }
  }
  weeks.push({ start: ws, climate });
}

mkdirSync("../data", { recursive: true });
const out = {
  zone: zone.name,
  lat: zone.lat,
  lon: zone.lon,
  triggerMm: zone.triggerMm,
  sources: {
    a: "Open-Meteo archive (ERA5 reanalysis), daily precipitation_sum, UTC",
    b: "NASA POWER PRECTOTCORR (satellite-corrected), daily, UTC",
  },
  fetchedAt: new Date().toISOString(),
  days,
  weeks,
};
const path = `../data/${zone.name.toLowerCase()}-${start}.json`;
writeFileSync(path, JSON.stringify(out, null, 1));
const both = days.filter((d) => (d.a ?? 0) >= zone.triggerMm && (d.b ?? 0) >= zone.triggerMm).length;
const either = days.filter((d) => (d.a ?? 0) >= zone.triggerMm || (d.b ?? 0) >= zone.triggerMm).length;
console.log(JSON.stringify({ path, days: days.length, triggerDaysBoth: both, triggerDaysEither: either }));
