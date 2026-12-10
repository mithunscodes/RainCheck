// A rain source: reads one provider's daily total for a zone-day and signs it for the pool (EIP-712).
// Two of these run with separate keys and separate providers; the pool pays only when both agree.

import type { Address, Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { signReport, type ReportMsg } from "./chain.js";
import { nasaPower, openMeteoArchive, openMeteoRecent, toTenths, ymdCompact, type Fetch, type Point } from "./weather.js";

export type SourceId = 0 | 1;
export const SOURCE_NAMES = ["Open-Meteo", "NASA POWER"] as const;

/** Read rain for a set of UTC dates from one provider. Dates it can't serve yet are left out. */
export async function readRain(
  source: SourceId,
  p: Point,
  dates: string[],
  opts: { recent?: boolean; fetch?: Fetch } = {},
): Promise<Map<string, number>> {
  if (dates.length === 0) return new Map();
  const sorted = [...dates].sort();
  const start = sorted[0];
  const end = sorted[sorted.length - 1];
  const pt = { ...p, tz: "UTC" };
  if (source === 0) {
    return opts.recent ? openMeteoRecent(pt, 7, opts.fetch) : openMeteoArchive(pt, start, end, opts.fetch);
  }
  return nasaPower(pt, start, end, opts.fetch);
}

export type SignedReport = { msg: ReportMsg; sig: Hex };

export async function buildReport(
  account: PrivateKeyAccount,
  chainId: number,
  pool: Address,
  zoneId: number,
  day: number,
  source: SourceId,
  isoDate: string,
  rainMm: number,
): Promise<SignedReport> {
  const msg: ReportMsg = {
    zoneId,
    day,
    rainTenthsMm: toTenths(rainMm),
    obsDate: Number(ymdCompact(isoDate)),
    source,
  };
  return { msg, sig: await signReport(account, chainId, pool, msg) };
}

/** Chain day -> UTC calendar date, given the pool's genesis timestamp (seconds) and day length. */
export function dayToDate(genesis: bigint, dayLength: number, day: number): string {
  if (dayLength !== 86_400) throw new Error("dayToDate is for live pools; replays map days to dates explicitly");
  const t = Number(genesis) + day * 86_400;
  return new Date(t * 1000).toISOString().slice(0, 10);
}
