// Pure pricing maths for the underwriter. No network, no keys: easy to test and to explain.

export const BPS = 10_000;

export type PricingPolicy = {
  minRateBps: number;
  maxRateBps: number;
  maxRateStepBps: number; // 0 = no limit
};

export type PricingInput = {
  /** ensemble[member][day] = forecast rain in mm for each of the 7 days of the cover week */
  ensemble: number[][];
  /** past daily rain (mm) for the same calendar week in earlier years, flattened */
  history: number[];
  triggerMm: number;
  maxEvents: number;
  /** payout per rider per trigger day, in token base units (6 decimals) */
  payout: bigint;
  policy: PricingPolicy;
  lastRateBps: number; // 0 when the zone has never been quoted
  loading?: number; // safety margin on top of expected loss, default 0.25
  ensembleWeight?: number; // how much to trust the forecast vs climate history, default 0.7
};

export type PricingResult = {
  dayProbabilities: number[];
  climateProbability: number;
  expectedEvents: number;
  expectedLoss: bigint; // per rider
  fairRateBps: number; // before pool limits
  rateBps: number; // after pool limits
  premium: bigint; // per rider
  binding: "none" | "floor" | "ceiling" | "step-up" | "step-down";
  sell: boolean; // false when the honest price is above what the pool lets us charge
  reason: string;
};

/** Share of values at or above a threshold. */
export function exceedance(values: number[], threshold: number): number {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length === 0) return 0;
  return v.filter((x) => x >= threshold).length / v.length;
}

/** P(rain >= trigger) for each day, blending ensemble members with climate history. */
export function dayProbabilities(
  ensemble: number[][],
  history: number[],
  triggerMm: number,
  ensembleWeight = 0.7,
): { days: number[]; climate: number } {
  const climate = exceedance(history, triggerMm);
  const nDays = ensemble.length > 0 ? Math.max(...ensemble.map((m) => m.length)) : 7;
  const days: number[] = [];
  for (let d = 0; d < nDays; d++) {
    const col = ensemble.map((m) => m[d]).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    if (col.length === 0) {
      days.push(climate);
      continue;
    }
    const pEns = exceedance(col, triggerMm);
    days.push(clamp01(ensembleWeight * pEns + (1 - ensembleWeight) * climate));
  }
  return { days, climate };
}

/** Exact distribution of the number of trigger days (Poisson-binomial), returns E[min(K, cap)]. */
export function expectedCappedEvents(p: number[], cap: number): number {
  let dist = [1];
  for (const pi of p) {
    const next = new Array(dist.length + 1).fill(0);
    for (let k = 0; k < dist.length; k++) {
      next[k] += dist[k] * (1 - pi);
      next[k + 1] += dist[k] * pi;
    }
    dist = next;
  }
  let e = 0;
  for (let k = 0; k < dist.length; k++) e += Math.min(k, cap) * dist[k];
  return e;
}

export function rateBps(premium: bigint, payout: bigint, maxEvents: number): number {
  const maxLoss = payout * BigInt(maxEvents);
  if (maxLoss === 0n) return 0;
  return Number((premium * BigInt(BPS)) / maxLoss);
}

/** The band the chain will accept for the next quote in this zone. Mirrors RaincheckPool.checkQuote. */
export function allowedBand(policy: PricingPolicy, lastRateBps: number): { lo: number; hi: number } {
  let lo = policy.minRateBps;
  let hi = policy.maxRateBps;
  if (policy.maxRateStepBps > 0 && lastRateBps > 0) {
    const stepHi = Math.floor((lastRateBps * (BPS + policy.maxRateStepBps)) / BPS);
    const stepLo = Math.floor((lastRateBps * (BPS - Math.min(policy.maxRateStepBps, BPS))) / BPS);
    hi = Math.min(hi, stepHi);
    lo = Math.max(lo, stepLo);
  }
  return { lo, hi };
}

/** Smallest premium whose on-chain rate (integer division) is >= rate. */
export function premiumForRate(rate: number, payout: bigint, maxEvents: number): bigint {
  const maxLoss = payout * BigInt(maxEvents);
  let p = (BigInt(rate) * maxLoss + BigInt(BPS) - 1n) / BigInt(BPS);
  // integer division on chain can round down; nudge until the chain computes exactly `rate` or more
  while (rateBps(p, payout, maxEvents) < rate) p += 1n;
  return p;
}

export function price(input: PricingInput): PricingResult {
  const loading = input.loading ?? 0.25;
  const { days, climate } = dayProbabilities(input.ensemble, input.history, input.triggerMm, input.ensembleWeight);
  const expectedEvents = expectedCappedEvents(days, input.maxEvents);
  const expectedLoss = BigInt(Math.ceil(expectedEvents * Number(input.payout)));
  const fair = (expectedEvents / input.maxEvents) * (1 + loading);
  const fairRateBps = Math.max(0, Math.ceil(fair * BPS - 1e-9)); // tolerate float noise (0.0875 * 1e4 = 875.0000000000001)
  const { lo, hi } = allowedBand(input.policy, input.lastRateBps);

  let rate = fairRateBps;
  let binding: PricingResult["binding"] = "none";
  let sell = true;
  let reason = `fair price ${fairRateBps} bps from ${expectedEvents.toFixed(2)} expected rain days`;
  if (lo > hi) {
    return {
      dayProbabilities: days,
      climateProbability: climate,
      expectedEvents,
      expectedLoss,
      fairRateBps,
      rateBps: 0,
      premium: 0n,
      binding: "ceiling",
      sell: false,
      reason: "no legal price: step limit and band do not overlap",
    };
  }
  if (rate < lo) {
    rate = lo;
    binding = lo === input.policy.minRateBps ? "floor" : "step-down";
    reason += `; raised to ${lo} bps (${binding})`;
  } else if (rate > hi) {
    if (hi === input.policy.maxRateBps) {
      // honest price is above the ceiling: selling at the ceiling would knowingly underprice risk
      sell = false;
      binding = "ceiling";
      rate = hi;
      reason += `; above the ${hi} bps ceiling, so skip this week`;
    } else {
      binding = "step-up";
      rate = hi;
      reason += `; capped at ${hi} bps by the weekly speed limit`;
    }
  }
  const premium = premiumForRate(rate, input.payout, input.maxEvents);
  return {
    dayProbabilities: days,
    climateProbability: climate,
    expectedEvents,
    expectedLoss,
    fairRateBps,
    rateBps: rateBps(premium, input.payout, input.maxEvents),
    premium,
    binding,
    sell,
    reason,
  };
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}
