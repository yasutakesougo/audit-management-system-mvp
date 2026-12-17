#!/usr/bin/env bash
set -euo pipefail
umask 077
action="${1:-}"
case "$action" in setup|run|cleanup) ;; *) exit 64 ;; esac
: "${RUNNER_TEMP:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}" "${GITHUB_JOB:?}"
[[ "$GITHUB_RUN_ID" =~ ^[0-9]+$ && "$GITHUB_RUN_ATTEMPT" =~ ^[0-9]+$ && "$GITHUB_JOB" =~ ^[A-Za-z0-9_-]+$ ]]
work="$RUNNER_TEMP/browser-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-$GITHUB_JOB"
ns="browser-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-$GITHUB_JOB"
uid="$(id -u)"
[[ "$uid" != 0 ]]
inside() {
  sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 "$@"
}
inspect() {
  inside ip -j link show | node -e 'const a=JSON.parse(require("fs").readFileSync(0)); if(a.length!==1||a[0].ifname!=="lo"||!a[0].flags.includes("UP")) process.exit(1)'
  [[ -z "$(inside ip route show default)" && -z "$(inside ip -6 route show default)" ]]
}
rollback() {
  [[ -f "$work/created" ]] || return 0
  for pid in $(sudo -n ip netns pids "$ns"); do sudo -n kill -KILL "$pid" 2>/dev/null || true; done
  sudo -n ip netns del "$ns"
  rm -f -- "$work/created"
}
case "$action" in
  setup)
    mkdir -m 700 "$work"
    cp public/env.runtime.json "$work/reference.json"
    node scripts/ci/browser-runtime-ci.mjs stage "$work/reference.json"
    trap 'rc=$?; if (( rc != 0 )); then rollback; fi' EXIT
    timeout 4 sudo -n ip netns add "$ns"
    touch "$work/created"
    timeout 4 sudo -n ip -n "$ns" link set lo up
    inspect
    host="$(timeout 2 hostname -I | tr ' ' '\n' | grep -m1 -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$')"
    [[ "$host" != 127.* ]]
    node scripts/ci/perf-isolation.mjs serve-probe "$host" > "$work/probe.port" &
    probe=$!
    trap 'rc=$?; kill "$probe" 2>/dev/null || true; if (( rc != 0 )); then rollback; fi' EXIT
    for _ in {1..35}; do [[ -s "$work/probe.port" ]] && break; sleep .1; done
    read -r port < "$work/probe.port"
    [[ "$port" =~ ^[0-9]+$ ]]
    for proto in dns tcp; do
      timeout 3 node scripts/ci/perf-isolation.mjs probe "$host" "$port" "$proto"
      if timeout 3 sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- env -i PATH="$PATH" node scripts/ci/perf-isolation.mjs probe "$host" "$port" "$proto"; then
        exit 1
      else
        [[ "$?" == 10 ]] || exit 1
      fi
    done
    touch "$work/verified"
    printf 'Loopback-only namespace; DNS and TCP blocked with positive controls.\n'
    ;;
  run)
    [[ -f "$work/verified" && $# == 2 && -f "$2" ]]
    inspect
    vars=()
    for name in CI NODE_ENV TZ GITHUB_OUTPUT GITHUB_STEP_SUMMARY PLAYWRIGHT_BASE_URL PLAYWRIGHT_WEB_SERVER_URL PLAYWRIGHT_WEB_SERVER_COMMAND PLAYWRIGHT_SKIP_BUILD PLAYWRIGHT_JUNIT_OUTPUT VITE_PREFETCH_HUD PREFETCH_HUD VERBOSE_TESTS E2E_SAVE_MODE VITE_SCHEDULES_TZ BROWSER_CI_PROFILE DEEP_SKIP_SHAREPOINT DEEP_FORCE_SHAREPOINT DEEP_DATA_PROVIDER DEEP_DEMO_MODE DEEP_FEATURE_USERS_SP DEEP_TEST_PATTERN EXPECT_SKIP_SHAREPOINT EXPECT_FORCE_SHAREPOINT EXPECT_DATA_PROVIDER EXPECT_DEMO_MODE EXPECT_FEATURE_USERS_SP BOOTSTRAP_DIAG_URL BOOTSTRAP_DIAG_DIR PW_USE_PREVIEW PLAYWRIGHT_JUNIT_OUTPUT_FILE NURSE_REQUIRE_EXECUTED PREFLIGHT_SHARD; do
      if [[ -v "$name" ]]; then vars+=("$name=${!name}"); fi
    done
    duration=420
    if [[ "${BROWSER_CI_PROFILE:-}" == deep ]]; then duration=3600; fi
    if [[ "${BROWSER_CI_PROFILE:-}" == preflight ]]; then
      if [[ -n "${PREFLIGHT_SHARD:-}" ]]; then
        [[ "$PREFLIGHT_SHARD" =~ ^[1-8]/8$ && "$GITHUB_JOB" == "e2e-${PREFLIGHT_SHARD%/*}" ]]
      else
        [[ "$GITHUB_JOB" == e2e ]]
      fi
      duration=2700
    fi
    timeout --kill-after=5 "$duration" sudo -n ip netns exec "$ns" runuser -u "$(id -un)" -- env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8       "${vars[@]}" BROWSER_CI_REFERENCE="$work/reference.json" bash scripts/ci/browser-env-exec.sh "$2"
    ;;
  cleanup)
    rollback
    ;;
esac
