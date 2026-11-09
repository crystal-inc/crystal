#!/usr/bin/env bash
# crystal-deploy — switch the OVH host to a release built by
# .github/workflows/deploy-ovh.yml (or by deploy/ovh/package-release.sh).
#
#   crystal-deploy <commit-sha> [--skip-backup]   install and activate a release
#   crystal-deploy --rollback                     re-activate the previous release
#
# Installed once by root as /usr/local/sbin/crystal-deploy (root:root 0755);
# the deploy user may run exactly this through crystal-deploy.sudoers. See
# README.md, "Wdrażanie z GitHub Actions".
#
# A deploy reads /var/lib/crystal-deploy/incoming/<sha>.tar.gz, unpacks it into
# /opt/crystal/releases/<sha>, installs the server's dependencies and Chromium,
# checks the configuration, takes a backup, switches /opt/crystal/current,
# restarts the API and verifies /health/deployment readiness and rollout mode.
# A failed health check switches the CODE back to the release that was active
# before. Database migrations the new release ran are NOT undone.
set -Eeuo pipefail
umask 022
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly CRYSTAL_ROOT=/opt/crystal
readonly RELEASES=$CRYSTAL_ROOT/releases
readonly CURRENT=$CRYSTAL_ROOT/current
readonly PREVIOUS_FILE=$CRYSTAL_ROOT/previous-release
readonly INCOMING=/var/lib/crystal-deploy/incoming
readonly COMPOSE_ENV=/etc/crystal/compose.env
readonly API_ENV=/etc/crystal/api.env
readonly SERVICE_USER=crystal
readonly SERVICE_HOME=/var/lib/crystal
readonly LOCK_FILE=/run/lock/crystal-deploy.lock
readonly API_HEALTH_URL=http://127.0.0.1:3001/health/deployment
readonly HEALTH_TIMEOUT_SECONDS=${CRYSTAL_DEPLOY_HEALTH_TIMEOUT:-120}
readonly KEEP_RECENT_RELEASES=3
readonly README_HINT='deploy/ovh/README.md'

log() { printf '%s [crystal-deploy] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
warn() { log "WARNING: $*" >&2; }
die() {
  log "ERROR: $*" >&2
  exit 1
}
trap 'log "FAILED (exit $?) at line $LINENO: $BASH_COMMAND" >&2' ERR

usage() {
  cat <<'USAGE'
usage: crystal-deploy <40-hex commit sha> [--skip-backup]
       crystal-deploy --rollback
USAGE
}

# Queryable without root, locks or services; CI must check before uploading.
if [ "$#" -eq 1 ] && [ "$1" = --contract-version ]; then
  printf '2\n'
  exit 0
fi

# ---------------------------------------------------------------- arguments

mode=deploy
sha=
skip_backup=0
for arg in "$@"; do
  case "$arg" in
    --skip-backup) skip_backup=1 ;;
    --rollback) mode=rollback ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      if [[ "$arg" =~ ^[0-9a-f]{40}$ ]] && [ -z "$sha" ]; then
        sha=$arg
      else
        usage >&2
        die "invalid argument: '$arg' (a release is a full 40-character lower-case commit sha)"
      fi
      ;;
  esac
done
if [ "$mode" = rollback ]; then
  if [ -n "$sha" ] || [ "$skip_backup" = 1 ]; then
    usage >&2
    die "--rollback takes no other arguments"
  fi
elif [ -z "$sha" ]; then
  usage >&2
  die "missing release sha"
fi

[ "$(id -u)" -eq 0 ] || die "must run as root (sudo /usr/local/sbin/crystal-deploy …)"

mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || die "another crystal-deploy is running (lock $LOCK_FILE); try again when it finishes"

# ---------------------------------------------------------------- helpers

# The release directory name of whatever /opt/crystal/current points at, or
# nothing on a host that has never had a release activated.
active_release() {
  if [ -L "$CURRENT" ]; then
    basename "$(readlink "$CURRENT")"
  elif [ -e "$CURRENT" ]; then
    die "$CURRENT exists but is not a symlink; move it into $RELEASES/<sha> first"
  fi
}

recorded_previous() {
  if [ -f "$PREVIOUS_FILE" ]; then
    local previous
    previous=$(tr -d '[:space:]' <"$PREVIOUS_FILE")
    [[ "$previous" =~ ^[0-9a-f]{40}$ ]] && printf '%s' "$previous"
  fi
  return 0
}

record_previous() {
  if [ -n "$1" ]; then
    printf '%s\n' "$1" >"$PREVIOUS_FILE.tmp"
    mv -f "$PREVIOUS_FILE.tmp" "$PREVIOUS_FILE"
  fi
}

# Runs a command as the service user with a clean environment, in a directory.
as_service() {
  local dir=$1
  shift
  runuser -u "$SERVICE_USER" -- env -i -C "$dir" \
    HOME="$SERVICE_HOME" PATH="$PATH" LANG=C.UTF-8 CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$@"
}

compose() {
  local release=$1
  shift
  docker compose --env-file "$COMPOSE_ENV" -f "$RELEASES/$release/deploy/ovh/compose.yaml" "$@"
}

install_browser() {
  local release=$1
  log "installing Playwright Chromium for $SERVICE_USER"
  as_service "$RELEASES/$release/apps/server" \
    node_modules/.bin/playwright install --only-shell chromium
}

# Atomically repoint /opt/crystal/current, then restart the API. A
# restart that fails is reported, not fatal: the health check that follows is
# what decides, so a failed restart still ends in the automatic switch back.
activate() {
  local release=$1
  log "switching $CURRENT -> $RELEASES/$release"
  ln -sfn "$RELEASES/$release" "$CRYSTAL_ROOT/.current.tmp"
  mv -T "$CRYSTAL_ROOT/.current.tmp" "$CURRENT"
  log "restarting crystal-api"
  systemctl restart crystal-api || warn "systemctl restart crystal-api failed"
}

# A release succeeds only with actual readiness and the explicit configured mode.
healthy() {
  local deadline validator
  validator=$CURRENT/deploy/ovh/deployment-health.mjs
  [ -f "$validator" ] || { warn "legacy code restored; deployment readiness remains unverified"; return 1; }
  deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
  log "deployment readiness: $API_HEALTH_URL (up to ${HEALTH_TIMEOUT_SECONDS}s)"
  while [ "$SECONDS" -lt "$deadline" ]; do
    if curl -fsS --max-time 5 "$API_HEALTH_URL" 2>/dev/null |
      node "$validator" "$API_ENV" 2>/dev/null; then
      log "API write-ready with configured Teams mode"
      return 0
    fi
    sleep 2
  done
  warn "API deployment readiness and configured Teams mode were not confirmed"
  return 1
}

verify_release_contract() {
  local directory=$1
  [ -s "$directory/RELEASE_PROVENANCE.json" ] &&
    [ -s "$directory/deploy/ovh/deployment-health.mjs" ] ||
    die "release lacks deployment contract 2; use a reviewed compatible release"
  node "$directory/deploy/ovh/release-provenance.mjs" archive "$directory" ||
    die "release provenance or installer contract is invalid"
}

print_api_log() {
  warn "last crystal-api log lines:"
  journalctl -u crystal-api -n 40 --no-pager >&2 || true
}

migration_warning() {
  cat >&2 <<EOF

  !!! The CODE was switched back, the DATABASE was not.
  !!! If the failed release ran database migrations, the previous code may not
  !!! work with the new schema. To return to the state before this deploy,
  !!! restore the backup taken just before the switch: see $README_HINT,
  !!! "Aktualizacja i wycofanie" (step "Wycofanie z migracją") and
  !!! "Próbne odtworzenie" for the pg_restore / rclone copy commands.

EOF
}

# Warn (never fail) when a file the release ships differs from the copy the
# host actually runs — those are installed by hand, not by this script.
warn_on_drift() {
  local release=$1 shipped installed
  while read -r shipped installed; do
    if [ -f "$installed" ] && ! cmp -s "$RELEASES/$release/$shipped" "$installed"; then
      warn "$installed differs from $shipped in this release; review and reinstall it by hand"
    fi
  done <<EOF
deploy/ovh/crystal-api.service /etc/systemd/system/crystal-api.service
deploy/ovh/crystal-backup.service /etc/systemd/system/crystal-backup.service
deploy/ovh/crystal-backup.timer /etc/systemd/system/crystal-backup.timer
deploy/ovh/crystal-deploy.sh /usr/local/sbin/crystal-deploy
deploy/ovh/crystal-deploy.sudoers /etc/sudoers.d/crystal-deploy
EOF
}

take_backup() {
  local kind=${1:-predeploy} source=${2:-$CURRENT} requested receipt snapshot
  local backup_command=$kind
  [ "$(/usr/local/sbin/crystal-backup --contract-version)" = 1 ] ||
    die "install the current backup helper with deploy/ovh/install-backups.sh first"
  [ "$kind" != daily ] || backup_command=bootstrap
  requested=$(date -u +%s)
  log "backup: fresh $kind snapshot"
  if ! receipt=$(/usr/local/sbin/crystal-backup "$backup_command" --deploy-lock-held "$source"); then
    die "backup failed; nothing was switched after this failure. Inspect crystal-backup status"
  fi
  if ! snapshot=$(printf '%s' "$receipt" | node "$release_dir/deploy/ovh/backups/receipt.mjs" "$kind" "$requested"); then
    die "fresh backup receipt is invalid; refusing deployment"
  fi
  log "verified $kind restic snapshot: $snapshot"
}

prune_releases() {
  local active=$1 previous=$2 kept=0 dir name
  rm -rf "$RELEASES"/.*.partial
  while IFS= read -r dir; do
    name=$(basename "$dir")
    if [ "$name" = "$active" ] || [ "$name" = "$previous" ]; then
      continue
    fi
    if [ "$kept" -lt "$KEEP_RECENT_RELEASES" ]; then
      kept=$((kept + 1))
      continue
    fi
    log "pruning old release $name"
    rm -rf "$dir"
  done < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%T@ %p\n' |
    sort -rn | cut -d' ' -f2-)
}

# ---------------------------------------------------------------- rollback

if [ "$mode" = rollback ]; then
  active=$(active_release)
  target=$(recorded_previous)
  [ -n "$target" ] || die "no previous release recorded in $PREVIOUS_FILE"
  [ "$target" != "$active" ] || die "the recorded previous release $target is already active"
  [ -s "$RELEASES/$target/apps/server/dist/main/api.js" ] ||
    die "previous release $RELEASES/$target is missing or incomplete"
  log "rolling back from ${active:-<none>} to $target"
  verify_release_contract "$RELEASES/$target"
  node "$RELEASES/$target/deploy/ovh/check-config.mjs" "$COMPOSE_ENV" "$API_ENV"
  install_browser "$target"
  activate "$target"
  record_previous "$active"
  if healthy; then
    log "rollback to $target complete; '$0 --rollback' again would return to $active"
    migration_warning
    exit 0
  fi
  print_api_log
  die "rolled back to $target but it is NOT healthy; the host needs manual attention"
fi

# ---------------------------------------------------------------- deploy

tarball=$INCOMING/$sha.tar.gz
[ -f "$tarball" ] && [ ! -L "$tarball" ] || die "release tarball $tarball not found"

active=$(active_release)
[ "$sha" != "$active" ] || die "$sha is already the active release"
log "deploying $sha (active: ${active:-<none — first deploy>})"

if [ ! -f "$COMPOSE_ENV" ]; then
  hint="create it as described in $README_HINT, \"Pierwsze uruchomienie\""
  if [ -n "$active" ] && [ -f "$CURRENT/deploy/ovh/.env" ]; then
    hint="move the old per-release file: install -m 600 -o root -g root $CURRENT/deploy/ovh/.env $COMPOSE_ENV"
  fi
  die "$COMPOSE_ENV is missing; $hint"
fi
[ -f "$API_ENV" ] || die "$API_ENV is missing; see $README_HINT, \"Pierwsze uruchomienie\""
id "$SERVICE_USER" >/dev/null 2>&1 || die "service user '$SERVICE_USER' does not exist"
systemctl cat crystal-api.service >/dev/null 2>&1 ||
  die "crystal-api.service is not installed; see $README_HINT, \"Pierwsze uruchomienie\""
if command -v corepack >/dev/null 2>&1; then
  pnpm_cmd=(corepack pnpm)
elif command -v pnpm >/dev/null 2>&1; then
  pnpm_cmd=(pnpm)
else
  die "neither corepack nor pnpm is installed (README: \"Pierwsze uruchomienie\", step 1)"
fi

# a. Unpack as the unprivileged service user into a scratch directory, and
# rename it into place only once the whole archive is out.
release_dir=$RELEASES/$sha
partial=$RELEASES/.$sha.partial
mkdir -p "$RELEASES"
rm -rf "$partial"
log "unpacking $tarball"
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0755 "$partial"
as_service "$partial" tar -xzf - --no-same-owner <"$tarball"
release_sha=$(sed -n 's/^sha=//p' "$partial/RELEASE" 2>/dev/null || true)
[ "$release_sha" = "$sha" ] || die "tarball RELEASE names '${release_sha:-nothing}', expected $sha"
for path in apps/server/package.json apps/server/dist/main/api.js \
  packages/render-core/dist/render_core.js packages/render-core/dist/render_core.wasm \
  deploy/ovh/compose.yaml deploy/ovh/garage-init.sh pnpm-lock.yaml; do
  [ -s "$partial/$path" ] || die "tarball is missing $path"
done
verify_release_contract "$partial"
# A contract query rejects old hosts in CI; exact comparison also catches an
# out-of-date contract-2 helper before installing dependencies, backup or switch.
cmp -s "$partial/deploy/ovh/crystal-deploy.sh" "${BASH_SOURCE[0]}" ||
  die "installed crystal-deploy differs from this release; review and reinstall the shipped helper before deploying"
# Only a verified archive replaces a directory of the same name — which may
# be the recorded previous release that --rollback would return to.
if [ -e "$release_dir" ]; then
  warn "$release_dir exists from an earlier, unfinished or inactive deploy; replacing it"
  rm -rf "$release_dir"
fi
mv -T "$partial" "$release_dir"
log "release: $(tr '\n' ' ' <"$release_dir/RELEASE")"

# c. Server dependencies, installed as the service user in the FINAL path
# (pnpm and Playwright both record absolute paths). CRYSTAL_PNPM_INSTALL_REENTRY
# is the flag scripts/postinstall.sh already honours: the root postinstall
# regenerates agent rules and initializes git submodules, neither of which
# applies to a release without .git. Only allow-listed install scripts
# (pnpm.onlyBuiltDependencies: esbuild) run. Not --prod: tsx resolves the
# compiled server's "@/" imports through apps/server/tsconfig.json, which
# extends the devDependency @repo/typescript-config. Packages are copied, not
# hard-linked, so the chown below cannot reach into the service user's store.
log "pnpm install --frozen-lockfile --filter server..."
as_service "$release_dir" CRYSTAL_PNPM_INSTALL_REENTRY=1 "${pnpm_cmd[@]}" install \
  --frozen-lockfile --filter 'server...' --package-import-method=copy

# d. Chromium for web capture: system libraries as root, the browser as the
# service user (README: "Przechwytywanie stron (Chromium)").
log "installing Chromium system dependencies"
(cd "$release_dir/apps/server" && DEBIAN_FRONTEND=noninteractive node_modules/.bin/playwright install-deps chromium)
install_browser "$sha"

# The code is read-only for the service user from here on.
chown -R root:root "$release_dir"
chmod -R u+rwX,go+rX,go-w "$release_dir"
touch "$release_dir"

# Loading the composition root pulls in the server's whole module graph
# (workspace packages, native modules, the tsconfig "@/" paths tsx resolves)
# without reading any configuration or opening a connection.
log "checking the server's module graph loads"
as_service "$release_dir/apps/server" node --import tsx -e 'await import("./dist/main/compose.js"); await import("./scripts/migrate-resource-catalog.ts")' ||
  die "the server's module graph does not load from $release_dir"

# e. Configuration.
log "checking configuration"
node "$release_dir/deploy/ovh/check-config.mjs" "$COMPOSE_ENV" "$API_ENV"
compose "$sha" config --quiet
warn_on_drift "$sha"

# The very first deploy also starts the data services, which updates leave
# alone: a changed data-service definition is applied by hand, deliberately.
if [ -z "$active" ]; then
  log "first deploy: starting postgres, redis and garage"
  compose "$sha" up -d --wait postgres redis garage
  # A missing current symlink is not proof of an empty database/object store.
  tables=$(compose "$sha" exec -T postgres psql -U crystal -d crystal -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
  [ "$tables" = 0 ] || die "first deploy found existing database tables; use an explicit recovery/adoption procedure"
  bash "$RELEASES/$sha/deploy/ovh/garage-init.sh" "$COMPOSE_ENV"
  objects=$(compose "$sha" run --rm --no-deps object-backup lsf --max-depth 1 garage:crystal-data)
  [ -z "$objects" ] || die "first deploy found existing objects; use an explicit recovery/adoption procedure"
fi

# f. Backup of the data the running release wrote.
if [ "$skip_backup" = 1 ]; then
  warn "--skip-backup: switching WITHOUT a fresh backup"
elif [ -z "$active" ]; then
  log "first deploy: no running release, skipping the backup"
else
  take_backup predeploy "$CURRENT"
fi

# g. Switch.
previous_before=$(recorded_previous)
activate "$sha"
record_previous "$active"

# h. Health check, with automatic code rollback.
if ! healthy; then
  print_api_log
  if [ -z "$active" ]; then
    die "first deploy of $sha is NOT healthy and there is no earlier release to return to"
  fi
  warn "release $sha is NOT healthy — switching back to $active"
  activate "$active"
  if [ -n "$previous_before" ]; then
    record_previous "$previous_before"
  else
    rm -f "$PREVIOUS_FILE"
  fi
  if healthy; then
    log "switched back to $active, which is healthy"
  else
    if [ ! -f "$CURRENT/deploy/ovh/deployment-health.mjs" ] &&
      curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:3001/health 2>/dev/null; then
      warn "legacy code liveness restored; Teams readiness is unverified and the new deploy remains FAILED"
    else
      warn "switched back to $active, but deployment readiness is unverified — the host needs manual attention"
    fi
  fi
  migration_warning
  die "deploy of $sha FAILED its health check; the host runs $active again"
fi

# Backups are provisioned before the first deploy. Take the first coherent
# daily snapshot after readiness, then activate the already-installed timer.
if [ "$skip_backup" != 1 ]; then
  if [ -z "$active" ]; then take_backup daily "$release_dir"; fi
  systemctl enable --now crystal-backup.timer
fi

# i. Keep the active, the recorded previous and the most recent releases.
prune_releases "$sha" "$active"
rm -f "$tarball"
log "deploy of $sha complete (previous: ${active:-none}; roll back with: sudo crystal-deploy --rollback)"
