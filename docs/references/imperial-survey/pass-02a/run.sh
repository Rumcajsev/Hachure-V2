#!/bin/sh
# Pass 02a: render every specimen through the real renderer in headless Edge/Chrome and save PNGs into ./img.
# Usage: sh docs/references/imperial-survey/pass-02a/run.sh [query, e.g. only=seven]
cd "$(dirname "$0")"
PORT=${PORT:-8792}
BROWSER="${BROWSER:-/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge}"
[ -x "$BROWSER" ] || BROWSER="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="${TMPDIR:-/tmp}/pass02a-browser-profile"
node serve.js $PORT & SERVER=$!
sleep 1
"$BROWSER" --headless=new --disable-gpu --no-first-run --user-data-dir="$PROFILE" --window-size=1200,900 \
  "http://localhost:$PORT/docs/references/imperial-survey/pass-02a/harness.html?post=1&$1" >/dev/null 2>&1 & B=$!
wait $SERVER
kill $B 2>/dev/null
