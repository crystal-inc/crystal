#!/usr/bin/env bash
set -euo pipefail

# Run as root from a systemd timer after setting /etc/crystal/backup.env.
cd /opt/crystal/current/deploy/ovh
set -a
# shellcheck disable=SC1091
source /etc/crystal/backup.env
set +a
: "${RESTIC_REPOSITORY:?configure off-host restic repository}"
: "${RESTIC_PASSWORD_FILE:?configure restic password file}"

mkdir -p /var/backups/crystal
stage=$(mktemp -d /var/backups/crystal/snapshot.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/objects"
docker compose --env-file /etc/crystal/compose.env -f compose.yaml exec -T postgres \
  pg_dump -U crystal -d crystal -Fc >"$stage/postgres.dump"
docker compose --env-file /etc/crystal/compose.env -f compose.yaml run --rm --no-deps \
  -v "$stage/objects:/export" minio-backup \
  'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc mirror local/crystal-data /export'
restic backup "$stage" --tag crystal
restic forget --tag crystal --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
