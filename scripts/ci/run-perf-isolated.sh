#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
runner="$root/scripts/ci/perf-isolation.mjs"
node_bin="$(command -v node)"
: "${PERF_EVIDENCE:?Set a fresh absolute PERF_EVIDENCE path}"
: "${PERF_CANDIDATE_SHA:=$(git -C "$root" rev-parse HEAD)}"
export PERF_CANDIDATE_SHA
[[ "$PERF_EVIDENCE" = /* && ! -e "$PERF_EVIDENCE" && "$PERF_CANDIDATE_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$(git -C "$root" rev-parse HEAD)" == "$PERF_CANDIDATE_SHA" ]]
work="$(mktemp -d)"
ns="git8-perf-$$"
summary="$work/evidence.json"
printf '{"status":"stop","reason":"STOP1_NAMESPACE"}\n' > "$summary"
probe_pid=
created=0
cleanup() {
  rc=$?
  trap - EXIT
  set +e
  if [[ -n "$probe_pid" ]]; then kill "$probe_pid" 2>/dev/null; wait "$probe_pid" 2>/dev/null; fi
  if (( created )); then
    for pid in $(sudo -n ip netns pids "$ns"); do sudo -n kill -KILL "$pid" 2>/dev/null; done
    sudo -n ip netns del "$ns" || rc=1
  fi
  mkdir -p -- "$(dirname -- "$PERF_EVIDENCE")"
  cp -- "$summary" "$PERF_EVIDENCE" || rc=1
  rm -rf -- "$work"
  exit "$rc"
}
trap cleanup EXIT

# Build only: no browser, preview, telemetry upload or access to production.
"$node_bin" "$runner" build "$work" "$summary"
export PERF_SAFE_PATH="$PATH"
# Require an unprivileged runner and a fresh loopback-only namespace.
[[ "$(id -u)" != 0 ]]
command -v sudo >/dev/null
timeout 4 sudo -n ip netns add "$ns"
created=1
timeout 4 sudo -n ip -n "$ns" link set lo up

# Use a synthetic responder on this runner's non-loopback interface, not an external service.
PREFLIGHT_HOST="$(timeout 2 hostname -I | tr ' ' '\n' | grep -m1 -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$')"
[[ "$PREFLIGHT_HOST" != 127.* ]]
"$node_bin" "$runner" serve-probe "$PREFLIGHT_HOST" > "$work/probe.port" &
probe_pid=$!
for _ in {1..30}; do [[ -s "$work/probe.port" ]] && break; sleep 0.1; done
read -r probe_port < "$work/probe.port"
[[ "$probe_port" =~ ^[0-9]+$ ]]

for protocol in dns tcp; do
  timeout 3 "$node_bin" "$runner" probe "$PREFLIGHT_HOST" "$probe_port" "$protocol"
  if timeout 3 sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- \
      env -i PATH="$PERF_SAFE_PATH" "$node_bin" "$runner" probe "$PREFLIGHT_HOST" "$probe_port" "$protocol"; then
    exit 1
  else
    [[ "$?" -eq 10 ]] || exit 1
  fi
done
"$node_bin" -e 'const fs=require("node:fs"), p=process.argv[1]; const s=JSON.parse(fs.readFileSync(p)); s.network={outsideDns:0,outsideTcp:0,insideDns:10,insideTcp:10}; s.reason="STOP3_MEASUREMENT_INCOMPLETE"; fs.writeFileSync(p,JSON.stringify(s,null,2)+"\n");' "$summary"
timeout --kill-after=8 300 sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- env -i \
  PATH="$PERF_SAFE_PATH" HOME="$HOME" LANG=C.UTF-8 CHROME_PATH="${CHROME_PATH:-}" \
  "$node_bin" "$runner" measure "$work" "$summary"
