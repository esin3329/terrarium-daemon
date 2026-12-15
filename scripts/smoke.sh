#!/usr/bin/env bash
set -euo pipefail
B=${1:-http://127.0.0.1:3001}
j() { curl -sS -H 'content-type: application/json' "$@"; echo; }
echo "== health";  j "$B/health"
echo "== sync alice"; j -X POST "$B/api/v1/terrarium/sync" -d '{"userId":"alice","board":{"biomeId":"moss-cave","units":[{"id":"g1","role":"GUARDIAN","level":3,"hp":120,"atk":12,"x":0,"y":0},{"id":"p1","role":"PREDATOR","level":3,"hp":70,"atk":28,"x":1,"y":0},{"id":"r1","role":"PRODUCER","level":2,"hp":40,"atk":4,"x":2,"y":0}]}}'
echo "== sync bob";   j -X POST "$B/api/v1/terrarium/sync" -d '{"userId":"bob","board":{"biomeId":"amber-marsh","units":[{"id":"g2","role":"GUARDIAN","level":3,"hp":115,"atk":11,"x":0,"y":1},{"id":"p2","role":"PREDATOR","level":3,"hp":72,"atk":27,"x":1,"y":1},{"id":"r2","role":"PRODUCER","level":2,"hp":40,"atk":4,"x":3,"y":2}]}}'
echo "== raid";  RAID=$(curl -sS -H 'content-type: application/json' -X POST "$B/api/v1/battles/raid" -d '{"userId":"alice"}')
echo "$RAID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log({battleId:r.battleId,defender:r.defenderId,atkPow:r.attackerPower,defPow:r.defenderPower,winner:r.outcome.winnerSide,ticks:r.outcome.totalTicks,reward:[r.outcome.rewardBiomass,r.outcome.rewardSpores]})})'
BID=$(echo "$RAID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).battleId))')
echo "== inbox"; curl -sS "$B/api/v1/inbox/alice" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log("unclaimed:",r.unclaimedBattles.length,"defenses:",r.defenseReports.length)})'
echo "== claim #1"; curl -sS -w ' -> %{http_code}\n' -H 'content-type: application/json' -X POST "$B/api/v1/inbox/claim" -d "{\"userId\":\"alice\",\"battleId\":\"$BID\"}"
echo "== claim #2 (must be 409)"; curl -sS -w ' -> %{http_code}\n' -H 'content-type: application/json' -X POST "$B/api/v1/inbox/claim" -d "{\"userId\":\"alice\",\"battleId\":\"$BID\"}"
