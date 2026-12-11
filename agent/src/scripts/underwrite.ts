// Weekly job: for each zone, price next week's cover with the AI underwriter and post it on chain.
// Run: tsx src/scripts/underwrite.ts [--bulletin "text"] [--dry]

import { chainNow, clients, explorerTx, poolAbi, selectorToError, ERROR_TEXT } from "../chain.js";
import { climateWeek, ensembleWeek } from "../weather.js";
import { activeModel, modelLabel, pickLlm, underwrite } from "../underwriter.js";
import { ZONES } from "../zones.js";
import { key, log, poolAddress } from "./env.js";
import type { Hex } from "viem";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const bi = args.indexOf("--bulletin");
const bulletin = bi >= 0 ? args[bi + 1] : undefined;
const PAYOUT = BigInt(process.env.PAYOUT_PER_DAY ?? "4000"); // 0.004 tUSD8 per rain day: the faucet gives 1 tUSD8 a day
const MAX_EVENTS = Number(process.env.MAX_EVENTS ?? "3");

const pool = poolAddress();
const { pub, wallet, account } = clients(key("UNDERWRITER_PK"));
const llm = process.env.NO_LLM ? undefined : pickLlm();

const policy = await pub.readContract({ address: pool, abi: poolAbi, functionName: "getPolicy" });
const today = await pub.readContract({ address: pool, abi: poolAbi, functionName: "currentDay" });
const week = Math.floor(today / 7) + 1;
const ws = await pub.readContract({ address: pool, abi: poolAbi, functionName: "weekStart", args: [week] });
const weekStartIso = new Date(Number(ws) * 1000).toISOString().slice(0, 10);
const zoneCount = await pub.readContract({ address: pool, abi: poolAbi, functionName: "zoneCount" });

for (let z = 0; z < zoneCount; z++) {
  const [name, lat1e4, lon1e4, active] = await pub.readContract({
    address: pool,
    abi: poolAbi,
    functionName: "zones",
    args: [z],
  });
  if (!active) continue;
  const cfg = ZONES.find((x) => x.name === name);
  const pt = { lat: lat1e4 / 1e4, lon: lon1e4 / 1e4, tz: "UTC" };
  const [ensemble, history, lastRate] = await Promise.all([
    ensembleWeek(pt, weekStartIso),
    climateWeek(pt, weekStartIso, 10),
    pub.readContract({ address: pool, abi: poolAbi, functionName: "lastRateBps", args: [z] }),
  ]);
  const res = await underwrite(
    {
      zoneName: name,
      week,
      weekStartIso,
      bulletin,
      pricing: {
        ensemble,
        history,
        triggerMm: cfg?.triggerMm ?? 35,
        maxEvents: MAX_EVENTS,
        payout: PAYOUT,
        policy: { minRateBps: policy.minRateBps, maxRateBps: policy.maxRateBps, maxRateStepBps: policy.maxRateStepBps },
        lastRateBps: lastRate,
      },
    },
    llm,
  );
  // say on chain which model wrote the price, so the rationale can be checked against the model
  if (res.source === "model") res.decision.rationale = `[${modelLabel()}] ${res.decision.rationale}`.slice(0, 600);
  log("underwrite.decision", {
    zone: name,
    model: res.source === "model" ? `${activeModel().provider}:${activeModel().model}` : "formula",
    week,
    source: res.source,
    sell: res.decision.sell,
    rateBps: res.decision.rateBps,
    fairRateBps: res.numbers.fairRateBps,
    expectedEvents: res.numbers.expectedEvents,
    precheck: res.precheck,
    rationale: res.decision.rationale,
  });
  if (!res.decision.sell || dry) continue;

  const nowS = BigInt(await chainNow(pub));
  let expires = ws - BigInt(policy.saleCutoff);
  const maxLife = nowS + BigInt(policy.quoteMaxLife) - 60n;
  if (expires > maxLife) expires = maxLife;
  const qArgs = [
    z,
    week,
    res.premium,
    PAYOUT,
    Math.round((cfg?.triggerMm ?? 35) * 10),
    MAX_EVENTS,
    expires,
    res.decision.rationale,
  ] as const;
  const check = (await pub.readContract({
    address: pool,
    abi: poolAbi,
    functionName: "checkQuote",
    args: [account!.address, ...qArgs.slice(0, 7)] as any,
  })) as Hex;
  const err = selectorToError(check);
  if (err && !args.includes("--send-anyway")) {
    log("underwrite.refused_by_pool_precheck", { zone: name, error: err, meaning: ERROR_TEXT[err] });
    continue;
  }
  try {
    const hash = await wallet!.writeContract({
      address: pool,
      abi: poolAbi,
      functionName: "postQuote",
      args: qArgs as any,
      chain: undefined,
      account: account!,
      gas: 400_000n, // fixed gas so a refused quote still lands as a reverted tx (on-chain proof)
    });
    const rcpt = await pub.waitForTransactionReceipt({ hash });
    log("underwrite.posted", { zone: name, week, status: rcpt.status, tx: explorerTx(hash) });
  } catch (e) {
    log("underwrite.error", { zone: name, error: String(e).slice(0, 300) });
  }
}
