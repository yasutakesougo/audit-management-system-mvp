#!/usr/bin/env bash
set -euo pipefail
umask 077
profile="${1:-perf}"
case "$profile" in perf|canary|schedule|quality-smoke|quality-a11y) ;; *) exit 64 ;; esac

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
node -e '
  const fs = require("node:fs");
  const e = process.env;
  const id = value => /^\d+$/.test(value ?? "") ? value : null;
  const sha = value => /^[a-f0-9]{40}$/.test(value ?? "") ? value : null;
  fs.writeFileSync(process.argv[1], JSON.stringify({
    status: "stop", reason: "STOP1_NAMESPACE",
    runId: id(e.GITHUB_RUN_ID), attempt: id(e.GITHUB_RUN_ATTEMPT),
    job: /^[a-zA-Z0-9_-]+$/.test(e.GITHUB_JOB ?? "") ? e.GITHUB_JOB : null,
    workflowSha: sha(e.GITHUB_WORKFLOW_SHA), candidateSha: sha(e.PERF_CANDIDATE_SHA),
  }, null, 2) + "\n");
' "$summary"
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

export PERF_SAFE_PATH="$PATH"
# Require an unprivileged runner and a fresh loopback-only namespace.
[[ "$(id -u)" != 0 ]]
command -v sudo >/dev/null
timeout 4 sudo -n ip netns add "$ns"
created=1
timeout 4 sudo -n ip -n "$ns" link set lo up
timeout 4 sudo -n ip -n "$ns" -j link show | "$node_bin" -e '
  const a = JSON.parse(require("node:fs").readFileSync(0));
  if (a.length !== 1 || a[0].ifname !== "lo" || !a[0].flags.includes("UP")) process.exit(1);
'
for af in -4 -6; do
  routes="$(timeout 4 sudo -n ip -n "$ns" "$af" route show default)"
  [[ -z "$routes" ]]
done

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
# Do not run even the project build outside the proven namespace.
timeout --kill-after=8 480 sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- env -i \
  PATH="$PERF_SAFE_PATH" HOME="$HOME" LANG=C.UTF-8 CI=1 PERF_CANDIDATE_SHA="$PERF_CANDIDATE_SHA" \
  "$node_bin" "$runner" build "$work" "$summary"
"$node_bin" -e 'const fs=require("node:fs"), p=process.argv[1]; const s=JSON.parse(fs.readFileSync(p)); s.network={outsideDns:0,outsideTcp:0,insideDns:10,insideTcp:10}; s.reason="STOP3_MEASUREMENT_INCOMPLETE"; fs.writeFileSync(p,JSON.stringify(s,null,2)+"\n");' "$summary"
timeout --kill-after=8 300 sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- env -i \
  PATH="$PERF_SAFE_PATH" HOME="$HOME" LANG=C.UTF-8 CHROME_PATH="${CHROME_PATH:-}" \
  "$node_bin" "$runner" measure "$work" "$summary" "$profile"
