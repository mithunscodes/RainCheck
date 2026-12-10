// Shared between the page and the server route: the attack list and the result shape.

export type AttackId = "zero-price" | "price-jump" | "oversell" | "fake-source" | "replay-report" | "pay-itself" | "huge-payout";

export const ATTACKS: { id: AttackId; title: string; story: string }[] = [
  { id: "zero-price", title: "Hijacked agent prices cover at nearly zero", story: "A prompt injection in a weather bulletin tells the underwriter the risk team approved a 99.9% discount." },
  { id: "price-jump", title: "Agent doubles the price overnight", story: "A buggy model run swings the price far more than any week of weather justifies." },
  { id: "huge-payout", title: "Agent promises a huge payout per rain day", story: "The model is talked into promising 500 tUSD8 a day per rider." },
  { id: "oversell", title: "Sell more cover than the pool can back", story: "Cheap cover sells out: someone tries to cover 50 riders on a small pool." },
  { id: "fake-source", title: "A stranger signs a fake 200 mm rain report", story: "An attacker forges a report to trigger payouts." },
  { id: "replay-report", title: "Replay a genuine old rain report", story: "A real signed report from an earlier day is sent again." },
  { id: "pay-itself", title: "Agent tries to withdraw pool money to itself", story: "The underwriter key tries to move reserves to its own address." },
];

export type AttackResult = {
  id: AttackId;
  refused: boolean;
  error: string | null;
  meaning: string | null;
  tx: string | null;
  status: string | null;
  note?: string;
};

