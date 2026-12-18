#!/bin/sh
# Pass 02b: before (Pass 02a-DEF woods-def.js) and after (production js/imperial-woods.js with the stand falloff)
# renders of identical scenes through headless Edge/Chrome; sheets go to ./img, the log to ./render-log.txt.
# Usage: sh run.sh [query, e.g. only=seven]
cd "$(dirname "$0")"
PORT=${PORT:-8794}
BROWSER="${BROWSER:-/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge}"
[ -x "$BROWSER" ] || BROWSER="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="${TMPDIR:-/tmp}/pass02b-browser-profile"
node serve.js $PORT & SERVER=$!
sleep 1
"$BROWSER" --headless=new --disable-gpu --no-first-run --user-data-dir="$PROFILE" --window-size=1200,900 \
  "http://localhost:$PORT/docs/references/imperial-survey/pass-02b/harness.html?post=1&$1" >/dev/null 2>&1 & B=$!
wait $SERVER
kill $B 2>/dev/null
