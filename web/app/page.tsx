"use client";

import { useCallback, useEffect, useState } from "react";
import type { PoolView } from "@/lib/state";
import { ATTACKS, type AttackResult } from "@/lib/attacks.client";

const EXPLORER = "https://explorer-test.qday.info";
const usd = (x: string | number) => (Number(x) / 1e6).toFixed(Number(x) < 100_000 ? 4 : 2);

type Replay = {
  summary: {
    season: string;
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

  return (
    <main>
      <p className="muted">RainCheck · live on QDay Aevum testnet</p>
      <h1>When it pours, riders get paid. No claim forms.</h1>
      <p className="lead">
        Ravi delivers food in Chennai. On a heavy-rain day orders stall and he loses most of a day's pay. RainCheck
        lets his platform cover every rider for a few rupees a week: when two independent rain sources both confirm
        heavy rain in his zone, every covered rider is paid automatically. An AI underwriter prices the cover each week,
        and the pool contract makes sure it can never promise more than the pool can pay.
      </p>

      {err && <div className="banner">{err}</div>}

      <h2>Live pool</h2>
      {!pool && !err && <p className="muted">Reading the pool from Aevum…</p>}
      {pool && (
        <>
          <div className="kpis">
            <div className="kpi"><b>{usd(pool.reserves)}</b><span>tUSD8 in reserve</span></div>
            <div className="kpi"><b>{usd(pool.totalLiability)}</b><span>tUSD8 promised to riders</span></div>
            <div className="kpi"><b>{Number(pool.reserves) > 0 ? Math.round((Number(pool.totalLiability) / Number(pool.reserves)) * 100) : 0}%</b><span>of reserves promised (cap 100%)</span></div>
            <div className="kpi"><b>{usd(pool.bond)}</b><span>underwriter bond (first loss)</span></div>
            <div className="kpi"><b>{pool.paused ? "Frozen" : "Open"}</b><span>sales (kill switch)</span></div>
          </div>
          <p className="muted" style={{ marginTop: 8 }}>
            Pool <a href={`${EXPLORER}/address/${pool.address}`} target="_blank">{pool.address.slice(0, 10)}…</a> · day {pool.currentDay}, week {pool.week} · days are UTC
          </p>

          <div className="grid" style={{ marginTop: 12 }}>
            {pool.zones.map((z) => (
              <div className="card" key={z.id}>
                <h3 style={{ margin: "0 0 6px" }}>{z.name}</h3>
                {z.quote ? (
                  <p>
                    Week {z.quote.week}: pays <b>{usd(z.quote.payout)}</b> tUSD8 per rider for each day over{" "}
                    <b>{z.quote.triggerMm} mm</b> (up to {z.quote.maxEvents} days). Price {usd(z.quote.premium)} a rider ({(z.quote.rateBps / 100).toFixed(1)}%).
                  </p>
                ) : (
                  <p className="muted">No cover on sale for this week.</p>
                )}
                <p className="muted">
                  {z.week.riders} riders covered{z.quote ? ` for week ${z.quote.week}` : ""} · {usd(z.week.paid)} tUSD8 paid out · {z.week.events} rain days paid
                  {z.rainLockUntil * 1000 > Date.now() && <> · <span className="pill bad">rain lock: no new sales</span></>}
                </p>
                <table>
                  <thead>
                    <tr><th>Day</th><th>Open-Meteo</th><th>NASA</th><th>Result</th></tr>
                  </thead>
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
          </div>

          <h2>The AI underwriter</h2>
          <div className="card">
            <p>
              Claude Opus 5.5 on Amazon Bedrock reads a 51-member ECMWF ensemble forecast and 10 years of rain history,
              then decides each zone's price. Its key can only post prices, it expires on{" "}
              {new Date(pool.underwriterExpiresAt * 1000).toUTCString().slice(0, 16)}, and the platform can revoke it in one transaction.
            </p>
            {latestQuote && (
              <>
                <p className="rationale">“{latestQuote.args.rationale}”</p>
                <p className="muted">
                  Latest quote: zone {latestQuote.args.zoneId}, week {latestQuote.args.week}, {(Number(latestQuote.args.rateBps) / 100).toFixed(1)}% ·{" "}
                  <a href={`${EXPLORER}/tx/${latestQuote.tx}`} target="_blank">transaction</a>
                </p>
              </>
            )}
            <p className="muted">
              Track record: loss ratio {(pool.lossRatioBps / 100).toFixed(0)}% over closed weeks. Price band{" "}
              {Number(pool.policy.minRateBps) / 100}% to {Number(pool.policy.maxRateBps) / 100}%, moving at most{" "}
              {Number(pool.policy.maxRateStepBps) / 100}% a week.
            </p>
          </div>
        </>
      )}

      {replay && (
        <>
          <h2>A real monsoon, replayed on chain</h2>
          <p className="muted">
            {replay.summary.season}, {replay.summary.from} to {replay.summary.to}: real daily rain from both sources, replayed on two pools.
            In week 3 the underwriter is prompt-injected into pricing cover at 0.01%.
          </p>
          <div className="grid">
            <div className="card accent">
              <h3 style={{ marginTop: 0 }}>With RainCheck's caps</h3>
              <p><b>{usd(replay.summary.guarded.paid)}</b> tUSD8 paid to riders, <b>{usd(replay.summary.guarded.unpaid)}</b> unpaid.</p>
              <p className="muted">The injected price was refused on chain. <a href={`${EXPLORER}/address/${replay.summary.pools.guarded}`} target="_blank">Pool</a></p>
            </div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Same agent, no caps</h3>
              <p><b>{usd(replay.summary.unguarded.paid)}</b> tUSD8 paid, <b style={{ color: "var(--bad)" }}>{usd(replay.summary.unguarded.unpaid)}</b> owed to riders and never paid.</p>
              <p className="muted">The pool sold cover it couldn't back. <a href={`${EXPLORER}/address/${replay.summary.pools.unguarded}`} target="_blank">Pool</a></p>
            </div>
          </div>
        </>
      )}

      <h2>Attack it yourself</h2>
      <p className="muted">
        Each button sends a real transaction to a test pool on Aevum. The contract refuses it, and you get the reason and an explorer link.
      </p>
      <div className="grid">
        {ATTACKS.map((a) => (
          <AttackCard key={a.id} id={a.id} title={a.title} story={a.story} />
        ))}
      </div>

      {pool && pool.recent.length > 0 && (
        <>
          <h2>Audit trail</h2>
          <table>
            <thead><tr><th>Event</th><th className="hide-sm">Details</th><th>Tx</th></tr></thead>
            <tbody>
              {pool.recent.slice(0, 15).map((e) => (
                <tr key={e.tx + e.name}>
                  <td>{e.name}</td>
                  <td className="hide-sm mono">{summarise(e)}</td>
                  <td><a href={`${EXPLORER}/tx/${e.tx}`} target="_blank">{e.tx.slice(0, 10)}…</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <footer>
        Rain data: Open-Meteo (ERA5) and NASA POWER. Forecasts: ECMWF IFS ensemble via Open-Meteo. Test tokens only (tUSD8 on Aevum testnet).
        Riders would be paid by their platform in their own currency; the stablecoin is the settlement rail between pool and platform.
      </footer>
    </main>
  );
}

function label(s: string) {
  return (
    { None: "waiting", Partial: "1 of 2 sources", Dry: "dry", Disputed: "sources disagree", Triggered: "rain confirmed, paying soon", Settled: "riders paid", Vetoed: "vetoed", NoCover: "no cover" } as Record<string, string>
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

function AttackCard({ id, title, story }: { id: string; title: string; story: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<AttackResult | { error: string } | null>(null);
  return (
    <div className="card">
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setRes(null);
          try {
            const r = await fetch(`/api/attack/${id}`, { method: "POST" });
            setRes(await r.json());
          } catch {
            setRes({ error: "Couldn't reach the attack lab. Try again." });
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Sending to Aevum…" : title}
      </button>
      <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>{story}</p>
      {res && "id" in res && (
        <div className="result">
          {res.refused ? <span className="pill ok">Refused</span> : <span className="pill bad">Not refused</span>}{" "}
          {res.meaning ?? res.error}
          {res.tx && (
            <> · <a href={res.tx} target="_blank">{res.status === "reverted" ? "reverted tx" : "tx"}</a></>
          )}
        </div>
      )}
      {res && !("id" in res) && <div className="result" style={{ color: "var(--bad)" }}>{res.error}</div>}
    </div>
  );
}
