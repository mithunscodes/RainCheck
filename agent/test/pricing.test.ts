import { describe, expect, it } from "vitest";
import {
  allowedBand,
  dayProbabilities,
  exceedance,
  expectedCappedEvents,
  premiumForRate,
  price,
  rateBps,
  type PricingInput,
} from "../src/pricing.js";

const policy = { minRateBps: 300, maxRateBps: 4000, maxRateStepBps: 2500 };
const base = (over: Partial<PricingInput> = {}): PricingInput => ({
  ensemble: [],
  history: [],
  triggerMm: 35,
  maxEvents: 2,
  payout: 2_000_000n,
  policy,
  lastRateBps: 0,
  ...over,
});
const members = (n: number, days: number[]) => Array.from({ length: n }, () => [...days]);

describe("exceedance", () => {
  it("is 0 for no data", () => expect(exceedance([], 35)).toBe(0));
  it("counts values at or above the threshold", () => expect(exceedance([10, 35, 50, 0], 35)).toBe(0.5));
  it("ignores NaN", () => expect(exceedance([NaN, 40], 35)).toBe(1));
});

describe("dayProbabilities", () => {
  it("blends ensemble and climate 70/30 by default", () => {
    const ens = [[40], [0], [0], [0]]; // 25% of members
    const { days, climate } = dayProbabilities(ens, [0, 0, 0, 40], 35);
    expect(climate).toBe(0.25);
    expect(days[0]).toBeCloseTo(0.25);
  });
  it("falls back to climate when the ensemble has no value for a day", () => {
    const { days } = dayProbabilities([[NaN, 50]], [50, 0], 35);
    expect(days[0]).toBe(0.5);
    expect(days[1]).toBeCloseTo(0.7 * 1 + 0.3 * 0.5);
  });
  it("returns 7 climate days with no ensemble", () => {
    const { days } = dayProbabilities([], [50, 0, 0, 0], 35);
    expect(days).toHaveLength(7);
    expect(days.every((d) => d === 0.25)).toBe(true);
  });
  it("respects a custom weight", () => {
    const { days } = dayProbabilities([[100]], [0], 35, 1);
    expect(days[0]).toBe(1);
  });
});

describe("expectedCappedEvents", () => {
  it("is 0 when no day can rain", () => expect(expectedCappedEvents([0, 0, 0], 3)).toBe(0));
  it("equals the sum of probabilities when the cap never binds", () =>
    expect(expectedCappedEvents([0.1, 0.2, 0.3], 3)).toBeCloseTo(0.6));
  it("is capped when every day surely rains", () => expect(expectedCappedEvents([1, 1, 1, 1, 1, 1, 1], 2)).toBe(2));
  it("matches a hand calculation for two coin flips capped at 1", () =>
    expect(expectedCappedEvents([0.5, 0.5], 1)).toBeCloseTo(0.75));
  it("never exceeds the cap", () => {
    for (const p of [0.1, 0.5, 0.9]) expect(expectedCappedEvents(Array(7).fill(p), 3)).toBeLessThanOrEqual(3);
  });
});

describe("rate maths mirrors the contract", () => {
  it("rateBps uses integer division", () => expect(rateBps(400_000n, 2_000_000n, 2)).toBe(1000));
  it("rateBps is 0 for zero payout", () => expect(rateBps(1n, 0n, 2)).toBe(0));
  it("premiumForRate gives exactly the requested rate on chain", () => {
    for (const r of [1, 300, 333, 1000, 2501, 4000]) {
      const p = premiumForRate(r, 2_000_000n, 3);
      expect(rateBps(p, 2_000_000n, 3)).toBe(r);
      expect(rateBps(p - 1n, 2_000_000n, 3)).toBeLessThan(r);
    }
  });
  it("premiumForRate works with tiny payouts", () => {
    const p = premiumForRate(300, 5000n, 3);
    expect(rateBps(p, 5000n, 3)).toBeGreaterThanOrEqual(300);
  });
});

describe("allowedBand", () => {
  it("is the policy band for a first quote", () => expect(allowedBand(policy, 0)).toEqual({ lo: 300, hi: 4000 }));
  it("narrows to the weekly speed limit", () => expect(allowedBand(policy, 1000)).toEqual({ lo: 750, hi: 1250 }));
  it("never goes below the floor", () => expect(allowedBand(policy, 320).lo).toBe(300));
  it("never goes above the ceiling", () => expect(allowedBand(policy, 3900).hi).toBe(4000));
  it("ignores the step when it is 0", () =>
    expect(allowedBand({ ...policy, maxRateStepBps: 0 }, 1000)).toEqual({ lo: 300, hi: 4000 }));
});

describe("price", () => {
  it("dry forecast and dry history price at the floor", () => {
    const r = price(base({ ensemble: members(51, Array(7).fill(0)), history: Array(70).fill(0) }));
    expect(r.fairRateBps).toBe(0);
    expect(r.rateBps).toBe(300);
    expect(r.binding).toBe("floor");
    expect(r.sell).toBe(true);
  });
  it("a wet week prices above the floor with a 25% margin", () => {
    const wet = members(51, [40, 0, 0, 0, 0, 0, 0]);
    const r = price(base({ ensemble: wet, history: Array(70).fill(0) }));
    // p(day1) = 0.7, E = 0.7, fair = 0.7/2 * 1.25 = 0.4375
    expect(r.expectedEvents).toBeCloseTo(0.7);
    expect(r.fairRateBps).toBe(4375);
    expect(r.sell).toBe(false); // above the 4000 ceiling: skip the week
    expect(r.binding).toBe("ceiling");
  });
  it("a moderately wet week sells at the fair price", () => {
    const ens = Array.from({ length: 10 }, (_, i) => [i < 2 ? 50 : 0, 0, 0, 0, 0, 0, 0]);
    const r = price(base({ ensemble: ens, history: Array(70).fill(0) }));
    // p = 0.7*0.2 = 0.14; fair = 0.14/2*1.25 = 0.0875 -> 875 bps
    expect(r.fairRateBps).toBe(875);
    expect(r.rateBps).toBe(875);
    expect(r.binding).toBe("none");
    expect(r.premium).toBe(350_000n);
  });
  it("the speed limit caps a sudden jump and says so", () => {
    const ens = Array.from({ length: 10 }, (_, i) => [i < 4 ? 50 : 0, 0, 0, 0, 0, 0, 0]);
    const r = price(base({ ensemble: ens, history: Array(70).fill(0), lastRateBps: 1000 }));
    expect(r.fairRateBps).toBe(1750);
    expect(r.rateBps).toBe(1250);
    expect(r.binding).toBe("step-up");
    expect(r.sell).toBe(true);
  });
  it("the speed limit holds a sudden drop up", () => {
    const r = price(base({ ensemble: members(5, Array(7).fill(0)), history: Array(70).fill(0), lastRateBps: 2000 }));
    expect(r.rateBps).toBe(1500);
    expect(r.binding).toBe("step-down");
  });
  it("expected loss is per rider in token units", () => {
    const ens = Array.from({ length: 10 }, (_, i) => [i < 5 ? 50 : 0, 0, 0, 0, 0, 0, 0]);
    const r = price(base({ ensemble: ens, history: Array(70).fill(0) }));
    expect(r.expectedLoss).toBe(BigInt(Math.ceil(0.35 * 2_000_000)));
  });
  it("climate alone drives the price when there is no forecast", () => {
    const hist = Array(70).fill(0).map((_, i) => (i % 10 === 0 ? 60 : 0)); // 10%/day
    const r = price(base({ history: hist, maxEvents: 3 }));
    expect(r.climateProbability).toBeCloseTo(0.1);
    expect(r.expectedEvents).toBeGreaterThan(0.6);
    expect(r.expectedEvents).toBeLessThan(0.7);
  });
});
