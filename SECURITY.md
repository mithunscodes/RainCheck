# Threat model and self-review

| # | Threat | Control | Code | Test |
| --- | --- | --- | --- | --- |
| T1 | Underwriter prompt-injected or hijacked, prices at ~0 | Price band floor | `checkQuote`: `RateBelowFloor` | `test_attack1_*`, `testFuzz_acceptedQuote_inBand` |
| T2 | Underwriter drifts price down week by week | Floor still binds; ±25%/week speed limit | `RateMovedTooFast` | `test_attack1b_slowDriftStillBounded`, `testFuzz_rateStep` |
| T3 | Underwriter promises huge payouts or a tiny trigger | Payout cap and trigger band | `PayoutTooHigh`, `TriggerOutOfBand` | `test_attack7_*` |
| T4 | Cover sold beyond what the pool holds | Solvency and zone caps, checked after the new premium | `checkCover` | `test_attack2_*`, `invariant_liabilityBacked` |
| T5 | Cover sold after a storm has started | Sale cutoff before each week, 2-day rain lock after confirmed rain | `SaleWindowClosed`, `RainLocked` | `test_attack3_*` |
| T6 | One rain source broken or hacked | Both sources must agree; disagreement pays nothing | `_resolve` | `test_attack4_*`, `testFuzz_dayStatus` |
| T7 | Both source keys stolen | Guardian veto during the challenge window; attester rotation | `veto`, `setAttester` | `test_attack9_*`, `test_attesterRotation` |
| T8 | Old or cross-pool report replayed | EIP-712 domain binds chain and pool; one report per source per day; report window | `submitReport` | `test_revert_replay*`, `test_attack5_*` |
| T9 | Agent key moves money | Key can only call `postQuote`; bond withdrawable only by the payee and only with no open cover | `onlyOwner`, `withdrawBond` | `test_attack6_*`, `invariant_agentHoldsNothing` |
| T10 | Stolen agent key | Expiry, one-tx revocation by owner or guardian | `revokeUnderwriter` | `test_attack8_*` |
| T11 | Platform drains money backing cover | Withdrawals limited to reserves above promised payouts | `withdrawable` | `test_revert_withdraw_breaksSolvency`, `testFuzz_withdraw_keepsSolvency` |
| T12 | A blacklisted rider address blocks a payout run | Failed transfers are kept as `owed` for the rider, others are paid | `_tryTransfer`, `claimOwed` | `test_blacklistedRider_doesNotBlockOthers` |
| T13 | Premium authorization replayed | tUSD8 marks EIP-3009 nonces used | token | `test_revert_authReplay`, fork test |
| T14 | Re-entrancy through the token | `nonReentrant` on every money-moving function; state written before transfers | OpenZeppelin `ReentrancyGuard` | |
| T15 | Prompt injection through outside text | Bulletin passed as data in tags, never in the system prompt; output is schema-checked JSON; the chain checks the result anyway | `underwriter.ts` | `underwriter.test.ts` |

## Known gaps

- The two attesters run on our infrastructure (separate keys and providers). Production needs independent operators.
- `settle` loops over covered riders (≤ 50 per purchase, several purchases per week possible). A very large zone would need batched or pull payouts.
- The guardian and owner are single keys on testnet; production would use a multisig.
