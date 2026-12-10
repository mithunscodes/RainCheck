import type { Address, Hex } from "viem";

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name} (see .env.example)`);
  return v;
}

export const poolAddress = () => need("POOL_ADDRESS") as Address;
export const key = (name: string) => need(name) as Hex;

export function log(event: string, data: Record<string, unknown> = {}) {
  // one JSON line per event: easy to tail in CloudWatch and to paste into PROOF.md
  console.log(
    JSON.stringify({ t: new Date().toISOString(), event, ...data }, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}
