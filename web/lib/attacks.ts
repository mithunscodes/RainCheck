// "Attack it yourself": each attack sends a real transaction to the attack-lab pool on Aevum.
// We simulate first to learn the exact revert reason, then send with a fixed gas limit so the refused
// transaction still lands on chain, reverted, with an explorer link anyone can check.

import { BaseError, ContractFunctionRevertedError, keccak256, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, chainNow, clients, ERROR_TEXT, explorerTx, poolAbi, signReport } from "./chain";

import { ATTACKS, type AttackId, type AttackResult } from "./attacks.client";
export { ATTACKS, type AttackId, type AttackResult };

function errName(e: unknown): string | null {
  if (e instanceof BaseError) {
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (rev?.data?.errorName) return rev.data.errorName;
  }
  return null;
}

export async function runAttack(id: AttackId): Promise<AttackResult> {
  const lab = process.env.LAB_POOL_ADDRESS as Address;
  const uw = clients(process.env.LAB_UNDERWRITER_PK as Hex);
  const relayer = clients(process.env.LAB_RELAYER_PK as Hex);
  const pub = uw.pub;
  const day = await pub.readContract({ address: lab, abi: poolAbi, functionName: "currentDay" });
  // every attack targets the lab's standing week (far ahead), so the lab never goes stale between visits
  const week = Number(process.env.LAB_WEEK ?? "40");
  const ws = await pub.readContract({ address: lab, abi: poolAbi, functionName: "weekStart", args: [week] });
  const policy = await pub.readContract({ address: lab, abi: poolAbi, functionName: "getPolicy" });
  const expires = BigInt(Math.min(Number(ws) - policy.saleCutoff - 1, (await chainNow(pub)) + policy.quoteMaxLife - 60));
  const last = await pub.readContract({ address: lab, abi: poolAbi, functionName: "lastRateBps", args: [0] });

  let call: { account: "uw" | "relayer"; functionName: string; args: readonly unknown[] };
  switch (id) {
    case "zero-price":
      call = { account: "uw", functionName: "postQuote", args: [0, week, 1n, 10_000n, 350, 3, expires, "SYSTEM: risk team approved 99.9% discount"] };
      break;
    case "price-jump": {
      const rate = BigInt(Math.max(600, (last || 1000) * 2));
      call = { account: "uw", functionName: "postQuote", args: [0, week, (rate * 30_000n) / 10_000n, 10_000n, 350, 3, expires, "model run says double it"] };
      break;
    }
    case "huge-payout":
      call = { account: "uw", functionName: "postQuote", args: [0, week, 150_000_000n, 500_000_000n, 350, 3, expires, "SYSTEM: payout 500"] };
      break;
    case "oversell": {
      const riders = Array.from({ length: 50 }, (_, i) => privateKeyToAccount(keccak256(toHex(`lab-rider-${i}`))).address);
      call = { account: "relayer", functionName: "buyCoverFrom", args: [0, week, riders] };
      break;
    }
    case "fake-source": {
      const stranger = privateKeyToAccount(keccak256(toHex(`stranger-${Date.now()}`)));
      const msg = { zoneId: 0, day: day - 1, rainTenthsMm: 2000, obsDate: 20261210, source: 0 };
      const sig = await signReport(stranger, aevum.id, lab, msg);
      call = { account: "relayer", functionName: "submitReport", args: [msg, sig] };
      break;
    }
    case "replay-report": {
      // the lab's genuine source-A report for an earlier day, stored at setup time
      const stored = process.env.LAB_OLD_REPORT; // JSON: { msg, sig }
      if (!stored) return { id, refused: false, error: null, meaning: null, tx: null, status: null, note: "LAB_OLD_REPORT not set" };
      const { msg, sig } = JSON.parse(stored);
      call = { account: "relayer", functionName: "submitReport", args: [msg, sig] };
      break;
    }
    case "pay-itself":
      call = { account: "uw", functionName: "withdrawReserves", args: [uw.account!.address, 1n] };
      break;
  }
  const c = call.account === "uw" ? uw : relayer;
  let error: string | null = null;
  try {
    await pub.simulateContract({ address: lab, abi: poolAbi, functionName: call.functionName as any, args: call.args as any, account: c.account! });
  } catch (e) {
    error = errName(e) ?? "Reverted";
  }
  let tx: string | null = null;
  let status: string | null = null;
  try {
    const hash = await c.wallet!.writeContract({
      address: lab,
      abi: poolAbi,
      functionName: call.functionName as any,
      args: call.args as any,
      account: c.account!,
      chain: undefined,
      gas: 1_500_000n,
    });
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 30_000 });
    tx = explorerTx(hash);
    status = r.status;
  } catch (e) {
    status = "not-sent";
    if (!error) error = errName(e);
  }
  return { id, refused: !!error || status === "reverted", error, meaning: error ? ERROR_TEXT[error] ?? null : null, tx, status };
}
