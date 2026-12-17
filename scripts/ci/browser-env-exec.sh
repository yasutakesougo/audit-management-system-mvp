#!/usr/bin/env bash
set -euo pipefail
: "${BROWSER_CI_REFERENCE:?}"
while IFS='=' read -r key value; do
  [[ "$key" =~ ^VITE_[A-Z0-9_]+$ && "$value" != *$'\r'* ]]
  export "$key=$value"
done < <(node scripts/ci/browser-runtime-ci.mjs env)
# Fail closed if the producer failed or values were not installed.
if [[ "${BROWSER_CI_PROFILE:-}" == deep ]]; then
  [[ "${VITE_SP_RESOURCE:-}" == 'https://contoso.sharepoint.com' && "${VITE_FORCE_SHAREPOINT:-}" == "${DEEP_FORCE_SHAREPOINT:?}" && "${VITE_DATA_PROVIDER:-}" == "${DEEP_DATA_PROVIDER:?}" ]]
else
  [[ ( -z "${BROWSER_CI_PROFILE:-}" || "${BROWSER_CI_PROFILE:-}" == preflight ) && "${VITE_SP_RESOURCE:-}" == 'https://perf.invalid' && "${VITE_FORCE_SHAREPOINT:-}" == '0' ]]
fi
exec bash -Eeuo pipefail "$1"
