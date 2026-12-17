#!/bin/bash
# N real users (own browser process each, GPU rendering) in one versus room; each plays on its own and records what
# it sees of the others.   usage: dev/qa/multi/run.sh <runDir> [url] [users=8]
#   live:  dev/qa/multi/run.sh /tmp/run1 https://smash-orpin-theta.vercel.app/
#   then:  node dev/qa/multi/analyze.mjs /tmp/run1     (tilt, hidden karts, position lag, ping, results agreement)
# env: DUR=<match seconds> (server clamps to its minimum), DROP_AT=<ms> (user 2 loses its socket then: reconnect test)
RUN=$1; URL=${2:-http://127.0.0.1:5173/}; N=${3:-8}
DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$RUN"; rm -f "$RUN"/*
for i in $(seq 0 $((N - 1))); do
  N=$N QA_URL=$URL node "$DIR/user.mjs" $i "$RUN" > "$RUN/u$i.out" 2>&1 &
  sleep 2
done
wait
echo ALL DONE
