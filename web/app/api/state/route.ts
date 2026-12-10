import { NextResponse } from "next/server";
import type { Address } from "viem";
import { readPool } from "@/lib/state";

export const dynamic = "force-dynamic";
export const revalidate = 0;

let cache: { at: number; body: unknown } | null = null;

export async function GET() {
  const address = process.env.NEXT_PUBLIC_POOL_ADDRESS as Address | undefined;
  if (!address) return NextResponse.json({ error: "pool address not configured" }, { status: 503 });
  if (cache && Date.now() - cache.at < 8_000) return NextResponse.json(cache.body);
  try {
    const body = await readPool(address);
    cache = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (e) {
    if (cache) return NextResponse.json({ ...(cache.body as object), stale: true });
    return NextResponse.json({ error: "Aevum RPC is not answering right now. Retrying shortly." }, { status: 502 });
  }
}
