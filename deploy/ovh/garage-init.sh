#!/usr/bin/env bash
# Prepare the single-node Garage object store for the API. Idempotent: every
# step checks the current state first, so it is safe to run on every deploy
# and by hand at any time.
#
#   bash deploy/ovh/garage-init.sh [compose-env]    (default /etc/crystal/compose.env)
#
# 1. gives this node its storage role and applies layout version 1 (first run);
# 2. imports the application key S3_APP_ACCESS_KEY_ID / S3_APP_SECRET_ACCESS_KEY
#    from compose.env — the same pair api.env names DESIGN_ARTIFACT_* — or, if
#    it already exists, checks that Garage holds the same secret;
# 3. creates the bucket crystal-data and grants the key read, write and owner.
#
# Garage must be running and healthy (`docker compose … up -d --wait garage`).
# Garage never accepts a key id twice, not even after the key is deleted, so a
# rotated key needs a new id (README, "Magazyn obiektów (Garage)").
set -euo pipefail

readonly BUCKET=crystal-data
readonly KEY_NAME=crystal-app
# On one node the capacity only weights data placement; it limits nothing.
readonly NODE_CAPACITY=10G
readonly ZONE=dc1

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
env_file=${1:-/etc/crystal/compose.env}
[ -r "$env_file" ] || {
  echo "garage-init: cannot read $env_file" >&2
  exit 1
}
set -a
# shellcheck disable=SC1090
source "$env_file"
set +a
: "${S3_APP_ACCESS_KEY_ID:?set S3_APP_ACCESS_KEY_ID in $env_file}"
: "${S3_APP_SECRET_ACCESS_KEY:?set S3_APP_SECRET_ACCESS_KEY in $env_file}"

log() { printf '[garage-init] %s\n' "$*"; }

# The garage CLI inside the running container. `compose exec` keeps stdin
# open, so the key import reads its payload from there and the secret never
# appears on a command line.
garage() {
  docker compose --env-file "$env_file" -f "$here/compose.yaml" \
    exec -T -e RUST_LOG=warn garage /garage "$@"
}

# 1. Layout.
layout_version=$(garage layout show | sed -n 's/^Current cluster layout version: //p')
if [ "$layout_version" = 0 ]; then
  node_id=$(garage node id -q)
  node_id=${node_id%%@*}
  log "assigning node ${node_id:0:16} (zone $ZONE, capacity $NODE_CAPACITY) and applying layout 1"
  garage layout assign -z "$ZONE" -c "$NODE_CAPACITY" "$node_id" >/dev/null
  garage layout apply --version 1 >/dev/null
elif [[ "$layout_version" =~ ^[0-9]+$ ]]; then
  log "layout version $layout_version already applied"
else
  echo "garage-init: could not read the cluster layout version" >&2
  exit 1
fi

# 2. Application key.
if key_info=$(garage key info --show-secret "$S3_APP_ACCESS_KEY_ID" 2>/dev/null); then
  stored_secret=$(awk '/^Secret key:/ { print $3 }' <<<"$key_info")
  if [ "$stored_secret" != "$S3_APP_SECRET_ACCESS_KEY" ]; then
    echo "garage-init: key $S3_APP_ACCESS_KEY_ID exists with a DIFFERENT secret than $env_file." >&2
    echo "garage-init: Garage cannot re-import an id; generate a new key id (README) and update api.env too." >&2
    exit 1
  fi
  log "key $S3_APP_ACCESS_KEY_ID already present"
else
  log "importing key $S3_APP_ACCESS_KEY_ID"
  printf '{"accessKeyId":"%s","secretAccessKey":"%s","name":"%s"}' \
    "$S3_APP_ACCESS_KEY_ID" "$S3_APP_SECRET_ACCESS_KEY" "$KEY_NAME" |
    garage json-api ImportKey - >/dev/null
fi

# 3. Bucket and grant (`bucket allow` is itself idempotent).
if garage bucket info "$BUCKET" >/dev/null 2>&1; then
  log "bucket $BUCKET already present"
else
  log "creating bucket $BUCKET"
  garage bucket create "$BUCKET" >/dev/null
fi
garage bucket allow --read --write --owner "$BUCKET" --key "$S3_APP_ACCESS_KEY_ID" >/dev/null
garage health >/dev/null
log "ready: bucket $BUCKET, key $S3_APP_ACCESS_KEY_ID (read, write, owner)"
