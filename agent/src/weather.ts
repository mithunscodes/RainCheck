// Real rain data. Two independent providers, so one bad feed can never trigger a payout alone.
//   Source A: Open-Meteo (ERA5 reanalysis archive for history, model analysis via past_days for recent days)
//   Source B: NASA POWER (satellite-based PRECTOTCORR, daily)
// Forecasts for pricing come from the Open-Meteo ensemble API (ECMWF IFS 0.25, 51 members).

export type Fetch = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const defaultFetch: Fetch = (url) => fetch(url, { headers: { "user-agent": "raincheck-attester/1.0" } });

export type Point = { lat: number; lon: number; tz?: string };

export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function ymdCompact(iso: string): string {
  return iso.replaceAll("-", "");
}

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

async function getJson(f: Fetch, url: string, tries = 3): Promise<any> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await f(url);
      if (r.ok) return await r.json();
      last = new Error(`HTTP ${r.status} for ${url}`);
      if (r.status >= 400 && r.status < 500 && r.status !== 429) break;
    } catch (e) {
      last = e;
    }
    await new Promise((res) => setTimeout(res, 300 * 2 ** i));
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Source A, history: daily rain totals (mm) from the Open-Meteo archive. */
export async function openMeteoArchive(p: Point, start: string, end: string, f: Fetch = defaultFetch) {
  const url =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lon}` +
    `&start_date=${start}&end_date=${end}&daily=precipitation_sum&timezone=${encodeURIComponent(p.tz ?? "UTC")}`;
  return parseOpenMeteoDaily(await getJson(f, url));
}

/** Source A, recent days: Open-Meteo forecast API with past_days (model analysis, near real time). */
export async function openMeteoRecent(p: Point, pastDays = 3, f: Fetch = defaultFetch) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}` +
    `&daily=precipitation_sum&past_days=${pastDays}&forecast_days=1&timezone=${encodeURIComponent(p.tz ?? "UTC")}`;
  return parseOpenMeteoDaily(await getJson(f, url));
}

export function parseOpenMeteoDaily(j: any): Map<string, number> {
  const out = new Map<string, number>();
  const t: string[] = j?.daily?.time ?? [];
  const v: (number | null)[] = j?.daily?.precipitation_sum ?? [];
  if (t.length !== v.length) throw new Error("open-meteo: time and value arrays differ");
  t.forEach((day, i) => {
    const x = v[i];
    if (typeof x === "number" && Number.isFinite(x) && x >= 0) out.set(day, x);
  });
  return out;
}

/** Source B: NASA POWER daily corrected precipitation (mm/day). Missing values come back as -999. */
export async function nasaPower(p: Point, start: string, end: string, f: Fetch = defaultFetch) {
  const url =
    `https://power.larc.nasa.gov/api/temporal/daily/point?parameters=PRECTOTCORR&community=AG` +
    `&longitude=${p.lon}&latitude=${p.lat}&start=${ymdCompact(start)}&end=${ymdCompact(end)}&format=JSON`;
  return parseNasaPower(await getJson(f, url));
}

export function parseNasaPower(j: any): Map<string, number> {
  const out = new Map<string, number>();
  const series = j?.properties?.parameter?.PRECTOTCORR;
  if (!series || typeof series !== "object") throw new Error("nasa power: no PRECTOTCORR series");
  for (const [k, x] of Object.entries(series)) {
    if (typeof x !== "number" || !Number.isFinite(x) || x < 0) continue; // -999 = missing
    if (!/^\d{8}$/.test(k)) continue;
    out.set(`${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}`, x);
  }
  return out;
}

/** Ensemble forecast for pricing: members[m][d] = mm on day d (from `start`), 7 days. */
export async function ensembleWeek(p: Point, start: string, f: Fetch = defaultFetch) {
  const end = addDays(start, 6);
  const url =
    `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${p.lat}&longitude=${p.lon}` +
    `&daily=precipitation_sum&models=ecmwf_ifs025&start_date=${start}&end_date=${end}` +
    `&timezone=${encodeURIComponent(p.tz ?? "UTC")}`;
  return parseEnsemble(await getJson(f, url));
}

export function parseEnsemble(j: any): number[][] {
  const daily = j?.daily;
  if (!daily) throw new Error("ensemble: no daily block");
  const keys = Object.keys(daily).filter((k) => k.startsWith("precipitation_sum"));
  if (keys.length === 0) throw new Error("ensemble: no precipitation members");
  return keys.map((k) => (daily[k] as (number | null)[]).map((x) => (typeof x === "number" ? x : NaN)));
}

/** Same calendar week in each of the previous `years` years, from the archive (climate baseline). */
export async function climateWeek(p: Point, start: string, years = 10, f: Fetch = defaultFetch) {
  const y0 = Number(start.slice(0, 4));
  const md = start.slice(4);
  const firstYear = `${y0 - years}${md}`;
  const lastStart = `${y0 - 1}${md}`;
  const all = await openMeteoArchive(p, firstYear, addDays(lastStart, 6), f);
  const vals: number[] = [];
  for (let y = y0 - years; y < y0; y++) {
    const s = `${y}${md}`;
    for (let d = 0; d < 7; d++) {
      const v = all.get(addDays(s, d));
      if (v !== undefined) vals.push(v);
    }
  }
  return vals;
}

/** Rain in tenths of a millimetre, as the contract stores it. */
export function toTenths(mm: number): number {
  if (!Number.isFinite(mm) || mm < 0) throw new Error(`bad rain value ${mm}`);
  return Math.round(mm * 10);
}
