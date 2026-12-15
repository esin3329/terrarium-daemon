#!/usr/bin/env bash
set -euo pipefail
B=${1:-http://127.0.0.1:3001}
j() { curl -fsS -H 'content-type: application/json' "$@"; echo; }
echo "== health";  j "$B/health"
guest_token() {
  curl -fsS -H 'content-type: application/json' "$B/api/v1/auth/guest" -d "{\"userId\":\"$1\"}" |
    node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).token)'
}
ALICE_TOKEN=$(guest_token alice)
BOB_TOKEN=$(guest_token bob)
echo "== sync alice"; j -H "Authorization: Bearer $ALICE_TOKEN" -X POST "$B/api/v1/terrarium/sync" -d '{"userId":"alice","board":{"biomeId":"moss-cave","units":[{"id":"g1","role":"GUARDIAN","level":3,"hp":120,"atk":12,"x":0,"y":0},{"id":"p1","role":"PREDATOR","level":3,"hp":70,"atk":28,"x":1,"y":0},{"id":"r1","role":"PRODUCER","level":2,"hp":40,"atk":4,"x":2,"y":0}]}}'
echo "== sync bob";   j -H "Authorization: Bearer $BOB_TOKEN" -X POST "$B/api/v1/terrarium/sync" -d '{"userId":"bob","board":{"biomeId":"amber-marsh","units":[{"id":"g2","role":"GUARDIAN","level":3,"hp":115,"atk":11,"x":0,"y":1},{"id":"p2","role":"PREDATOR","level":3,"hp":72,"atk":27,"x":1,"y":1},{"id":"r2","role":"PRODUCER","level":2,"hp":40,"atk":4,"x":3,"y":2}]}}'
echo "== raid";  RAID=$(curl -fsS -H "Authorization: Bearer $ALICE_TOKEN" -H 'content-type: application/json' -X POST "$B/api/v1/battles/raid" -d '{"userId":"alice"}')
echo "$RAID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log({battleId:r.battleId,defender:r.defenderId,atkPow:r.attackerPower,defPow:r.defenderPower,winner:r.outcome.winnerSide,ticks:r.outcome.totalTicks,reward:[r.outcome.rewardBiomass,r.outcome.rewardSpores]})})'
BID=$(echo "$RAID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).battleId))')
echo "== inbox"; curl -sS -H "Authorization: Bearer $ALICE_TOKEN" "$B/api/v1/inbox/alice" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log("unclaimed:",r.unclaimedBattles.length,"defenses:",r.defenseReports.length)})'
for expected in 200 409; do
  echo "== claim (expect $expected)"
  status=$(curl -sS -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $ALICE_TOKEN" \
    -H 'content-type: application/json' "$B/api/v1/inbox/claim" -d "{\"battleId\":\"$BID\"}")
  echo "HTTP $status"
  [[ "$status" == "$expected" ]]
done
