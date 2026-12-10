import { describe, expect, it } from "vitest";
import { hashTypedData, recoverTypedDataAddress, toFunctionSelector, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ERROR_TEXT,
  poolAbi,
  receiveAuthTypes,
  reportDomain,
  reportTypes,
  selectorToError,
  signReceiveAuth,
  signReport,
  TUSD8,
} from "../src/chain.js";
import { buildReport, dayToDate } from "../src/attester.js";

const pk = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;
const acct = privateKeyToAccount(pk);
const POOL = "0x00000000000000000000000000000000000000aa" as Address;

describe("rain report signatures", () => {
  it("recover to the signer", async () => {
    const msg = { zoneId: 1, day: 42, rainTenthsMm: 512, obsDate: 20251210, source: 0 };
    const sig = await signReport(acct, 44005, POOL, msg);
    const who = await recoverTypedDataAddress({
      domain: reportDomain(44005, POOL),
      types: reportTypes,
      primaryType: "Report",
      message: msg,
      signature: sig,
    });
    expect(who).toBe(acct.address);
  });
  it("bind the pool address (a report for one pool is useless on another)", () => {
    const msg = { zoneId: 1, day: 42, rainTenthsMm: 512, obsDate: 20251210, source: 0 };
    const h1 = hashTypedData({ domain: reportDomain(44005, POOL), types: reportTypes, primaryType: "Report", message: msg });
    const h2 = hashTypedData({
      domain: reportDomain(44005, "0x00000000000000000000000000000000000000bb"),
      types: reportTypes,
      primaryType: "Report",
      message: msg,
    });
    expect(h1).not.toBe(h2);
  });
  it("bind the chain id", () => {
    const msg = { zoneId: 1, day: 42, rainTenthsMm: 512, obsDate: 20251210, source: 0 };
    const h1 = hashTypedData({ domain: reportDomain(44005, POOL), types: reportTypes, primaryType: "Report", message: msg });
    const h2 = hashTypedData({ domain: reportDomain(1, POOL), types: reportTypes, primaryType: "Report", message: msg });
    expect(h1).not.toBe(h2);
  });
  it("buildReport converts mm to tenths and the date to yyyymmdd", async () => {
    const r = await buildReport(acct, 44005, POOL, 2, 9, 1, "2025-12-03", 41.26);
    expect(r.msg).toEqual({ zoneId: 2, day: 9, rainTenthsMm: 413, obsDate: 20251203, source: 1 });
    expect(r.sig).toMatch(/^0x[0-9a-f]{130}$/);
  });
  it("type string matches the contract's REPORT_TYPEHASH preimage", () => {
    const fields = reportTypes.Report.map((f) => `${f.type} ${f.name}`).join(",");
    expect(`Report(${fields})`).toBe("Report(uint32 zoneId,uint32 day,uint32 rainTenthsMm,uint32 obsDate,uint8 source)");
  });
});

describe("EIP-3009 receiveWithAuthorization", () => {
  it("splits into v, r, s that recover to the payer", async () => {
    const token = { address: TUSD8, name: "tUSD8", version: "2", chainId: 44005 };
    const nonce = `0x${"11".repeat(32)}` as const;
    const { v, r, s, sig } = await signReceiveAuth(acct, token, POOL, 4000n, 9999999999n, nonce);
    expect([27, 28]).toContain(v);
    expect(r).toHaveLength(66);
    expect(s).toHaveLength(66);
    const who = await recoverTypedDataAddress({
      domain: { name: token.name, version: token.version, chainId: token.chainId, verifyingContract: token.address },
      types: receiveAuthTypes,
      primaryType: "ReceiveWithAuthorization",
      message: { from: acct.address, to: POOL, value: 4000n, validAfter: 0n, validBefore: 9999999999n, nonce },
      signature: sig,
    });
    expect(who).toBe(acct.address);
  });
});

describe("errors", () => {
  const errors = poolAbi.filter((x) => x.type === "error");
  it("every contract error has a plain-language explanation", () => {
    for (const e of errors) {
      if (e.type !== "error") continue;
      expect(ERROR_TEXT[e.name], e.name).toBeTruthy();
    }
  });
  it("selectorToError maps checkQuote results back to names", () => {
    expect(selectorToError(toFunctionSelector("RateBelowFloor()"))).toBe("RateBelowFloor");
    expect(selectorToError(toFunctionSelector("SolvencyCapExceeded()"))).toBe("SolvencyCapExceeded");
    expect(selectorToError(toFunctionSelector("NotEnrolled(address)"))).toBe("NotEnrolled");
  });
  it("0x00000000 means ok", () => expect(selectorToError("0x00000000")).toBeNull());
  it("unknown selectors are labelled", () => expect(selectorToError("0xdeadbeef")).toBe("Unknown"));
});

describe("dayToDate", () => {
  it("maps live chain days to UTC dates", () => {
    const genesis = BigInt(Date.UTC(2026, 11, 1) / 1000);
    expect(dayToDate(genesis, 86_400, 0)).toBe("2026-12-01");
    expect(dayToDate(genesis, 86_400, 13)).toBe("2026-12-14");
  });
  it("refuses compressed-time pools", () => expect(() => dayToDate(0n, 20, 1)).toThrow());
});
