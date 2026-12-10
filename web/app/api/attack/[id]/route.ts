import { NextResponse } from "next/server";
import { ATTACKS, runAttack, type AttackId } from "@/lib/attacks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const lastRun = new Map<string, number>();

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ATTACKS.some((a) => a.id === id)) return NextResponse.json({ error: "unknown attack" }, { status: 404 });
  // a little rate limit so the faucet-funded relayer isn't drained
  const prev = lastRun.get(id) ?? 0;
  if (Date.now() - prev < 15_000) return NextResponse.json({ error: "That attack just ran. Try again in a few seconds." }, { status: 429 });
  lastRun.set(id, Date.now());
  try {
    return NextResponse.json(await runAttack(id as AttackId));
  } catch (e) {
    return NextResponse.json({ error: "The attack lab could not reach Aevum. Try again shortly." }, { status: 502 });
  }
}
