// One-time setup of the "attack it yourself" lab pool: same contract, same caps as the live pool, real UTC days.
// Every attack button targets week LAB_WEEK (far in the future), so the lab never goes stale between judges.
// Run: DEPLOYER_PK=.. LAB_UNDERWRITER_PK=.. SOURCE_A_PK=.. SOURCE_B_PK=.. tsx src/scripts/setupLab.ts
// Prints the env block for the web app (LAB_POOL_ADDRESS, LAB_WEEK, LAB_OLD_REPORT).

import { readFileSync } from "node:fs";
import { encodeDeployData, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, chainNow, clients, erc20Abi, explorerTx, poolAbi, signReport, TUSD8 } from "../chain.js";
import { key, log } from "./env.js";

const LAB_WEEK = Number(process.env.LAB_WEEK ?? "40");
const FUND = BigInt(process.env.LAB_FUND ?? "50000"); // 0.05 tUSD8
const DAY = 86_400;

const artifact = JSON.parse(readFileSync("../out/RaincheckPool.sol/RaincheckPool.json", "utf8"));
const { pub, wallet, account: deployer } = clients(key("DEPLOYER_PK"));
const uw = privateKeyToAccount(key("LAB_UNDERWRITER_PK"));
const uwc = clients(key("LAB_UNDERWRITER_PK"));
const srcA = privateKeyToAccount(key("SOURCE_A_PK"));
const srcB = privateKeyToAccount(key("SOURCE_B_PK"));

const policy = {
  minRateBps: 300,
  maxRateBps: 4000,
  maxRateStepBps: 2500,
  solvencyBps: 10_000,
  zoneCapBps: 6000,
  saleCutoff: 6 * 3600,
  rainLock: 2 * DAY,
  challengeWindow: 3600,
  reportWindow: 400 * DAY, // long, so replaying the old report is refused as a duplicate, not as late
  quoteMaxLife: 365 * DAY, // the lab's standing quote stays valid through judging
  minTriggerTenthsMm: 100,
  maxTriggerTenthsMm: 1500,
  maxEventsPerWeek: 3,
  maxRidersPerCover: 50,
  underwriterFeeBps: 1000,
  maxPayoutPerEvent: 50_000n,
};

const send = async (label: string, p: Promise<Hex>) => {
  const hash = await p;
  const r = await pub.waitForTransactionReceipt({ hash });
  log(`lab.${label}`, { status: r.status, tx: explorerTx(hash) });
  if (r.status !== "success") throw new Error(`${label} reverted`);
  return r;
};
const W = (fn: string, args: readonly unknown[], acct = deployer!, w = wallet!) =>
  w.writeContract({ address: lab, abi: poolAbi, functionName: fn as any, args: args as any, account: acct, chain: undefined });

const now = await chainNow(pub);
const genesis = BigInt(Math.floor(now / DAY) * DAY - 2 * DAY); // day 0 and day 1 are already over
const dr = await send(
  "deploy",
  wallet!.sendTransaction({
    data: encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, args: [TUSD8, genesis, DAY, deployer!.address, policy] }),
    account: deployer!,
    chain: undefined,
  }),
);
const lab = dr.contractAddress as Address;
await send("setAttesterA", W("setAttester", [0, srcA.address]));
await send("setAttesterB", W("setAttester", [1, srcB.address]));
await send("setUnderwriter", W("setUnderwriter", [uw.address, BigInt(now + 365 * DAY), deployer!.address]));
await send("addZone", W("addZone", ["Lab (Mumbai)", 190760, 728777]));
await send("approve", wallet!.writeContract({ address: TUSD8, abi: erc20Abi, functionName: "approve", args: [lab, FUND], account: deployer!, chain: undefined }));
await send("fund", W("fund", [FUND]));

// standing quote: 0.01 payout, 3 events, 10% rate. 50 riders would need 1.5 tUSD8 of backing, far above reserves.
const ws = Number(await pub.readContract({ address: lab, abi: poolAbi, functionName: "weekStart", args: [LAB_WEEK] }));
const expires = BigInt(Math.min(ws - policy.saleCutoff, now + policy.quoteMaxLife - 600));
await send("quote", W("postQuote", [0, LAB_WEEK, 3000n, 10_000n, 350, 3, expires, "Lab standing quote: 10% of max loss."], uw, uwc.wallet!));

// one genuine source-A report for day 0, accepted now; the replay attack re-sends exactly this
const msg = { zoneId: 0, day: 0, rainTenthsMm: 0, obsDate: Number(new Date(Number(genesis) * 1000).toISOString().slice(0, 10).replaceAll("-", "")), source: 0 };
const sig = await signReport(srcA, aevum.id, lab, msg);
await send("genuineReport", W("submitReport", [msg, sig]));

console.log("\n# web env for the attack lab");
console.log(`LAB_POOL_ADDRESS=${lab}`);
console.log(`LAB_WEEK=${LAB_WEEK}`);
console.log(`LAB_OLD_REPORT='${JSON.stringify({ msg, sig })}'`);
