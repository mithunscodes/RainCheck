// Platform job: pay this week's premiums for its riders (B2B: the delivery platform buys cover for its fleet).
// Run: RIDERS=0xa,0xb,... [WEEK=n] [ZONES=0,1,2] tsx src/scripts/buyCover.ts
// Uses PAYER_PK (falls back to DEPLOYER_PK). Approves the pool for exactly the premium, then buyCoverFrom.

import type { Address } from "viem";
import { clients, erc20Abi, explorerTx, poolAbi, selectorToError, ERROR_TEXT, TUSD8 } from "../chain.js";
import { key, log, need, poolAddress } from "./env.js";

const pool = poolAddress();
const { pub, wallet, account } = clients(key(process.env.PAYER_PK ? "PAYER_PK" : "DEPLOYER_PK"));
const riders = need("RIDERS").split(",").map((s) => s.trim()).filter(Boolean) as Address[];
const today = await pub.readContract({ address: pool, abi: poolAbi, functionName: "currentDay" });
const week = process.env.WEEK ? Number(process.env.WEEK) : Math.floor(today / 7) + 1;
const zoneCount = await pub.readContract({ address: pool, abi: poolAbi, functionName: "zoneCount" });
const zones = process.env.ZONES ? process.env.ZONES.split(",").map(Number) : [...Array(zoneCount).keys()];

for (const z of zones) {
  const q = await pub.readContract({ address: pool, abi: poolAbi, functionName: "quotes", args: [z, week] });
  if (!q[6]) {
    log("cover.no_quote", { zone: z, week });
    continue;
  }
  const check = await pub.readContract({ address: pool, abi: poolAbi, functionName: "checkCover", args: [z, week, BigInt(riders.length)] });
  const err = selectorToError(check);
  if (err) {
    log("cover.refused_by_pool_precheck", { zone: z, week, error: err, meaning: ERROR_TEXT[err] });
    continue;
  }
  const premium = q[0] * BigInt(riders.length);
  try {
    const ah = await wallet!.writeContract({ address: TUSD8, abi: erc20Abi, functionName: "approve", args: [pool, premium], chain: undefined, account: account! });
    await pub.waitForTransactionReceipt({ hash: ah });
    const hash = await wallet!.writeContract({ address: pool, abi: poolAbi, functionName: "buyCoverFrom", args: [z, week, riders], chain: undefined, account: account! });
    const r = await pub.waitForTransactionReceipt({ hash });
    log("cover.bought", { zone: z, week, riders: riders.length, premium, status: r.status, tx: explorerTx(hash) });
  } catch (e) {
    log("cover.error", { zone: z, week, error: String(e).slice(0, 300) });
  }
}
