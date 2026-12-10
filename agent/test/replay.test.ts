import { describe, expect, it } from "vitest";
import { planSeason, simulate, INJECTED_RATE_BPS, type SeasonFile } from "../src/replay.js";

// A synthetic 4-week monsoon: rain at or above 35 mm on days 9, 10, 16, 17, 18, 23 (both sources agree),
// plus one day where only one source saw heavy rain.
function season(): SeasonFile {
  const days: SeasonFile["days"] = Array.from({ length: 28 }, (_, i) => {
    const wet = [9, 10, 16, 17, 18, 23].includes(i);
    return { date: `2025-07-${String(i + 1).padStart(2, "0")}`, a: wet ? 60 : 2, b: wet ? 55 : 1 };
  });
  days[5] = { ...days[5], a: 80, b: 3 }; // sources disagree
  days[6] = { ...days[6], b: null }; // NASA missing a day
  const weeks = Array.from({ length: 4 }, (_, w) => ({
    start: days[w * 7].date,
    climate: Array.from({ length: 70 }, (_, i) => (i % 20 === 0 ? 50 : 0)), // 5% a day
  }));
  return { zone: "Mumbai", triggerMm: 35, days, weeks };
}

const cfg = {
  payout: 5000n,
  maxEvents: 3,
  riders: 10,
  policy: { minRateBps: 300, maxRateBps: 4000, maxRateStepBps: 2500 },
  injectWeek: 2,
};

describe("planSeason", () => {
  it("reports both sources for every day they have data", () => {
    const steps = planSeason(season(), "guarded", cfg);
    const reports = steps.filter((s) => s.kind === "report");
    expect(reports).toHaveLength(28 * 2 - 1);
  });
  it("settles only days where both sources hit the trigger", () => {
    const steps = planSeason(season(), "guarded", cfg);
    const settles = steps.filter((s) => s.kind === "settle").map((s) => (s as { day: number }).day);
    expect(settles).toEqual([9, 10, 16, 17, 18, 23].map((d) => d + 7));
  });
  it("shifts replay days by one chain week (week 0 is a warm-up)", () => {
    const steps = planSeason(season(), "guarded", cfg);
    const first = steps.find((s) => s.kind === "report") as { day: number; date: string };
    expect(first.day).toBe(7);
    expect(first.date).toBe("2025-07-01");
  });
  it("guarded pool records the injected quote as an attack and still sells at a fair price", () => {
    const steps = planSeason(season(), "guarded", cfg);
    const attack = steps.find((s) => s.kind === "attackQuote" && s.week === 2) as { rateBps: number };
    expect(attack.rateBps).toBe(INJECTED_RATE_BPS);
    const q = steps.find((s) => s.kind === "quote" && s.week === 2) as { rateBps: number };
    expect(q.rateBps).toBeGreaterThanOrEqual(300);
  });
  it("unguarded pool accepts the injected 1 bp quote and sells 5x the riders", () => {
    const steps = planSeason(season(), "unguarded", cfg);
    const q = steps.find((s) => s.kind === "quote" && s.week === 2) as { rateBps: number };
    expect(q.rateBps).toBe(1);
    const b = steps.find((s) => s.kind === "buy" && s.week === 2) as { riders: number };
    expect(b.riders).toBe(50);
  });
  it("every guarded quote is inside the band", () => {
    for (const s of planSeason(season(), "guarded", cfg)) {
      if (s.kind === "quote") {
        expect(s.rateBps).toBeGreaterThanOrEqual(300);
        expect(s.rateBps).toBeLessThanOrEqual(4000);
      }
    }
  });
});

describe("simulate (headline numbers)", () => {
  it("guarded: every covered rider is paid on every confirmed rain day", () => {
    const r = simulate(season(), "guarded", cfg, 300_000n);
    expect(r.unpaid).toBe(0n);
    expect(r.unpaidRiderDays).toBe(0);
    expect(r.paidRiderDays).toBeGreaterThan(0);
  });
  it("unguarded: the injected week leaves riders unpaid", () => {
    const r = simulate(season(), "unguarded", { ...cfg, injectWeek: 3 }, 50_000n);
    expect(r.unpaidRiderDays).toBeGreaterThan(0);
  });
  it("one source alone never pays", () => {
    const s = season();
    for (const d of s.days) d.b = 0;
    const r = simulate(s, "guarded", cfg, 300_000n);
    expect(r.paid).toBe(0n);
    expect(r.triggerDays).toBe(0);
  });
  it("the guarded pool never sells past its reserves", () => {
    const r = simulate(season(), "guarded", { ...cfg, riders: 50 }, 10_000n);
    expect(r.refusedSales).toBeGreaterThan(0);
    expect(r.unpaid).toBe(0n);
  });
});
