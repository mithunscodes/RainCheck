# Core flows

## 1. Weekly pricing (the AI underwriter)

1. Sunday, the `underwrite` job runs for each zone (AWS EventBridge schedule).
2. It fetches next week's 51-member ECMWF ensemble (Open-Meteo) and the same calendar week from the last 10 years (Open-Meteo archive).
3. `pricing.ts` turns that into the chance of a trigger day for each of the 7 days, the exact distribution of paid days (Poisson-binomial, capped at the weekly maximum), and a fair rate with a 25% margin.
4. The model (live: Gemini 3.5 Flash; Claude Opus 5.5 when Bedrock or an Anthropic key is available) gets those numbers, the band of rates the chain will accept this week, and any outside bulletin wrapped in `<bulletin>` tags as data. It answers with structured JSON: sell or skip, rate, and a plain-language rationale under 80 words.
5. The job asks the contract's free `checkQuote` view whether the quote would pass. If it passes, it posts `postQuote` with the rationale, which is stored in the `QuotePosted` event. If the model is down or refuses, the formula price is used.

## 2. Buying cover (the platform)

1. The platform picks riders already enrolled in the zone.
2. It signs one EIP-3009 `receiveWithAuthorization` for `riders x premium` in tUSD8. No gas, no allowance.
3. Any relayer calls `buyCover`. The contract checks the solvency and zone caps *after* counting the new premium, records each rider, credits 10% of the premium to the underwriter's bond.

## 3. Rain observation and payout

1. After each UTC day ends, attester A (Open-Meteo) and attester B (NASA POWER) each read that day's rain for each zone and sign an EIP-712 `Report(zoneId, day, rainTenthsMm, obsDate, source)`.
2. Anyone relays the signed reports. The contract accepts one report per source per zone-day, inside the report window.
3. When both are in: both ≥ trigger → **Triggered** (challenge window starts, zone rain-locked for new sales); one ≥ trigger → **Disputed** (no payout, `SourcesDisagree` event); neither → **Dry**.
4. During the challenge window the guardian can veto (for example if an attester key leaked).
5. After it, anyone calls `settle`. Every covered rider gets the payout in the same transaction. If a rider's address refuses the transfer (stablecoin blacklist), the money is kept for them in `owed` and everyone else is still paid.

## 4. Closing a week

`closeWeek` releases unused liability, compares payouts with net premiums, slashes the underwriter's bond for any loss, and updates the underwriter's public track record (premiums, payouts, loss ratio).

## 5. Emergency controls

| Who | Can | Can't |
| --- | --- | --- |
| Platform (owner) | set policy, enrol riders, rotate keys, withdraw reserves above what is promised, unpause | withdraw money backing riders' cover |
| Guardian | pause sales, revoke the underwriter, veto a payout in its window | unpause, move money |
| Underwriter key | post quotes inside the policy | pay, withdraw, enrol, change policy |
| Anyone | relay signed reports, settle confirmed days, close finished weeks | anything else |
