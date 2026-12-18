#!/bin/bash
# N signed-in users playing rough in one room (dev/qa/multi/rough.mjs).  usage: rough.sh <runDir> <url> <accounts.json> [users=8]
RUN=$1; URL=$2; ACC=$3; N=${4:-8}
DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$RUN"; rm -f "$RUN"/*
for i in $(seq 0 $((N - 1))); do
  N=$N LEAVE_AT=$LEAVE_AT MODE=$MODE VS_MODE=${VS_MODE:-team} DUR=${DUR:-720} MATCHES=${MATCHES:-2} QA_URL=$URL ACCOUNTS=$ACC node "$DIR/rough.mjs" $i "$RUN" > "$RUN/u$i.out" 2>&1 &
  sleep 2
done
wait
echo ALL DONE
