# For judges: where each criterion is met

| Criterion | Where to look |
| --- | --- |
| **1. UX and presentation** | Live app (no wallet needed): the story in the first lines, live pools with both sources' rain per day, plain-language status for every day and every refusal. Mobile layout down to 360 px. `web/app/page.tsx` |
| **2. Demo** | Video (under 3 minutes). Replay of a real Mumbai monsoon on two pools with every tx in `PROOF.md`. Attack buttons send real reverted txs with explorer links. |
| **3. Documentation** | `README.md` (architecture flowchart, env vars, addresses, run steps, QDay integration, limits, business), `docs/FLOW.md` (core flows and who can do what), `SECURITY.md` (threat model) |
| **4. Innovation** | None of the 114 builds does insurance or uses real-world data. The agent here doesn't spend money, it sells promises, so the contract enforces **liability caps for AI agents** (solvency, zone, price band, price speed limit, no sales into a storm, bond as first loss). |
| **5. Technical quality** | `src/RaincheckPool.sol`; Foundry suite (unit, attacks, fuzz, 7 invariants, fork test on live tUSD8); 90 TypeScript tests; EIP-3009 gasless premiums; EIP-712 two-source reports; retries and missing-data handling in the rain readers; blacklisted riders can't block payouts. |
| **6. Real-world utility** | Buyer: delivery platforms, which Karnataka already charges a gig-worker welfare fee. Proven need: SEWA's parametric heat cover paid 46,000 women. Fee model and mainnet path in the README. |
| **7. Safety and controls** | Scoped expiring agent key, kill switch, guardian veto, revocation in one tx, two-source agreement, challenge window, on-chain audit trail of every quote rationale, report and payout. `SECURITY.md` lists each threat and the line of code that stops it. |

## Claims and where they are proven

| Claim | Proof |
| --- | --- |
| A hijacked underwriter can't price cover at ~0 | `test_attack1_hijackedAgentPricesAtNearZero`, attack button "zero-price", replay week 3 on the guarded pool |
| Same agent with no caps leaves riders unpaid | `UnguardedComparisonTest`, replay summary in `PROOF.md` |
| One lying source can't trigger a payout | `test_attack4_oneSourceLies`, `testFuzz_dayStatus` |
| Promises are always fully backed | `invariant_liabilityBacked` |
| The agent never receives money | `invariant_agentHoldsNothing`, `test_attack6_agentTriesToPayItself` |
