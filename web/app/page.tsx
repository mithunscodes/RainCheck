"use client";

import { useCallback, useEffect, useState } from "react";
import type { PoolView } from "@/lib/state";
import { Scene, MiniCloud } from "./Scene";
import { ATTACKS, type AttackResult } from "@/lib/attacks.client";

const EXPLORER = "https://explorer-test.qday.info";
const usd = (x: string | number) => (Number(x) / 1e6).toFixed(2);

type Replay = {
  summary: {
    season: string;
    playMoney?: boolean;
    from: string;
    to: string;
    guarded: { paid: string; unpaid: string; txs: number; revertedOrRefused: number };
    unguarded: { paid: string; unpaid: string; txs: number; revertedOrRefused: number };
    pools: { guarded: string; unguarded: string };
  };
};

export default function Home() {
  const [pool, setPool] = useState<PoolView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/state", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Could not load the pool.");
      setPool(j);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    fetch("/replay.json").then((r) => (r.ok ? r.json() : null)).then(setReplay).catch(() => {});
    return () => clearInterval(t);
  }, [load]);

  const latestQuote = pool?.recent.find((e) => e.name === "QuotePosted");
  const riders = pool?.zones.reduce((a, z) => a + z.week.riders, 0) ?? 0;
  const paid = pool?.zones.reduce((a, z) => a + Number(z.week.paid), 0) ?? 0;
  const used = pool && Number(pool.reserves) > 0 ? Math.round((Number(pool.totalLiability) / Number(pool.reserves)) * 100) : 0;
  const rationale = latestQuote?.args.rationale ?? "";
  const formula = rationale.startsWith("Model unavailable");

  return (
    <>
      <header className="hero">
        <Scene />
        <div className="heroText">
          <div className="brand"><Drop /> RainCheck <span className="live"><b />live on Aevum</span></div>
          <h1>When it pours, riders still get paid.</h1>
          <p>Heavy rain in your zone? You get paid automatically. No claim forms.</p>
        </div>
      </header>

      <main>
        {err && <div className="banner">{err}</div>}

        <section className="stats">
          <div className="stat"><b>{pool ? riders : "…"}</b><span>riders covered this week</span></div>
          <div className="stat"><b>{pool ? usd(pool.reserves) : "…"}</b><span>tUSD8 in the pool</span></div>
          <div className="stat"><b>{pool ? usd(paid) : "…"}</b><span>paid out so far</span></div>
          <div className="stat wide">
            <div className="meter"><i style={{ width: `${Math.min(used, 100)}%` }} /></div>
            <span>Promises use <b>{used}%</b> of the pool. The contract never lets this pass 100%.</span>
          </div>
        </section>

        <h2>Watching the sky</h2>
        <section className="cities">
          {pool?.zones.map((z) => {
            const d = z.days[0];
            const rain = d ? Math.max(d.rainA ?? 0, d.rainB ?? 0) : 0;
            const trig = z.quote?.triggerMm ?? 35;
            const fill = Math.min(rain / trig, 1);
            return (
              <div className="city" key={z.id}>
                <div className="cityTop">
                  <div>
                    <h3>{z.name}</h3>
                    <p className="muted">{z.week.riders} riders covered</p>
                  </div>
                  <MiniCloud intensity={fill} />
                </div>
                <div className="gaugeRow">
                  <div className="gauge"><i style={{ height: `${Math.max(fill * 100, 4)}%` }} /><em style={{ bottom: "100%" }} /></div>
                  <div>
                    <b className="mm">{d && (d.rainA !== null || d.rainB !== null) ? `${rain} mm` : "No reading yet"}</b>
                    <p className="muted">Pays when both sources see over {trig}{"\u00a0"}mm</p>
                    <span className={`pill ${d?.status ?? "None"}`}>{label(d?.status ?? "None")}</span>
                  </div>
                </div>
              </div>
            );
          })}
          {!pool && !err && <p className="muted">Reading the pool from Aevum…</p>}
        </section>

        {pool && (
          <>
            <h2>The AI underwriter</h2>
            <section className="agent">
              <Bot />
              <div className="bubble">
                <p>
                  This week: {pool.zones.filter((z) => z.quote).map((z) => `${z.name} ${(z.quote!.rateBps / 100).toFixed(1)}%`).join(", ") || "no prices posted yet"}.
                </p>
                {rationale && <p className="why">{formula ? "Set by the safety formula: " + rationale.replace(/^Model unavailable, priced by formula: /, "") : `“${rationale}”`}</p>}
                <p className="muted">It can only set prices between {Number(pool.policy.minRateBps) / 100}% and {Number(pool.policy.maxRateBps) / 100}%. It can never touch the money.</p>
              </div>
            </section>
          </>
        )}

        {replay && (
          <>
            <h2>A real monsoon, replayed</h2>
            <section className="cities">
              <div className="city"><h3>With RainCheck</h3><b className="mm">{usd(replay.summary.guarded.paid)}</b><p className="muted">paid to riders, {usd(replay.summary.guarded.unpaid)} unpaid</p></div>
              <div className="city"><h3>Same AI, no limits</h3><b className="mm bad">{usd(replay.summary.unguarded.unpaid)}</b><p className="muted">owed to riders and never paid</p></div>
            </section>
            <p className="muted">
              {replay.summary.season} {replay.summary.from} to {replay.summary.to}, real rainfall, replayed on Aevum at 20 seconds a day.
              {replay.summary.playMoney && " The replay pools use rpUSD, a no-value replay token, so it can run at full size. The live pool above uses real tUSD8."}
            </p>
          </>
        )}

        <h2>Try to break it</h2>
        <p className="muted">Each button is a real attack on a test pool. Watch the contract say no.</p>
        <Attacks />

        {pool && (
          <details className="details">
            <summary>Show the on-chain details</summary>
            <p className="muted">
              Pool <a href={`${EXPLORER}/address/${pool.address}`} target="_blank">{pool.address.slice(0, 10)}…</a> · day {pool.currentDay} · days are UTC
            </p>
            {pool.zones.map((z) => (
              <div key={z.id}>
                <h3>{z.name}</h3>
                <table>
                  <thead><tr><th>Day</th><th>Open-Meteo</th><th>NASA</th><th>Result</th></tr></thead>
                  <tbody>
                    {z.days.map((d) => (
                      <tr key={d.day}>
                        <td>{d.date.slice(5)}</td>
                        <td>{d.rainA === null ? "–" : `${d.rainA} mm`}</td>
                        <td>{d.rainB === null ? "–" : `${d.rainB} mm`}</td>
                        <td><span className={`pill ${d.status}`}>{label(d.status)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            <h3>Audit trail</h3>
            <table>
              <tbody>
                {pool.recent.slice(0, 15).map((e) => (
                  <tr key={e.tx + e.name}>
                    <td>{e.name}</td>
                    <td className="mono">{summarise(e)}</td>
                    <td><a href={`${EXPLORER}/tx/${e.tx}`} target="_blank">{e.tx.slice(0, 8)}…</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}

        <footer>Rain data from Open-Meteo and NASA POWER. Test tokens on the QDay Aevum testnet.</footer>
      </main>
    </>
  );
}

const SHORT: Record<string, string> = {
  "zero-price": "Price it at zero",
  "price-jump": "Double the price",
  "huge-payout": "Promise a huge payout",
  oversell: "Oversell the pool",
  "fake-source": "Fake a rain report",
  "replay-report": "Replay an old report",
  "pay-itself": "Steal the pool",
};

function Attacks() {
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<{ title: string; story: string; r: AttackResult | { error: string } } | null>(null);
  return (
    <section className="attacks">
      <div className="chips">
        {ATTACKS.map((a) => (
          <button key={a.id} disabled={!!busy} className={busy === a.id ? "busy" : ""}
            onClick={async () => {
              setBusy(a.id);
              setRes(null);
              let r: AttackResult | { error: string };
              try {
                const x = await fetch(`/api/attack/${a.id}`, { method: "POST" });
                r = await x.json();
              } catch {
                r = { error: "Couldn't reach the attack lab. Try again." };
              }
              setRes({ title: SHORT[a.id] ?? a.title, story: a.story, r });
              setBusy(null);
            }}>
            {busy === a.id ? "Sending…" : SHORT[a.id] ?? a.title}
          </button>
        ))}
      </div>
      {res && (
        <div className={`verdict ${"id" in res.r && res.r.refused ? "ok" : "bad"}`}>
          <Shield />
          <div>
            <b>{"id" in res.r ? (res.r.refused ? "Blocked by the contract" : "Not blocked") : "Something went wrong"}</b>
            <p>{res.story}</p>
            <p className="muted">
              {"id" in res.r ? res.r.meaning ?? res.r.error : res.r.error}
              {"id" in res.r && res.r.tx && <> · <a href={res.r.tx} target="_blank">see it on the explorer</a></>}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

const DOLLAR = "M4.5 -4.5 Q4.5 -7.5 0 -7.5 Q-4.5 -7.5 -4.5 -3.8 Q-4.5 -0.8 0 0 Q4.5 0.8 4.5 3.8 Q4.5 7.5 0 7.5 Q-4.5 7.5 -4.5 4.5 M0 -10.5 V10.5";

function Drop() {
  return (
    <svg viewBox="0 0 64 64" width="34" height="34" aria-hidden="true">
      <g fill="#e3eaf6"><ellipse cx="32" cy="22" rx="23" ry="10" /><circle cx="23" cy="17" r="9.5" /><circle cx="37" cy="13.5" r="11.5" /></g>
      <g stroke="#7dffb7" strokeWidth="3.3" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {[[19, 43], [33, 50], [47, 42]].map(([x, y]) => <path key={x} d={DOLLAR} transform={`translate(${x} ${y}) rotate(20) scale(.82)`} />)}
      </g>
    </svg>
  );
}

function Bot() {
  return (
    <svg className="bot" viewBox="0 0 90 90" width="90" height="90" aria-hidden="true">
      <path d="M45 6 C24 6 14 20 14 34 L76 34 C76 20 66 6 45 6 Z" fill="#7cc8bd" />
      <path d="M45 6 V34" stroke="#5fb0a5" strokeWidth="2" />
      <path d="M45 34 V44" stroke="#5a6a88" strokeWidth="3" />
      <rect x="22" y="44" width="46" height="36" rx="16" fill="#eef3fb" stroke="#c9d3e4" strokeWidth="2" />
      <circle className="blink" cx="37" cy="60" r="4" fill="#2b3a55" />
      <circle className="blink" cx="53" cy="60" r="4" fill="#2b3a55" />
      <path d="M39 70 Q45 74 51 70" stroke="#2b3a55" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function Shield() {
  return (
    <svg className="shield" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">
      <path d="M24 4 L40 10 V22 C40 33 32 41 24 44 C16 41 8 33 8 22 V10 Z" fill="currentColor" opacity="0.18" />
      <path d="M24 4 L40 10 V22 C40 33 32 41 24 44 C16 41 8 33 8 22 V10 Z" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M16 24 L22 30 L33 18" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function label(s: string) {
  return (
    { None: "Watching the sky", Partial: "1 of 2 sources in", Dry: "Dry day", Disputed: "Sources disagree", Triggered: "Heavy rain, paying soon", Settled: "Riders paid", Vetoed: "Vetoed", NoCover: "No cover" } as Record<string, string>
  )[s] ?? s;
}

function summarise(e: { name: string; args: Record<string, string> }) {
  const a = e.args;
  switch (e.name) {
    case "QuotePosted": return `zone ${a.zoneId} week ${a.week}: ${(Number(a.rateBps) / 100).toFixed(1)}%`;
    case "CoverBought": return `zone ${a.zoneId} week ${a.week}: ${a.riders} riders`;
    case "ReportAccepted": return `zone ${a.zoneId} day ${a.day}: source ${a.source === "0" ? "Open-Meteo" : "NASA"} ${Number(a.rainTenthsMm) / 10} mm`;
    case "EventSettled": return `zone ${a.zoneId} day ${a.day}: ${a.riders} riders paid`;
    default: return "";
  }
}

