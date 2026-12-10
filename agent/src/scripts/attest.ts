// Daily job, run once per source: read yesterday's (and any missed) rain per zone, sign, and relay to the pool.
// Run: SOURCE=0 tsx src/scripts/attest.ts   (Open-Meteo, key SOURCE_A_PK)
//      SOURCE=1 tsx src/scripts/attest.ts   (NASA POWER, key SOURCE_B_PK)

import { privateKeyToAccount } from "viem/accounts";
import { buildReport, dayToDate, readRain, SOURCE_NAMES, type SourceId } from "../attester.js";
import { aevum, clients, explorerTx, poolAbi } from "../chain.js";
import { key, log, poolAddress } from "./env.js";

const source = Number(process.env.SOURCE ?? "0") as SourceId;
const signer = privateKeyToAccount(key(source === 0 ? "SOURCE_A_PK" : "SOURCE_B_PK"));
const { pub, wallet, account: relayer } = clients(key("RELAYER_PK"));
const pool = poolAddress();

const [genesis, dayLength, today, policy, zoneCount] = await Promise.all([
  pub.readContract({ address: pool, abi: poolAbi, functionName: "genesis" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "dayLength" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "currentDay" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "getPolicy" }),
  pub.readContract({ address: pool, abi: poolAbi, functionName: "zoneCount" }),
]);
const windowDays = Math.max(1, Math.floor(policy.reportWindow / dayLength));
const days: number[] = [];
for (let d = Math.max(0, today - windowDays); d < today; d++) days.push(d);

for (let z = 0; z < zoneCount; z++) {
  const [name, lat1e4, lon1e4] = await pub.readContract({ address: pool, abi: poolAbi, functionName: "zones", args: [z] });
  const pending: number[] = [];
  for (const d of days) {
    const info = await pub.readContract({ address: pool, abi: poolAbi, functionName: "dayInfo", args: [z, d] });
    const reported = source === 0 ? info[2] : info[3];
    if (!reported) pending.push(d);
  }
  if (pending.length === 0) continue;
  const dates = pending.map((d) => dayToDate(genesis, dayLength, d));
  let rain: Map<string, number>;
  try {
    rain = await readRain(source, { lat: lat1e4 / 1e4, lon: lon1e4 / 1e4 }, dates, { recent: true });
  } catch (e) {
    log("attest.provider_error", { source: SOURCE_NAMES[source], zone: name, error: String(e).slice(0, 200) });
    continue;
  }
  for (let i = 0; i < pending.length; i++) {
    const mm = rain.get(dates[i]);
    if (mm === undefined) {
      log("attest.not_ready", { source: SOURCE_NAMES[source], zone: name, date: dates[i] });
      continue;
    }
    const rep = await buildReport(signer, aevum.id, pool, z, pending[i], source, dates[i], mm);
    try {
      const hash = await wallet!.writeContract({
        address: pool,
        abi: poolAbi,
        functionName: "submitReport",
        args: [rep.msg, rep.sig],
        chain: undefined,
        account: relayer!,
      });
      const r = await pub.waitForTransactionReceipt({ hash });
      log("attest.submitted", {
        source: SOURCE_NAMES[source],
        zone: name,
        date: dates[i],
        mm,
        status: r.status,
        tx: explorerTx(hash),
      });
    } catch (e) {
      log("attest.submit_error", { zone: name, date: dates[i], error: String(e).slice(0, 200) });
    }
  }
}
