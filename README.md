# RainCheck

**When it pours, delivery riders get paid. No claim forms.**

[![test](https://github.com/mithunscodes/RainCheck/actions/workflows/test.yml/badge.svg)](https://github.com/mithunscodes/RainCheck/actions/workflows/test.yml)

**Live app (no wallet needed): https://raincheck-gray.vercel.app** · [Proof of every transaction](PROOF.md)

Ravi delivers food in Chennai. On a heavy-rain day orders stall, roads flood, and he loses most of a day's pay. Platforms already promise riders insurance, but riders [fight over claims](https://inc42.com/features/insurance-promises-vs-ground-reality-gig-workers-push-back-on-zomato-swiggy-claims) and payouts come weeks late, if at all.

RainCheck is **parametric rain cover** run on QDay's Aevum chain:

- A delivery platform funds a pool in tUSD8 and enrols its riders by city zone.
- Every week an **AI underwriter** (live quotes use Google Gemini 3.5 Flash; Claude Opus 5.5 on Amazon Bedrock or the Anthropic API is supported and switches on with access) prices next week's cover from a 51-member ECMWF ensemble forecast and 10 years of rain history. If the model is unreachable, it falls back to a transparent formula, and the contract applies the same caps either way (see Known limits).
- Two **independent rain sources** (Open-Meteo reanalysis and NASA POWER satellite data) sign each day's rain total per zone.
- When **both** confirm rain at or above the trigger, a short challenge window opens, then anyone can call `settle()` and **every covered rider in that zone is paid in one transaction**.

The new idea is the control on the agent. Every other agent-payments project caps what an AI can *spend*. RainCheck's agent doesn't spend; it *sells promises*, which is where an AI mistake is most expensive. So the pool enforces **liability caps for AI agents**:

| Control | What it stops |
| --- | --- |
| Solvency cap: total promised payouts ≤ reserves | Selling cover the pool can't pay |
| Zone cap: ≤ 60% of the pool on one city | One storm wiping out the pool |
| Price band 3% to 40% of the weekly maximum payout | A hijacked agent pricing cover at zero |
| Price speed limit: ±25% a week | A sudden swing from a bad model run or an injection |
| Sales close 6 to 24 h before a week starts, and lock for 2 days after confirmed heavy rain | Selling cover for a storm that has already started |
| Agent key can only call `postQuote`, and expires | The agent paying itself, enrolling riders, or moving money |
| Underwriter bond (10% of premiums) takes the first loss | The agent's mistakes cost it first |
| Two sources must agree; guardian can veto during the challenge window | One hacked or broken data feed triggering payouts |
| Kill switch freezes sales in one tx; covered riders stay covered | A compromised agent or feed |
| A blacklisted rider address can't block anyone else's payout | One bad address stalling a whole payout run |

## Architecture

```mermaid
flowchart LR
  subgraph Off-chain [Off chain, AWS]
    F[Open-Meteo ensemble forecast<br/>+ 10-year archive] --> U[Underwriter agent<br/>Gemini / Claude]
    A[Source A: Open-Meteo] --> RA[Attester A<br/>EIP-712 signer]
    B[Source B: NASA POWER] --> RB[Attester B<br/>EIP-712 signer]
    K[Keeper]
  end
  subgraph Aevum [QDay Aevum testnet]
    P[(RaincheckPool)]
    T[(tUSD8<br/>EIP-3009)]
    I[(ERC-8004 identity<br/>registry)]
  end
  Plat[Delivery platform] -- signs EIP-3009 premium --> P
  U -- postQuote, scoped expiring key --> P
  RA -- signed report --> P
  RB -- signed report --> P
  K -- settle / closeWeek --> P
  P -- pays every covered rider --> R[Riders' payout addresses]
  T <--> P
  U -. registered agent .-> I
```

Weekly loop: **price → check → buy → observe → pay → score**. Full flow in [docs/FLOW.md](docs/FLOW.md).

## Repository

| Path | What it is |
| --- | --- |
| `src/RaincheckPool.sol` | The pool: quotes, liability caps, cover, two-source reports, settlement, bond, kill switch |
| `test/` | Foundry tests: unit, attacks, fuzz, invariants, fork test against live tUSD8 |
| `script/Deploy.s.sol` | Deploys the live pool (real UTC days) on Aevum |
| `agent/src/pricing.ts` | Pricing maths: ensemble + climate blend, exact Poisson-binomial expected payout days, the chain's band |
| `agent/src/underwriter.ts` | The AI underwriter: structured output, injection-safe prompt, formula fallback |
| `agent/src/weather.ts`, `attester.ts` | Rain data readers and EIP-712 report signing |
| `agent/src/scripts/` | `underwrite`, `attest`, `keeper`, `fetchSeason`, `replay` jobs |
| `web/` | The no-wallet live app (Next.js): live pools, AI rationale, replay result, attack buttons, audit trail |
| `data/` | Real season data used by the replay (fetched once, committed for audit) |

## How each QDay technology is used

| QDay / Aevum piece | How RainCheck uses it |
| --- | --- |
| Aevum testnet (chain 44005, ~1 s blocks) | All contracts; compiled for `evm_version = shanghai` (Aevum rejects TSTORE/MCOPY) |
| tUSD8 (FiatTokenV2_2, EIP-3009) | Premiums and pool funding are paid with signed `receiveWithAuthorization`, so the platform needs no gas and no allowance; any relayer submits |
| Scoped, expiring agent key | The underwriter key can only call `postQuote`, expires, and is revocable in one tx by owner or guardian |
| ERC-8004 identity registry (`0xF45E…36Be`) | The underwriter agent is registered as an agent identity; its loss ratio is public on chain |
| Explorer API | The app reads history beyond the RPC's 1,000-block log limit |

## Run it

```bash
# contracts
forge install && forge build && forge test
AEVUM_RPC=https://rpc-test.qday.info FORK_HOLDER_PK=0x... forge test --match-contract ForkAevum   # fork test on live tUSD8

# agent (Node 22)
cd agent && npm ci && npm test
cp .env.example .env   # fill in keys and POOL_ADDRESS
npx tsx src/scripts/underwrite.ts --dry        # price next week without posting
npx tsx src/scripts/fetchSeason.ts Mumbai 2025-06-01 2025-09-27
SEASON=../data/mumbai-2025-06-01.json REPLAY_TOKEN=deploy DAY_SECONDS=20 npx tsx src/scripts/replay.ts

# web
cd web && npm ci && npm run dev
```

### Environment variables

| Name | Used by | Meaning |
| --- | --- | --- |
| `AEVUM_RPC` | all | Aevum RPC, default `https://rpc-test.qday.info` |
| `POOL_ADDRESS` / `NEXT_PUBLIC_POOL_ADDRESS` | agent / web | Live pool |
| `UNDERWRITER_PK` | agent | Underwriter key (can only post quotes) |
| `SOURCE_A_PK`, `SOURCE_B_PK` | agent | Rain source signing keys |
| `RELAYER_PK` | agent | Pays gas for reports, settlements (holds tQDAY only) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | agent | Gemini API key and model (`gemini-3.5-flash`); used for live quotes |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | agent | Claude via the Anthropic API (`claude-opus-5-5`); takes priority when set |
| `AWS_REGION`, `UNDERWRITER_MODEL` | agent | Bedrock region and model (`anthropic.claude-opus-5-5`), used when no API key is set |
| `LAB_POOL_ADDRESS`, `LAB_UNDERWRITER_PK`, `LAB_RELAYER_PK`, `LAB_OLD_REPORT` | web | Attack lab pool used by the attack buttons |

## Deployed addresses (Aevum testnet)

The pools are verified on the explorer, so their source can be read next to every transaction.

| Contract | Address |
| --- | --- |
| Live app | https://raincheck-gray.vercel.app |
| Live pool | [`0x7b4C4A559645E3872D59875674bb9b2528895689`](https://explorer-test.qday.info/address/0x7b4C4A559645E3872D59875674bb9b2528895689) |
| Attack lab pool | [`0xe682f14ea7277abfc9074e94e92b5f097d35c57f`](https://explorer-test.qday.info/address/0xe682f14ea7277abfc9074e94e92b5f097d35c57f) |
| Underwriter agent (ERC-8004) | #1877, owner `0x4e0B1F3934062B4d4e22b0B7b412cA006601644a` |
| Replay pools (guarded / unguarded), on rpUSD play money | [`0x6dec…1f2d`](https://explorer-test.qday.info/address/0x6dec04667979f7aa1152683fd5b8ea93e5942f1d) / [`0x85ef…9f6a`](https://explorer-test.qday.info/address/0x85ef744ecde877fcb0cf1cc264181affe7759f6a) |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` |

Every transaction from the replay and the attack runs is listed in [PROOF.md](PROOF.md).

## Known limits

- **Live quotes are written by Gemini 3.5 Flash, not Claude.** Our AWS account is on a free plan that can't enable Anthropic (or Amazon Nova) models on Bedrock, so the underwriter uses Google's Gemini API and labels each on-chain rationale with the model name. The Claude path is built and tested (`agent/src/underwriter.ts`, structured output, injection-safe prompt) and is picked automatically when Bedrock or an Anthropic API key is available. If no model answers, a transparent formula prices the week. The caps are the point: they bind whatever does the pricing.
- **Basis risk.** Each zone is one ~10 km grid cell. It can pour on one street and stay dry at the grid point. Two sources and a 35 mm trigger reduce false triggers, not missed ones.
- **Both rain sources run on our infrastructure.** They use different providers and keys, but a production pool needs independent attesters (for example the platform, a weather company and a rider union each running one).
- **Testnet scale.** The faucet gives 1 tUSD8 a day, so payouts are fractions of a cent. The maths is the same at any scale.
- **The replay runs on play money.** The replay pools use `ReplayUSD` (rpUSD), a no-value token anyone can mint, so a whole season fits on testnet. The live pool and the attack lab use real tUSD8.
- **Replay prices from climate only.** Archived ensemble forecasts for 2025 aren't freely available, so the replay underwriter prices from 10-year history; live pricing adds the ensemble.
- **Payouts loop over riders.** Up to 50 riders per purchase keeps `settle` well under the block gas limit; production would batch or use a pull model.
- **Regulation.** Phase 1 is a platform-funded "rain allowance", a worker benefit rather than insurance. Phase 2 goes through a licensed insurer as fronting carrier.

## Business

Platforms pay a weekly premium per rider; RainCheck takes 2% of premiums and the underwriter earns a fee only when its loss ratio stays in band. Karnataka now [collects a 1 to 1.5% welfare fee](https://theprint.in/india/governance/karnataka-forms-gig-workers-welfare-board-aggregators-to-contribute-1-1-5-welfare-fee-per-transaction/2837891) from platforms for gig workers, so the money and the duty already exist. Parametric cover for informal workers is proven: SEWA's heat cover [paid 46,000 women in 2024](https://amp.insurancejournal.com/news/international/2024/06/12/779147.htm). Path: QDay mainnet Q1 2027, then one platform, one city, one monsoon (June 2027).

## Licence

MIT. All code written during the QDay Aevum Builder Challenge window.
