#!/usr/bin/env bash
# Bring up the live RainCheck pool end to end.
#   KEYS=/path/to/testnet-keys.env RPC=https://rpc-test.qday.info ops/live.sh deploy|fund|underwrite|cover|attest|keeper|lab|register|gas|attacks|replay|publish|all
# KEYS holds DEPLOYER_PK, UNDERWRITER_PK, SOURCE_A_PK, SOURCE_B_PK, RELAYER_PK, RIDER_i_ADDR (never commit it).
# Writes the pool address to ops/state-<chain>.env so later steps (and cron jobs) find it.
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
cd "$(dirname "$0")/.."
: "${KEYS:?set KEYS to the keys env file}"
set -a; source "$KEYS"; set +a
RPC="${RPC:-https://rpc-test.qday.info}"
export AEVUM_RPC="$RPC"
CHAIN=$(cast chain-id --rpc-url "$RPC")
STATE="ops/state-${STATE_TAG:-$CHAIN}.env"
[ -f "$STATE" ] && source "$STATE"
RIDERS=$(env | grep -E '^RIDER_[0-9]+_ADDR=' | sort -V | cut -d= -f2 | paste -sd, -)
export RIDERS
TUSD8=0x456569838f1d43009A91ebA4263147Afd7233483
FUND_AMOUNT="${FUND_AMOUNT:-500000}" # 0.5 tUSD8

deploy() {
  local extra=()
  [ "$RPC" != "https://rpc-test.qday.info" ] || extra+=(--legacy)
  UNDERWRITER=$UNDERWRITER_ADDR SOURCE_A=$SOURCE_A_ADDR SOURCE_B=$SOURCE_B_ADDR RIDERS=$RIDERS DEPLOYER_PK=$DEPLOYER_PK \
    forge script script/Deploy.s.sol --rpc-url "$RPC" --broadcast --slow "${extra[@]}" 2>&1 | tee /tmp/deploy.log | grep -E "RaincheckPool|genesis|week 1|Error|error" || true
  POOL_ADDRESS=$(grep -oE 'RaincheckPool 0x[0-9a-fA-F]{40}' /tmp/deploy.log | awk '{print $2}' | tail -1)
  [ -n "$POOL_ADDRESS" ] || { echo "deploy failed"; tail -30 /tmp/deploy.log; exit 1; }
  echo "POOL_ADDRESS=$POOL_ADDRESS" > "$STATE"
  echo "pool $POOL_ADDRESS"
}
fund() {
  cast send $TUSD8 "approve(address,uint256)" "$POOL_ADDRESS" "$FUND_AMOUNT" --private-key "$DEPLOYER_PK" --rpc-url "$RPC" --legacy >/dev/null
  cast send "$POOL_ADDRESS" "fund(uint256)" "$FUND_AMOUNT" --private-key "$DEPLOYER_PK" --rpc-url "$RPC" --legacy | grep -E "transactionHash|status"
}
underwrite() { (cd agent && POOL_ADDRESS=$POOL_ADDRESS npx tsx src/scripts/underwrite.ts "$@"); }
cover() { (cd agent && POOL_ADDRESS=$POOL_ADDRESS npx tsx src/scripts/buyCover.ts); }
attest() { (cd agent && POOL_ADDRESS=$POOL_ADDRESS SOURCE=0 npx tsx src/scripts/attest.ts; POOL_ADDRESS=$POOL_ADDRESS SOURCE=1 npx tsx src/scripts/attest.ts); }
keeper() { (cd agent && POOL_ADDRESS=$POOL_ADDRESS npx tsx src/scripts/keeper.ts); }
gas() {
  # the deployer tops up every other key with a little tQDAY for gas
  for a in "$UNDERWRITER_ADDR" "$RELAYER_ADDR" "$LAB_UNDERWRITER_ADDR" "$LAB_RELAYER_ADDR"; do
    bal=$(cast balance "$a" --rpc-url "$RPC")
    if [ "$bal" -lt 200000000000000000 ]; then
      cast send "$a" --value 0.3ether --private-key "$DEPLOYER_PK" --rpc-url "$RPC" --legacy | grep -E "^status" || true
    fi
  done
}
attacks() { (cd web && set -a && source "../ops/lab-${STATE_TAG:-$CHAIN}.env" && set +a && npx tsx scripts/runAttacks.mts); }
replay() { (cd agent && DAY_SECONDS="${DAY_SECONDS:-30}" npx tsx src/scripts/replay.ts) | tee "/tmp/replay-${STATE_TAG:-$CHAIN}.log" | grep -E '"replay.(deployed|done)"|error' ; }
publish() {
  mkdir -p web/public
  f=$(ls -t out-replay/replay-*.json 2>/dev/null | head -1)
  [ -n "$f" ] && node -e 'const j=require("./"+process.argv[1]);require("fs").writeFileSync("web/public/replay.json",JSON.stringify({summary:j.summary}))' "$f"
  node ops/proof.mjs
}
lab() {
  (cd agent && npx tsx src/scripts/setupLab.ts) | tee /tmp/lab.log
  grep -E '^LAB_(POOL_ADDRESS|WEEK|OLD_REPORT)=' /tmp/lab.log > "ops/lab-${STATE_TAG:-$CHAIN}.env"
}
register() {
  (cd agent && POOL_ADDRESS=$POOL_ADDRESS npx tsx src/scripts/registerAgent.ts) | tee /tmp/register.log
  grep '"agent.registered"' /tmp/register.log | tail -1 > "ops/agent-${STATE_TAG:-$CHAIN}.json"
}

case "${1:-}" in
  deploy) deploy ;;
  fund) fund ;;
  underwrite) shift; underwrite "$@" ;;
  cover) cover ;;
  attest) attest ;;
  keeper) keeper ;;
  lab) lab ;;
  register) register ;;
  gas) gas ;;
  attacks) attacks ;;
  replay) replay ;;
  publish) publish ;;
  all) gas; deploy; source "$STATE"; fund; register; underwrite; cover; lab; attacks; replay; publish ;;
  *) echo "usage: $0 deploy|fund|underwrite|cover|attest|keeper|lab|register|gas|attacks|replay|publish|all"; exit 2 ;;
esac
