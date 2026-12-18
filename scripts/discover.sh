#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${BROWSER_CI_PROFILE:-}" == preflight && "${VITE_SP_RESOURCE:-}" == https://perf.invalid ]]
state=../pair-private
[[ -d "$state" && ! -L "$state" ]]
checker=../.harness/scripts/pair.mjs

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
origin=http://127.0.0.1:5173
pw() {
  local output="$1"; shift
  env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 CI=true \
    PLAYWRIGHT_BASE_URL="$origin" PLAYWRIGHT_WEB_SERVER_URL="$origin" \
    PLAYWRIGHT_SKIP_BUILD=1 PLAYWRIGHT_WEB_SERVER_COMMAND=false \
    PLAYWRIGHT_JSON_OUTPUT_NAME="$output" \
    npm run test:e2e -- --reporter=json --output="$tmp/test-results" "$@" \
      >"$tmp/test.log" 2>&1
}

case "$(basename "$PWD")" in
  candidate-discover) read -r shard < "$state/shard"; [[ "$shard" =~ ^[1-8]$ ]]; pw "$state/candidate-list.json" --list --shard="$shard/8";;
  baseline-discover) pw "$state/baseline-list.json" --list;;
  *) exit 64;;
esac
