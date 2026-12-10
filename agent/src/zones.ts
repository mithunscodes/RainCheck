// City zones. Each is one ~10 km grid cell around the delivery-dense centre.
// Days are UTC days on chain, so rain sources are asked for UTC daily totals too.

export type ZoneConfig = { name: string; lat: number; lon: number; triggerMm: number; note: string };

export const ZONES: ZoneConfig[] = [
  { name: "Mumbai", lat: 19.076, lon: 72.8777, triggerMm: 35, note: "southwest monsoon, June to September" },
  { name: "Chennai", lat: 13.0827, lon: 80.2707, triggerMm: 35, note: "northeast monsoon, October to December" },
  { name: "Jakarta", lat: -6.2088, lon: 106.8456, triggerMm: 35, note: "wet season, November to March" },
];

export const toE4 = (x: number) => Math.round(x * 1e4);
