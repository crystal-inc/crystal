#!/usr/bin/env bash
# Prepare once before first deploy; --activate also takes a coherent first
# backup through an existing healthy API's private storage gate and starts timer.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[ "$#" -eq 0 ] || { [ "$#" -eq 1 ] && [ "$1" = --activate ]; } || { echo 'usage: install-backups.sh [--activate]' >&2; exit 2; }
[ "$(id -u)" -eq 0 ] || { echo 'Run the backup installer as root' >&2; exit 1; }
for dependency in node restic docker openssl flock; do command -v "$dependency" >/dev/null || { echo "Missing dependency: $dependency" >&2; exit 1; }; done
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [ ! -d /run/lock ]; then install -d -m 0755 -o root -g root /run/lock; fi
exec 9>/run/lock/crystal-deploy.lock
flock -w 600 9
exec 8>/run/lock/crystal-backup.lock
flock -w 600 8
if [ ! -d /etc/crystal ]; then install -d -m 0750 -o root -g crystal /etc/crystal; fi
install -d -m 0755 -o root -g root /usr/local/lib/crystal-backup /usr/local/sbin /etc/systemd/system
for file in "$source_dir"/backups/*.mjs; do install -m 0644 -o root -g root "$file" /usr/local/lib/crystal-backup/; done
install -m 0755 -o root -g root "$source_dir/backup.sh" /usr/local/sbin/crystal-backup
if [ ! -e /etc/crystal/backup.env ]; then
  install -m 0600 -o root -g root "$source_dir/backup.env.example" /etc/crystal/backup.env
fi
[ "$(stat -c '%u:%a' /etc/crystal/backup.env)" = '0:600' ] || { echo 'backup.env must be root:root 0600' >&2; exit 1; }
set -a
# shellcheck disable=SC1091
source /etc/crystal/backup.env
set +a
: "${RESTIC_REPOSITORY:?local repository is required}"
: "${RESTIC_PASSWORD_FILE:?password path is required}"
# No remote storage or paid services are activated by this installer.
[[ "$RESTIC_REPOSITORY" = /* && "$RESTIC_REPOSITORY" != / ]] || { echo 'Use a separate absolute local repository path' >&2; exit 1; }
if [ ! -e "$RESTIC_PASSWORD_FILE" ]; then
  if [ -d "$RESTIC_REPOSITORY" ] && [ -n "$(find "$RESTIC_REPOSITORY" -mindepth 1 -maxdepth 1 -print -quit)" ]; then
    echo 'Existing repository has no configured key; restore its original key, do not generate a replacement' >&2
    exit 1
  fi
  (set -o noclobber; openssl rand -hex 32 >"$RESTIC_PASSWORD_FILE")
fi
[ "$(stat -c '%u:%a' "$RESTIC_PASSWORD_FILE")" = '0:600' ] || { echo 'Restic password file must be root:root 0600' >&2; exit 1; }
node /usr/local/lib/crystal-backup/cli.mjs initialize
install -m 0644 -o root -g root "$source_dir/crystal-backup.service" /etc/systemd/system/
install -m 0644 -o root -g root "$source_dir/crystal-backup.timer" /etc/systemd/system/
systemctl daemon-reload
# Keep activation explicit for an already-running production installation.
# A new server's first healthy crystal-deploy takes its bootstrap backup and
# enables this timer, so setup does not depend on someone remembering it later.
flock -u 8
if [ "${1:-}" = --activate ]; then
  /usr/local/sbin/crystal-backup bootstrap --deploy-lock-held
  systemctl enable --now crystal-backup.timer
  systemctl list-timers crystal-backup.timer --no-pager
fi
printf 'Backup helper installed. Next normal deploy enables the timer; --activate enables it now.\n'
