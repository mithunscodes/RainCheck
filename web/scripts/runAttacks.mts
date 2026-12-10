// Fire every "attack it yourself" button once against the lab pool and save the on-chain results for PROOF.md.
// Run from web/: LAB_POOL_ADDRESS=.. LAB_WEEK=.. LAB_OLD_REPORT=.. LAB_UNDERWRITER_PK=.. LAB_RELAYER_PK=.. npx tsx scripts/runAttacks.mts
import { mkdirSync, writeFileSync } from "node:fs";
import { ATTACKS, runAttack } from "../lib/attacks.ts";

const results = [];
for (const a of ATTACKS) {
  const r = await runAttack(a.id as any);
  console.log(JSON.stringify(r));
  results.push({ ...r, title: (a as any).title ?? a.id });
}
mkdirSync("../out-replay", { recursive: true });
const file = `../out-replay/attacks-${Date.now()}.json`;
writeFileSync(file, JSON.stringify({ lab: process.env.LAB_POOL_ADDRESS, at: new Date().toISOString(), results }, null, 1));
console.log(file);
