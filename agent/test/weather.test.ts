import { describe, expect, it, vi } from "vitest";
import {
  addDays,
  climateWeek,
  ensembleWeek,
  nasaPower,
  openMeteoArchive,
  parseEnsemble,
  parseNasaPower,
  parseOpenMeteoDaily,
  toTenths,
  ymdCompact,
  type Fetch,
} from "../src/weather.js";
import { readRain } from "../src/attester.js";

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const fail = (status: number) => ({ ok: false, status, json: async () => ({}) });

describe("date helpers", () => {
  it("addDays crosses month ends", () => expect(addDays("2025-06-30", 1)).toBe("2025-07-01"));
  it("addDays crosses year ends", () => expect(addDays("2025-12-31", 1)).toBe("2026-01-01"));
  it("addDays goes backwards", () => expect(addDays("2025-03-01", -1)).toBe("2025-02-28"));
  it("ymdCompact", () => expect(ymdCompact("2025-07-04")).toBe("20250704"));
});

describe("toTenths", () => {
  it("rounds to tenths of a mm", () => expect(toTenths(35.04)).toBe(350));
  it("keeps zero", () => expect(toTenths(0)).toBe(0));
  it("rejects negatives", () => expect(() => toTenths(-1)).toThrow());
  it("rejects NaN", () => expect(() => toTenths(NaN)).toThrow());
});

describe("Open-Meteo parsing", () => {
  it("maps dates to values", () => {
    const m = parseOpenMeteoDaily({ daily: { time: ["2025-07-01", "2025-07-02"], precipitation_sum: [12.5, 0] } });
    expect(m.get("2025-07-01")).toBe(12.5);
    expect(m.get("2025-07-02")).toBe(0);
  });
  it("drops nulls (not yet available)", () => {
    const m = parseOpenMeteoDaily({ daily: { time: ["2025-07-01"], precipitation_sum: [null] } });
    expect(m.size).toBe(0);
  });
  it("throws on mismatched arrays", () =>
    expect(() => parseOpenMeteoDaily({ daily: { time: ["a", "b"], precipitation_sum: [1] } })).toThrow());
  it("is empty for an empty body", () => expect(parseOpenMeteoDaily({}).size).toBe(0));
});

describe("NASA POWER parsing", () => {
  it("maps compact dates and skips -999", () => {
    const m = parseNasaPower({ properties: { parameter: { PRECTOTCORR: { "20250701": 41.2, "20250702": -999 } } } });
    expect(m.get("2025-07-01")).toBe(41.2);
    expect(m.has("2025-07-02")).toBe(false);
  });
  it("throws when the series is missing", () => expect(() => parseNasaPower({ properties: {} })).toThrow());
  it("ignores keys that are not dates", () => {
    const m = parseNasaPower({ properties: { parameter: { PRECTOTCORR: { "2025": 3, "20250701": 1 } } } });
    expect([...m.keys()]).toEqual(["2025-07-01"]);
  });
});

describe("ensemble parsing", () => {
  it("returns one row per member", () => {
    const e = parseEnsemble({
      daily: { time: ["a", "b"], precipitation_sum: [1, 2], precipitation_sum_member01: [3, null] },
    });
    expect(e).toHaveLength(2);
    expect(e[1][1]).toBeNaN();
  });
  it("throws with no members", () => expect(() => parseEnsemble({ daily: { time: [] } })).toThrow());
});

describe("fetching", () => {
  it("retries a 500 then succeeds", async () => {
    const f = vi.fn<Fetch>().mockResolvedValueOnce(fail(500)).mockResolvedValueOnce(
      ok({ daily: { time: ["2025-07-01"], precipitation_sum: [5] } }),
    );
    const m = await openMeteoArchive({ lat: 1, lon: 2 }, "2025-07-01", "2025-07-01", f);
    expect(m.get("2025-07-01")).toBe(5);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("does not retry a 400", async () => {
    const f = vi.fn<Fetch>().mockResolvedValue(fail(400));
    await expect(openMeteoArchive({ lat: 1, lon: 2 }, "2025-07-01", "2025-07-01", f)).rejects.toThrow(/400/);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("builds the NASA POWER URL with compact dates", async () => {
    const f = vi.fn<Fetch>().mockResolvedValue(ok({ properties: { parameter: { PRECTOTCORR: {} } } }));
    await nasaPower({ lat: 13.08, lon: 80.27 }, "2025-11-01", "2025-11-07", f);
    const url = f.mock.calls[0][0];
    expect(url).toContain("start=20251101");
    expect(url).toContain("end=20251107");
    expect(url).toContain("PRECTOTCORR");
  });
  it("asks the ensemble API for exactly the 7 cover days", async () => {
    const f = vi.fn<Fetch>().mockResolvedValue(ok({ daily: { precipitation_sum: [0, 0, 0, 0, 0, 0, 0] } }));
    await ensembleWeek({ lat: 1, lon: 2 }, "2026-12-14", f);
    expect(f.mock.calls[0][0]).toContain("start_date=2026-12-14&end_date=2026-12-20");
  });
  it("climateWeek collects the same 7 days from each past year", async () => {
    const time: string[] = [];
    const vals: number[] = [];
    for (let y = 2015; y <= 2024; y++) {
      for (let d = 0; d < 7; d++) {
        time.push(addDays(`${y}-07-01`, d));
        vals.push(y === 2020 ? 50 : 1);
      }
    }
    const f = vi.fn<Fetch>().mockResolvedValue(ok({ daily: { time, precipitation_sum: vals } }));
    const c = await climateWeek({ lat: 1, lon: 2 }, "2025-07-01", 10, f);
    expect(c).toHaveLength(70);
    expect(c.filter((x) => x === 50)).toHaveLength(7);
  });
  it("readRain uses NASA for source 1", async () => {
    const f = vi.fn<Fetch>().mockResolvedValue(ok({ properties: { parameter: { PRECTOTCORR: { "20251201": 44 } } } }));
    const m = await readRain(1, { lat: 1, lon: 2 }, ["2025-12-01"], { fetch: f });
    expect(m.get("2025-12-01")).toBe(44);
    expect(f.mock.calls[0][0]).toContain("power.larc.nasa.gov");
  });
  it("readRain uses Open-Meteo for source 0", async () => {
    const f = vi.fn<Fetch>().mockResolvedValue(ok({ daily: { time: ["2025-12-01"], precipitation_sum: [3] } }));
    await readRain(0, { lat: 1, lon: 2 }, ["2025-12-01"], { fetch: f });
    expect(f.mock.calls[0][0]).toContain("open-meteo.com");
    expect(f.mock.calls[0][0]).toContain("timezone=UTC");
  });
  it("readRain with no dates makes no request", async () => {
    const f = vi.fn<Fetch>();
    expect((await readRain(0, { lat: 1, lon: 2 }, [], { fetch: f })).size).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });
});
