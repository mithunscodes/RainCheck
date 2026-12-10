import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [process.env.AEVUM_RPC ?? "https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" } },
  testnet: true,
});

export const TUSD8: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";

export const explorerTx = (h: Hex) => `https://explorer-test.qday.info/tx/${h}`;
export const explorerAddr = (a: Address) => `https://explorer-test.qday.info/address/${a}`;

export const poolAbi = parseAbi([
  "struct Policy { uint16 minRateBps; uint16 maxRateBps; uint16 maxRateStepBps; uint32 solvencyBps; uint32 zoneCapBps; uint32 saleCutoff; uint32 rainLock; uint32 challengeWindow; uint32 reportWindow; uint32 quoteMaxLife; uint32 minTriggerTenthsMm; uint32 maxTriggerTenthsMm; uint8 maxEventsPerWeek; uint16 maxRidersPerCover; uint16 underwriterFeeBps; uint128 maxPayoutPerEvent; }",
  "struct Report { uint32 zoneId; uint32 day; uint32 rainTenthsMm; uint32 obsDate; uint8 source; }",
  "function genesis() view returns (uint64)",
  "function dayLength() view returns (uint32)",
  "function currentDay() view returns (uint32)",
  "function dayStart(uint32 day) view returns (uint256)",
  "function weekStart(uint32 week) view returns (uint256)",
  "function zoneCount() view returns (uint32)",
  "function zones(uint32) view returns (string name, int32 lat1e4, int32 lon1e4, bool active)",
  "function getPolicy() view returns (Policy)",
  "function lastRateBps(uint32) view returns (uint16)",
  "function quotes(uint32,uint32) view returns (uint128 premiumPerRider, uint128 payoutPerEvent, uint32 triggerTenthsMm, uint8 maxEvents, uint64 expiresAt, uint16 rateBps, bool exists)",
  "function zoneWeeks(uint32,uint32) view returns (uint128 premiums, uint128 paid, uint128 liability, uint128 unpaid, uint32 riders, uint8 events, bool closed)",
  "function dayInfo(uint32 zoneId, uint32 day) view returns (uint32 rainA, uint32 rainB, bool reportedA, bool reportedB, uint8 status, uint64 readyAt)",
  "function coveredRiders(uint32 zoneId, uint32 week) view returns (address[])",
  "function reserves() view returns (uint256)",
  "function totalLiability() view returns (uint256)",
  "function bond() view returns (uint256)",
  "function underwriter() view returns (address)",
  "function underwriterExpiresAt() view returns (uint64)",
  "function underwriterLossRatioBps() view returns (uint256)",
  "function paused() view returns (bool)",
  "function rainLockUntil(uint32) view returns (uint64)",
  "function checkQuote(address caller, uint32 zoneId, uint32 week, uint128 premiumPerRider, uint128 payoutPerEvent, uint32 triggerTenthsMm, uint8 maxEvents, uint64 expiresAt) view returns (bytes4)",
  "function checkCover(uint32 zoneId, uint32 week, uint256 riderCount) view returns (bytes4)",
  "function postQuote(uint32 zoneId, uint32 week, uint128 premiumPerRider, uint128 payoutPerEvent, uint32 triggerTenthsMm, uint8 maxEvents, uint64 expiresAt, string rationale)",
  "function buyCover(uint32 zoneId, uint32 week, address[] riders, address payer, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function buyCoverFrom(uint32 zoneId, uint32 week, address[] riders)",
  "function submitReport(Report rep, bytes sig)",
  "function settle(uint32 zoneId, uint32 day)",
  "function closeWeek(uint32 zoneId, uint32 week)",
  "function veto(uint32 zoneId, uint32 day, string reason)",
  "function pause()",
  "function unpause()",
  "function setUnderwriter(address key, uint64 expiresAt, address payee)",
  "function setAttester(uint8 source, address signer)",
  "function setGuardian(address g)",
  "function addZone(string name, int32 lat1e4, int32 lon1e4) returns (uint32)",
  "function enroll(uint32 zoneId, address[] riders)",
  "function withdrawReserves(address to, uint256 amount)",
  "function revokeUnderwriter()",
  "function fund(uint256 amount)",
  "function fundWithAuthorization(address from, uint256 amount, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "event QuotePosted(uint32 indexed zoneId, uint32 indexed week, uint128 premiumPerRider, uint128 payoutPerEvent, uint32 triggerTenthsMm, uint8 maxEvents, uint16 rateBps, uint64 expiresAt, string rationale)",
  "event CoverBought(uint32 indexed zoneId, uint32 indexed week, address indexed payer, uint32 riders, uint256 premium, uint256 liability)",
  "event ReportAccepted(uint32 indexed zoneId, uint32 indexed day, uint8 indexed source, uint32 rainTenthsMm, uint32 obsDate)",
  "event DayResolved(uint32 indexed zoneId, uint32 indexed day, uint8 status, uint32 rainA, uint32 rainB)",
  "event RiderPaid(uint32 indexed zoneId, uint32 indexed day, address indexed rider, uint256 amount)",
  "event EventSettled(uint32 indexed zoneId, uint32 indexed day, uint32 riders, uint256 paid, uint256 unpaid)",
  "error NotOwner()",
  "error NotGuardian()",
  "error NotUnderwriter()",
  "error UnderwriterExpired()",
  "error SalesPaused()",
  "error ZoneInactive()",
  "error SaleWindowClosed()",
  "error RainLocked()",
  "error QuoteLocked()",
  "error PayoutTooHigh()",
  "error TriggerOutOfBand()",
  "error BadMaxEvents()",
  "error BadExpiry()",
  "error RateBelowFloor()",
  "error RateAboveCeiling()",
  "error RateMovedTooFast()",
  "error NoQuote()",
  "error QuoteExpired()",
  "error TooManyRiders()",
  "error NoRiders()",
  "error NotEnrolled(address rider)",
  "error AlreadyCovered(address rider)",
  "error SolvencyCapExceeded()",
  "error ZoneCapExceeded()",
  "error BadSource()",
  "error BadSigner()",
  "error AlreadyReported()",
  "error DayNotOver()",
  "error ReportTooLate()",
  "error NotTriggered()",
  "error ChallengeWindowOpen()",
  "error ChallengeWindowOver()",
  "error EventLimitReached()",
  "error WeekNotOver()",
  "error WeekClosed()",
  "error ReservesLocked()",
  "error BondLocked()",
  "error RationaleTooLong()",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function name() view returns (string)",
  "function version() view returns (string)",
]);

/** Plain-language meaning of every revert, shown in the app and in the agent's log. */
export const ERROR_TEXT: Record<string, string> = {
  NotUnderwriter: "Only the current underwriter key can post prices.",
  UnderwriterExpired: "The underwriter's key has expired.",
  SalesPaused: "Sales are frozen by the platform's kill switch.",
  ZoneInactive: "That city zone isn't open for cover.",
  SaleWindowClosed: "Too late: cover for that week closed 24 hours before it starts.",
  RainLocked: "It's already raining hard there, so no new cover can be sold for now.",
  QuoteLocked: "Riders already bought this week's cover, so its price can't change.",
  PayoutTooHigh: "The payout is above the platform's limit per rain day.",
  TriggerOutOfBand: "The rain trigger is outside the range the platform allows.",
  BadMaxEvents: "Too many paid rain days per week for the policy.",
  BadExpiry: "The price's expiry time isn't allowed.",
  RateBelowFloor: "The price is below the platform's floor: too cheap to be safe.",
  RateAboveCeiling: "The price is above the platform's ceiling.",
  RateMovedTooFast: "The price moved more than the weekly speed limit allows.",
  NoQuote: "No price has been posted for that week yet.",
  QuoteExpired: "That price has expired.",
  TooManyRiders: "Too many riders in one purchase.",
  NoRiders: "Pick at least one rider.",
  NotEnrolled: "A rider in the list isn't enrolled in this city.",
  AlreadyCovered: "A rider in the list is already covered this week.",
  SolvencyCapExceeded: "The pool can't back that much cover: it would promise more than it holds.",
  ZoneCapExceeded: "Too much of the pool would be riding on one city.",
  BadSource: "Unknown rain source.",
  BadSigner: "That rain report isn't signed by an approved source.",
  AlreadyReported: "That source already reported this day.",
  DayNotOver: "The day isn't over yet.",
  ReportTooLate: "The reporting window for that day has closed.",
  NotTriggered: "There's no confirmed rain event to pay for that day.",
  ChallengeWindowOpen: "The challenge window is still open; payouts follow shortly.",
  ChallengeWindowOver: "Too late to veto; the challenge window has passed.",
  EventLimitReached: "This week's paid rain days are used up.",
  WeekNotOver: "The week isn't over yet.",
  WeekClosed: "That week is already closed.",
  ReservesLocked: "That withdrawal would leave riders' cover unbacked.",
  BondLocked: "The underwriter's bond is locked while cover is outstanding.",
  NotOwner: "Only the platform can do that.",
  NotGuardian: "Only the platform or its guardian can do that.",
  RationaleTooLong: "The underwriter's explanation is too long.",
};

export const DAY_STATUS = ["None", "Partial", "Dry", "Disputed", "Triggered", "Settled", "Vetoed", "NoCover"] as const;

export function reportDomain(chainId: number, pool: Address) {
  return { name: "RaincheckPool", version: "1", chainId, verifyingContract: pool } as const;
}

export const reportTypes = {
  Report: [
    { name: "zoneId", type: "uint32" },
    { name: "day", type: "uint32" },
    { name: "rainTenthsMm", type: "uint32" },
    { name: "obsDate", type: "uint32" },
    { name: "source", type: "uint8" },
  ],
} as const;

export type ReportMsg = { zoneId: number; day: number; rainTenthsMm: number; obsDate: number; source: number };

export async function signReport(account: PrivateKeyAccount, chainId: number, pool: Address, msg: ReportMsg) {
  return account.signTypedData({ domain: reportDomain(chainId, pool), types: reportTypes, primaryType: "Report", message: msg });
}

export const receiveAuthTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

/** Sign an EIP-3009 receiveWithAuthorization for tUSD8 (Circle FiatTokenV2_2 domain). */
export async function signReceiveAuth(
  account: PrivateKeyAccount,
  token: { address: Address; name: string; version: string; chainId: number },
  to: Address,
  value: bigint,
  validBefore: bigint,
  nonce: Hex,
) {
  const sig = await account.signTypedData({
    domain: { name: token.name, version: token.version, chainId: token.chainId, verifyingContract: token.address },
    types: receiveAuthTypes,
    primaryType: "ReceiveWithAuthorization",
    message: { from: account.address, to, value, validAfter: 0n, validBefore, nonce },
  });
  const r = `0x${sig.slice(2, 66)}` as Hex;
  const s = `0x${sig.slice(66, 130)}` as Hex;
  const v = parseInt(sig.slice(130, 132), 16);
  return { v, r, s, sig };
}

export function clients(pk?: Hex): { pub: PublicClient; wallet?: WalletClient; account?: PrivateKeyAccount } {
  const pub = createPublicClient({ chain: aevum, pollingInterval: 1_000, transport: http(undefined, { retryCount: 4, timeout: 20_000 }) });
  if (!pk) return { pub };
  // local nonce tracking: the public RPC is load-balanced and some nodes return a stale pending nonce
  const account = privateKeyToAccount(pk, { nonceManager });
  const wallet = createWalletClient({ chain: aevum, account, transport: http(undefined, { retryCount: 4 }) });
  return { pub, wallet, account };
}

/**
 * Chain time, not wall-clock time. Aevum's public RPC sits behind several nodes whose heads can lag the wall
 * clock by up to a minute, and the contract checks block.timestamp. Takes the highest of a few reads.
 */
export async function chainNow(pub: PublicClient, reads = 3): Promise<number> {
  let best = 0;
  for (let attempt = 0; attempt < 12 && !best; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, Math.min(8_000, 500 * 2 ** attempt)));
    for (let i = 0; i < reads; i++) {
      try {
        const b = await pub.getBlock({ blockTag: "latest" });
        best = Math.max(best, Number(b.timestamp));
      } catch {}
    }
  }
  if (!best) throw new Error("could not read chain time");
  return best;
}

/** Map a 4-byte selector returned by checkQuote/checkCover to its error name. */
export function selectorToError(sel: Hex): string | null {
  if (sel === "0x00000000") return null;
  for (const item of poolAbi) {
    if (item.type !== "error") continue;
    const sig = `${item.name}(${item.inputs.map((i) => i.type).join(",")})`;
    if (errorSelector(sig) === sel) return item.name;
  }
  return "Unknown";
}

import { toFunctionSelector } from "viem";
export function errorSelector(sig: string): Hex {
  return toFunctionSelector(sig);
}
