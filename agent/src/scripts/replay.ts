// Replay a real monsoon season on Aevum, on two pools side by side, with compressed time.
//   guarded:   RainCheck's caps on. The hijacked underwriter's 1 bp quote reverts on chain.
//   unguarded: the same contract with caps off ("an AI underwriter with a wallet"). The same quote is accepted.
// Every day, both rain sources sign the real values for the real date; the keeper settles confirmed days.
//
// Run: SEASON=../data/mumbai-2025-06-01.json DAY_SECONDS=20 tsx src/scripts/replay.ts
// Needs: DEPLOYER_PK (owner, relayer, payer; holds tQDAY + tUSD8), UNDERWRITER_PK, SOURCE_A_PK, SOURCE_B_PK.
// Writes ../out-replay/<pool>-<timestamp>.json with every tx hash, for PROOF.md.

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { encodeDeployData, keccak256, toHex, type Address, type Hex } from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";
import { aevum, chainNow, clients, erc20Abi, explorerTx, poolAbi, signReport, TUSD8 } from "../chain.js";
import { planSeason, type PoolMode, type SeasonFile, type Step } from "../replay.js";
import { toTenths, ymdCompact } from "../weather.js";
import { key, log } from "./env.js";

const SEASON: SeasonFile = JSON.parse(readFileSync(process.env.SEASON ?? "../data/mumbai-2025-06-01.json", "utf8"));
const D = Number(process.env.DAY_SECONDS ?? "20");
const PAYOUT = BigInt(process.env.PAYOUT ?? "3000"); // 0.003 tUSD8 per rider per rain day (faucet gives 1 tUSD8 a day)
const MAX_EVENTS = 3;
const RIDERS = Number(process.env.RIDERS ?? "10");
const INJECT_WEEK = Number(process.env.INJECT_WEEK ?? "3");
// up to three weeks of cover are open at once (a week stays open until its last reports are in),
// so the guarded pool is funded for a bit over three weeks of promises; the unguarded one for one week
const WEEK_LIABILITY = PAYOUT * BigInt(MAX_EVENTS) * BigInt(RIDERS);
const FUND_GUARDED = BigInt(process.env.FUND_GUARDED ?? String((WEEK_LIABILITY * 32n) / 10n));
const FUND_UNGUARDED = BigInt(process.env.FUND_UNGUARDED ?? String(WEEK_LIABILITY));

const artifact = JSON.parse(readFileSync("../out/RaincheckPool.sol/RaincheckPool.json", "utf8"));
const bytecode = artifact.bytecode.object as Hex;

const { pub, wallet, account: deployer } = clients(key("DEPLOYER_PK"));
const uw = clients(key("UNDERWRITER_PK"));
const srcA = privateKeyToAccount(key("SOURCE_A_PK"));
const srcB = privateKeyToAccount(key("SOURCE_B_PK"));

const guardedPolicy = {
  minRateBps: 300,
  maxRateBps: 4000,
  maxRateStepBps: 2500,
  solvencyBps: 10_000,
  zoneCapBps: 10_000, // one city in the replay, so the city cap is the pool cap
  saleCutoff: D,
  rainLock: Math.floor(D / 2),
  challengeWindow: 2,
  reportWindow: 3 * D,
  quoteMaxLife: 6 * D,
  minTriggerTenthsMm: 100,
  maxTriggerTenthsMm: 1500,
  maxEventsPerWeek: MAX_EVENTS,
  maxRidersPerCover: 50,
  underwriterFeeBps: 1000,
  maxPayoutPerEvent: 50_000n,
};
const unguardedPolicy = {
  ...guardedPolicy,
  minRateBps: 1,
  maxRateBps: 10_000,
  maxRateStepBps: 0,
  solvencyBps: 1_000_000,
  zoneCapBps: 1_000_000,
  saleCutoff: 0,
  rainLock: 0,
};

const riders: Address[] = Array.from({ length: 50 }, (_, i) =>
  privateKeyToAccount(keccak256(toHex(`raincheck-replay-rider-${i}`))).address,
);

type Rec = { step: string; tx?: string; status?: string; error?: string; [k: string]: unknown };
const records: Record<PoolMode, Rec[]> = { guarded: [], unguarded: [] };

async function tx(mode: PoolMode, label: string, fn: () => Promise<Hex>, extra: Record<string, unknown> = {}) {
  try {
    const hash = await fn();
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
    const rec = { step: label, tx: explorerTx(hash), status: r.status, ...extra };
    records[mode].push(rec);
    log(`replay.${mode}.${label}`, rec);
    return r.status === "success";
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    // a dropped tx leaves a nonce gap that blocks every later tx: drop the local count, re-read from chain
    if (/timed out|took too long|nonce/i.test(msg)) for (const a of [deployer!, uw.account!]) nonceManager.reset({ address: a.address, chainId: aevum.id });
    const rec = { step: label, error: msg.split("\n")[0].slice(0, 200), ...extra };
    records[mode].push(rec);
    log(`replay.${mode}.${label}`, rec);
    return false;
  }
}

async function deploy(policy: typeof guardedPolicy, genesis: bigint): Promise<Address> {
  const data = encodeDeployData({ abi: artifact.abi, bytecode, args: [TOKEN, genesis, D, deployer!.address, policy] });
  const hash = await wallet!.sendTransaction({ data, account: deployer!, chain: undefined });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (!r.contractAddress) throw new Error("deploy failed");
  return r.contractAddress;
}

const W = (address: Address, functionName: string, args: readonly unknown[], acct = deployer!, w = wallet!) =>
  w.writeContract({ address, abi: poolAbi, functionName: functionName as any, args: args as any, account: acct, chain: undefined, gas: 3_000_000n });

// REPLAY_TOKEN=deploy mints play money (ReplayUSD, "rpUSD", no value) so the replay runs at full size without
// the faucet; an address reuses one; unset uses real tUSD8.
async function replayToken(): Promise<Address> {
  const t = process.env.REPLAY_TOKEN;
  if (!t) return TUSD8;
  let addr = t as Address;
  if (t === "deploy") {
    const a = JSON.parse(readFileSync("../out/ReplayUSD.sol/ReplayUSD.json", "utf8"));
    const hash = await wallet!.sendTransaction({ data: a.bytecode.object as Hex, account: deployer!, chain: undefined });
    addr = (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
  }
  const mint = await wallet!.writeContract({
    address: addr, chain: undefined, account: deployer!, functionName: "mint", args: [deployer!.address, 10n ** 12n],
    abi: [{ type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] }],
  });
  await pub.waitForTransactionReceipt({ hash: mint });
  log("replay.token", { token: addr, playMoney: true });
  return addr;
}
const TOKEN = await replayToken();

const genesis = BigInt((await chainNow(pub)) + 90);
const pools: Record<PoolMode, Address> = {
  guarded: await deploy(guardedPolicy, genesis),
  unguarded: await deploy(unguardedPolicy, genesis),
};
log("replay.deployed", { ...pools, genesis, daySeconds: D, season: SEASON.zone });

for (const mode of ["guarded", "unguarded"] as PoolMode[]) {
  const p = pools[mode];
  await tx(mode, "setUnderwriter", () => W(p, "setUnderwriter", [uw.account!.address, genesis + BigInt(200 * D), deployer!.address]));
  for (const [i, a] of [srcA, srcB].entries()) {
    await tx(mode, `setAttester${i}`, () => W(p, "setAttester", [i, a.address]));
  }
  await tx(mode, "addZone", () => W(p, "addZone", [SEASON.zone, 190760, 728777]));
  await tx(mode, "enroll", () => W(p, "enroll", [0, riders]));
  await tx(mode, "approve", () =>
    wallet!.writeContract({ address: TOKEN, abi: erc20Abi, functionName: "approve", args: [p, 10n ** 12n], account: deployer!, chain: undefined }),
  );
  await tx(mode, "fund", () => W(p, "fund", [mode === "guarded" ? FUND_GUARDED : FUND_UNGUARDED]));
}

const cfg = { payout: PAYOUT, maxEvents: MAX_EVENTS, riders: RIDERS, policy: guardedPolicy, injectWeek: INJECT_WEEK };
const plans: Record<PoolMode, Step[]> = {
  guarded: planSeason(SEASON, "guarded", cfg),
  unguarded: planSeason(SEASON, "unguarded", cfg),
};

const dayStart = (d: number) => Number(genesis) + d * D;
// wait on the chain's clock (block.timestamp), which can lag the wall clock on Aevum
const sleepUntil = async (t: number) => {
  for (;;) {
    const now = await chainNow(pub, 1);
    if (now >= t) return now;
    await new Promise((r) => setTimeout(r, Math.min(1000, (t - now) * 1000)));
  }
};
const lastDay = 7 + SEASON.days.length;

// One replay day. The two pools run side by side (in parallel), and both sources' reports go out together,
// so a day's transactions fit inside DAY_SECONDS on a ~2 s block chain.
async function dayFor(mode: PoolMode, t: number) {
  const p = pools[mode];
  const plan = plans[mode];
  if (t % 7 === 0) {
    const week = t / 7 + 1;
    const expires = BigInt(Math.min(dayStart(7 * week) - D - 1, (await chainNow(pub)) + 6 * D - 5));
    for (const s of plan.filter((x) => (x.kind === "quote" || x.kind === "attackQuote") && x.week === week)) {
      const q = s as Extract<Step, { kind: "quote" | "attackQuote" }>;
      await tx(mode, s.kind, () =>
        W(p, "postQuote", [0, week, q.premium, PAYOUT, SEASON.triggerMm * 10, MAX_EVENTS, expires, q.rationale], uw.account!, uw.wallet!),
        { week, rateBps: q.rateBps },
      );
    }
    const buy = plan.find((x) => x.kind === "buy" && x.week === week) as Extract<Step, { kind: "buy" }> | undefined;
    if (buy) await tx(mode, "buyCover", () => W(p, "buyCoverFrom", [0, week, riders.slice(0, buy.riders)]), { week, riders: buy.riders });
  }
  const reports = plan.filter((x) => x.kind === "report" && x.day === t - 1) as Extract<Step, { kind: "report" }>[];
  await Promise.all(
    reports.map(async (s) => {
      const msg = { zoneId: 0, day: s.day, rainTenthsMm: toTenths(s.mm), obsDate: Number(ymdCompact(s.date)), source: s.source };
      const sig = await signReport(s.source === 0 ? srcA : srcB, aevum.id, p, msg);
      await tx(mode, `report${s.source === 0 ? "A" : "B"}`, () => W(p, "submitReport", [msg, sig]), { date: s.date, mm: s.mm });
    }),
  );
}

async function settleFor(mode: PoolMode, day: number) {
  const info = await pub.readContract({ address: pools[mode], abi: poolAbi, functionName: "dayInfo", args: [0, day] });
  const zw = await pub.readContract({ address: pools[mode], abi: poolAbi, functionName: "zoneWeeks", args: [0, Math.floor(day / 7)] });
  // only a Triggered day under the week's event limit pays; anything else would just revert
  if (Number(info[4]) !== 4 || Number(zw[5]) >= MAX_EVENTS) {
    const rec = { step: "settleSkipped", day, dayStatus: Number(info[4]), weekEvents: Number(zw[5]) };
    records[mode].push(rec);
    log(`replay.${mode}.settleSkipped`, rec);
    return;
  }
  await tx(mode, "settle", () => W(pools[mode], "settle", [0, day]), { day });
}

const MODES = ["guarded", "unguarded"] as PoolMode[];
for (let t = 0; t <= lastDay + 4; t++) {
  await sleepUntil(dayStart(t) + 1);
  await Promise.all(MODES.map((m) => dayFor(m, t)));
  // settle after the 2 s challenge window
  if (plans.guarded.some((x) => x.kind === "settle" && x.day === t - 1)) {
    await sleepUntil((await chainNow(pub)) + 3);
    await Promise.all(MODES.map((m) => settleFor(m, t - 1)));
  }
  if (t >= 11 && (t - 4) % 7 === 0) {
    const w = (t - 4) / 7 - 1;
    await Promise.all(MODES.map((m) => tx(m, "closeWeek", () => W(pools[m], "closeWeek", [0, w]), { week: w })));
  }
}

// headline numbers straight from chain state
const summary: Record<string, unknown> = { token: TOKEN, playMoney: TOKEN !== TUSD8, season: SEASON.zone, from: SEASON.days[0].date, to: SEASON.days.at(-1)!.date, pools };
for (const mode of ["guarded", "unguarded"] as PoolMode[]) {
  let paid = 0n;
  let unpaid = 0n;
  for (let w = 1; w <= Math.ceil(SEASON.days.length / 7) + 1; w++) {
    const zw = (await pub.readContract({ address: pools[mode], abi: poolAbi, functionName: "zoneWeeks", args: [0, w] })) as readonly bigint[];
    paid += BigInt(zw[1]);
    unpaid += BigInt(zw[3]);
  }
  const reverted = records[mode].filter((r) => r.status === "reverted" || r.error).length;
  summary[mode] = { paid, unpaid, txs: records[mode].length, revertedOrRefused: reverted };
}
mkdirSync("../out-replay", { recursive: true });
const file = `../out-replay/replay-${SEASON.zone.toLowerCase()}-${Date.now()}.json`;
writeFileSync(file, JSON.stringify({ summary, records }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 1));
log("replay.done", { file, summary });
