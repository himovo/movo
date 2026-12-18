#!/usr/bin/env bash
set -euo pipefail
root="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
source "$root/deploy/cli/active-runs.sh"
source "$root/deploy/cli/i18n.sh"
movo_detect_locale
probe() {
  if [[ "$1" == ps ]]; then
    [[ "$scenario" != broken ]] || return 1
    [[ "$scenario" == fresh ]] || echo container
    return 0
  fi
  [[ "$*" == 'exec -T chat-api python -c '* ]] || return 1
  case "$scenario" in
    fresh|error) return 1 ;;
    invalid) echo unknown ;;
    busy|timeout) echo 2 ;;
    idle) echo 0 ;;
  esac
}
sleep() {
  [[ "$1" == 5 ]] || exit 2
  case "$scenario" in
    busy) scenario=idle ;;
    timeout) SECONDS=$((SECONDS+300)) ;;
    *) exit 3 ;;
  esac
}
for scenario in fresh idle busy; do
  movo_wait_for_active_runs probe
  [[ "$scenario" != busy ]]
done
for scenario in timeout broken invalid error; do
  if movo_wait_for_active_runs probe; then exit 4; fi
done
