import { parseAbiItem, type Address } from "viem";
import { clients, DAY_STATUS, poolAbi } from "./chain";

const FROM_BLOCK_LOOKBACK = 900n; // Aevum RPC allows 1,000 blocks per getLogs call

export type ZoneView = {
  id: number;
  name: string;
  lat: number;
  lon: number;
  quote: null | {
    week: number;
    premium: string;
    payout: string;
    triggerMm: number;
    maxEvents: number;
    rateBps: number;
    expiresAt: number;
  };
  week: { premiums: string; paid: string; liability: string; riders: number; events: number };
  days: { day: number; date: string; rainA: number | null; rainB: number | null; status: string; readyAt: number }[];
  rainLockUntil: number;
};

export type PoolView = {
  address: Address;
  currentDay: number;
  week: number;
  genesis: number;
  dayLength: number;
  reserves: string;
  totalLiability: string;
  bond: string;
  paused: boolean;
  underwriter: Address;
  underwriterExpiresAt: number;
  lossRatioBps: number;
  policy: Record<string, string | number>;
  zones: ZoneView[];
  recent: { name: string; tx: string; block: string; args: Record<string, string> }[];
};

const fmt = (x: bigint) => x.toString();

type Ev = { name: string; tx: string; block: string; args: Record<string, string> };
const memory = new Map<string, Map<string, Ev>>();
const backfilled = new Set<string>();
function remember(addr: string, e: Ev) {
  if (!memory.has(addr)) memory.set(addr, new Map());
  memory.get(addr)!.set(`${e.tx}:${e.name}:${e.args.zoneId ?? ""}:${e.args.day ?? ""}:${e.args.source ?? ""}`, e);
}
function seen(addr: string): Ev[] {
  return [...(memory.get(addr)?.values() ?? [])].sort((a, b) => Number(BigInt(b.block) - BigInt(a.block)));
}

export async function readPool(address: Address): Promise<PoolView> {
  const { pub } = clients();
  const r = <T,>(functionName: string, args: readonly unknown[] = []) =>
    pub.readContract({ address, abi: poolAbi, functionName: functionName as any, args: args as any }) as Promise<T>;

  const [currentDay, genesis, dayLength, reserves, totalLiability, bond, paused, underwriter, uwExp, lr, policy, zoneCount] =
    await Promise.all([
      r<number>("currentDay"),
      r<bigint>("genesis"),
      r<number>("dayLength"),
      r<bigint>("reserves"),
      r<bigint>("totalLiability"),
      r<bigint>("bond"),
      r<boolean>("paused"),
      r<Address>("underwriter"),
      r<bigint>("underwriterExpiresAt"),
      r<bigint>("underwriterLossRatioBps"),
      r<Record<string, number | bigint>>("getPolicy"),
      r<number>("zoneCount"),
    ]);
  const week = Math.floor(currentDay / 7);
  const zones: ZoneView[] = [];
  for (let z = 0; z < zoneCount; z++) {
    const [name, lat, lon] = await r<[string, number, number, boolean]>("zones", [z]);
    // show this week's cover if sold, else next week's quote
    let qWeek = week;
    let q = await r<readonly [bigint, bigint, number, number, bigint, number, boolean]>("quotes", [z, week]);
    if (!q[6]) {
      qWeek = week + 1;
      q = await r("quotes", [z, week + 1]);
    }
    const zw = await r<readonly [bigint, bigint, bigint, bigint, number, number, boolean]>("zoneWeeks", [z, qWeek]);
    const days: ZoneView["days"] = [];
    for (let d = Math.max(0, currentDay - 6); d < currentDay; d++) {
      const info = await r<readonly [number, number, boolean, boolean, number, bigint]>("dayInfo", [z, d]);
      const t = (Number(genesis) + d * dayLength) * 1000;
      days.push({
        day: d,
        date: new Date(t).toISOString().slice(0, 10),
        rainA: info[2] ? info[0] / 10 : null,
        rainB: info[3] ? info[1] / 10 : null,
        status: DAY_STATUS[info[4]],
        readyAt: Number(info[5]),
      });
    }
    zones.push({
      id: z,
      name,
      lat: lat / 1e4,
      lon: lon / 1e4,
      quote: q[6]
        ? {
            week: qWeek,
            premium: fmt(q[0]),
            payout: fmt(q[1]),
            triggerMm: q[2] / 10,
            maxEvents: q[3],
            rateBps: q[5],
            expiresAt: Number(q[4]),
          }
        : null,
      week: { premiums: fmt(zw[0]), paid: fmt(zw[1]), liability: fmt(zw[2]), riders: zw[4], events: zw[5] },
      days: days.reverse(),
      rainLockUntil: Number(await r<bigint>("rainLockUntil", [z])),
    });
  }

  const latest = await pub.getBlockNumber();
  const events = [
    "event QuotePosted(uint32 indexed zoneId, uint32 indexed week, uint128 premiumPerRider, uint128 payoutPerEvent, uint32 triggerTenthsMm, uint8 maxEvents, uint16 rateBps, uint64 expiresAt, string rationale)",
    "event CoverBought(uint32 indexed zoneId, uint32 indexed week, address indexed payer, uint32 riders, uint256 premium, uint256 liability)",
    "event ReportAccepted(uint32 indexed zoneId, uint32 indexed day, uint8 indexed source, uint32 rainTenthsMm, uint32 obsDate)",
    "event EventSettled(uint32 indexed zoneId, uint32 indexed day, uint32 riders, uint256 paid, uint256 unpaid)",
  ] as const;
  const logs = await pub
    .getLogs({
      address,
      events: events.map((e) => parseAbiItem(e)),
      fromBlock: latest > FROM_BLOCK_LOOKBACK ? latest - FROM_BLOCK_LOOKBACK : 0n,
      toBlock: latest,
    })
    .catch(() => []);
  const toEv = (l: any) => ({
    name: l.eventName as string,
    tx: l.transactionHash as string,
    block: String(l.blockNumber),
    args: Object.fromEntries(Object.entries(l.args ?? {}).map(([k, v]) => [k, String(v)])),
  });
  // The RPC only serves ~1,000 blocks per getLogs (~28 min on Aevum), so keep every event we have
  // seen in memory, and on a cold start walk back once to find the latest quotes and their rationale.
  for (const l of logs) remember(address, toEv(l));
  if (!backfilled.has(address)) {
    backfilled.add(address);
    let to = latest > FROM_BLOCK_LOOKBACK ? latest - FROM_BLOCK_LOOKBACK - 1n : -1n;
    for (let i = 0; i < 120 && to > 0n && !seen(address).some((e) => e.name === "QuotePosted"); i++) {
      const from = to > FROM_BLOCK_LOOKBACK ? to - FROM_BLOCK_LOOKBACK : 0n;
      const older = await pub.getLogs({ address, events: events.map((e) => parseAbiItem(e)), fromBlock: from, toBlock: to }).catch(() => []);
      for (const l of older) remember(address, toEv(l));
      to = from - 1n;
    }
  }
  const recent = seen(address).slice(0, 30);

  return {
    address,
    currentDay,
    week,
    genesis: Number(genesis),
    dayLength,
    reserves: fmt(reserves),
    totalLiability: fmt(totalLiability),
    bond: fmt(bond),
    paused,
    underwriter,
    underwriterExpiresAt: Number(uwExp),
    lossRatioBps: Number(lr),
    policy: Object.fromEntries(Object.entries(policy).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])),
    zones,
    recent,
  };
}
