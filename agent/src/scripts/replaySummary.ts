// Rebuilds the replay summary from chain state plus a replay log (JSONL), for a run that
// was cut short. Usage: GUARDED=0x.. UNGUARDED=0x.. LOG=/tmp/replay.log npx tsx src/scripts/replaySummary.ts
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import type { Address } from "viem";
import { clients, poolAbi } from "../chain.js";
import { key } from "./env.js";

const { pub } = clients(key("DEPLOYER_PK"));
const pools = { guarded: process.env.GUARDED as Address, unguarded: process.env.UNGUARDED as Address };
const lines = readFileSync(process.env.LOG!, "utf8").split("\n").filter((l) => l.startsWith("{"));
const records: Record<string, any[]> = { guarded: [], unguarded: [] };
for (const l of lines) {
  const r = JSON.parse(l);
  const m = /^replay\.(guarded|unguarded)\.(\w+)$/.exec(r.event ?? "");
  if (m) records[m[1]].push(r);
}
const lastOk = lines.map((l) => JSON.parse(l)).filter((r) => r.status === "success" && r.date).at(-1);
const summary: Record<string, unknown> = { season: "Mumbai", pools, completedThrough: lastOk?.date, note: "run stopped early: Aevum dropped relayer txs after this date" };
for (const mode of ["guarded", "unguarded"] as const) {
  let paid = 0n, unpaid = 0n;
  for (let w = 1; w <= 18; w++) {
    const zw = (await pub.readContract({ address: pools[mode], abi: poolAbi, functionName: "zoneWeeks", args: [0, w] })) as readonly bigint[];
    paid += BigInt(zw[1]);
    unpaid += BigInt(zw[3]);
  }
  const settles = records[mode].filter((r) => r.step === "settle" && r.status === "success").length;
  summary[mode] = { paid, unpaid, settles, txs: records[mode].length, revertedOrRefused: records[mode].filter((r) => r.status === "reverted" || r.error).length };
}
mkdirSync("../out-replay", { recursive: true });
const file = `../out-replay/replay-mumbai-${Date.now()}.json`;
writeFileSync(file, JSON.stringify({ summary, records }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 1));
console.log(JSON.stringify({ file, summary }, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
