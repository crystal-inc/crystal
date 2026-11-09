#!/usr/bin/env bash
# Installed as /usr/local/sbin/crystal-backup; never source application envs.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
if [ "$#" -eq 1 ] && [ "$1" = --contract-version ]; then printf '1\n'; exit 0; fi
mode=${1:-daily}
shift "$(( $# > 0 ? 1 : 0 ))"
case "$mode" in daily|bootstrap|predeploy|initialize|recover|status|plan) ;; *) echo 'Unknown backup mode' >&2; exit 2 ;; esac
[ "$(id -u)" -eq 0 ] || { echo 'Crystal backup must run as root' >&2; exit 1; }
held=0
if [ "${1:-}" = --deploy-lock-held ]; then
  case "$mode" in daily|bootstrap|predeploy) held=1; shift ;; *) exit 2 ;; esac
fi
[ "$#" -le 1 ] || exit 2
release=${1:-/opt/crystal/current}
# Lock ordering is identical to crystal-deploy. Its fd 9 remains held through
# backup and release activation; our fd 8 serializes state/repository maintenance.
mkdir -p /run/lock
if [ "$held" = 0 ]; then exec 9>/run/lock/crystal-deploy.lock; flock -w 600 9; fi
exec 8>/run/lock/crystal-backup.lock
flock -w 600 8
config=/etc/crystal/backup.env
[ "$(stat -c '%u:%a' "$config")" = '0:600' ] || { echo 'backup.env must be root-owned with mode 0600' >&2; exit 1; }
set -a
# shellcheck disable=SC1090
source "$config"
set +a
: "${RESTIC_REPOSITORY:?configure the local backup repository}"
: "${RESTIC_PASSWORD_FILE:?configure the repository password file}"
[ "$(stat -c '%u:%a' "$RESTIC_PASSWORD_FILE")" = '0:600' ] || { echo 'Restic password file must be root-owned with mode 0600' >&2; exit 1; }
program=/usr/local/lib/crystal-backup/cli.mjs
child=
cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if [[ "$mode" = daily || "$mode" = bootstrap || "$mode" = predeploy ]]; then
    if ! node "$program" recover "$release"; then
      echo 'CRITICAL: automatic API recovery failed; inspect crystal-api and backup status' >&2
      result=1
    fi
  fi
  exit "$result"
}
interrupt() { if [ -n "$child" ]; then kill -TERM "$child" 2>/dev/null || true; wait "$child" || true; fi; exit 143; }
trap cleanup EXIT
trap interrupt INT TERM
node "$program" "$mode" "$release" &
child=$!
wait "$child"
