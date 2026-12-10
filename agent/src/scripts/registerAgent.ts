// Register the AI underwriter as an ERC-8004 agent identity in QDay's registry, from the underwriter's own key,
// so anyone can look up who is pricing the pool and check its on-chain record (loss ratio, every quote).
// Run: POOL_ADDRESS=.. UNDERWRITER_PK=.. [WEB_URL=https://..] tsx src/scripts/registerAgent.ts

import { parseAbi, parseEventLogs } from "viem";
import { clients, explorerTx } from "../chain.js";
import { key, log, poolAddress } from "./env.js";

const REGISTRY = "0xF45E7f39Caba1d2055f613970575a7e7069636Be";
const abi = parseAbi([
  "function register(string uri) returns (uint256)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

const pool = poolAddress();
const { pub, wallet, account } = clients(key("UNDERWRITER_PK"));
const card = {
  type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
  name: "RainCheck Underwriter",
  description:
    "AI underwriter (Claude on Amazon Bedrock) that prices weekly rain cover for delivery riders. It can only post quotes; the RainCheck pool contract enforces price bands, rate-step limits and liability caps on every quote, and the owner or guardian can revoke its key in one transaction.",
  image: process.env.WEB_URL ? `${process.env.WEB_URL}/icon.svg` : undefined,
  services: [
    ...(process.env.WEB_URL ? [{ name: "web", endpoint: process.env.WEB_URL }] : []),
    { name: "pool", endpoint: `eip155:44005:${pool}` },
  ],
  supportedTrust: ["reputation"],
  active: true,
};
const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(card)).toString("base64")}`;
const hash = await wallet!.writeContract({ address: REGISTRY, abi, functionName: "register", args: [uri], account: account!, chain: undefined });
const r = await pub.waitForTransactionReceipt({ hash });
const ev = parseEventLogs({ abi, logs: r.logs, eventName: "Registered" })[0];
log("agent.registered", { status: r.status, agentId: ev?.args.agentId, owner: account!.address, tx: explorerTx(hash) });
