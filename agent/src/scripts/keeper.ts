// Keeper: anyone may run it. Pays out confirmed rain days after the challenge window, closes finished weeks.
// Run: tsx src/scripts/keeper.ts

import { chainNow, clients, DAY_STATUS, explorerTx, poolAbi } from "../chain.js";
import { key, log, poolAddress } from "./env.js";

const { pub, wallet, account } = clients(key("RELAYER_PK"));
const pool = poolAddress();
const [today, zoneCount, policy, dayLength] = await Promise.all([
  pub.readContract({ address: pool, abi: poolAbi, functionName: "currentDay" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "zoneCount" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "getPolicy" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "dayLength" }),
]);
const now = BigInt(await chainNow(pub));
const lookback = Math.max(7, Math.ceil(policy.reportWindow / dayLength) + 2);

async function send(fn: "settle" | "closeWeek", args: readonly [number, number], what: Record<string, unknown>) {
  try {
    const hash = await wallet!.writeContract({ address: pool, abi: poolAbi, functionName: fn, args, chain: undefined, account: account! });
    const r = await pub.waitForTransactionReceipt({ hash });
    log(`keeper.${fn}`, { ...what, status: r.status, tx: explorerTx(hash) });
  } catch (e) {
    log(`keeper.${fn}_error`, { ...what, error: String(e).slice(0, 200) });
  }
}

for (let z = 0; z < zoneCount; z++) {
  for (let d = Math.max(0, today - lookback); d < today; d++) {
    const info = await pub.readContract({ address: pool, abi: poolAbi, functionName: "dayInfo", args: [z, d] });
    const status = DAY_STATUS[info[4]];
    if (status === "Triggered" && info[5] <= now) await send("settle", [z, d], { zone: z, day: d });
  }
  const thisWeek = Math.floor(today / 7);
  for (let w = Math.max(0, thisWeek - 3); w < thisWeek; w++) {
    const zw = await pub.readContract({ address: pool, abi: poolAbi, functionName: "zoneWeeks", args: [z, w] });
    if (zw[6] || zw[4] === 0) continue; // closed, or nothing sold
    const end = (await pub.readContract({ address: pool, abi: poolAbi, functionName: "dayStart", args: [w * 7 + 7] })) +
      BigInt(policy.reportWindow + policy.challengeWindow);
    if (now > end) await send("closeWeek", [z, w], { zone: z, week: w });
  }
}
