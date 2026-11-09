#!/usr/bin/env bash
# Package a built checkout into the release tarball crystal-deploy installs on
# the OVH host. Run from a checkout whose private submodule is initialized and
# whose artifacts were built by build-release.mjs (see README.md,
# "Budowa artefaktów"); .github/workflows/deploy-ovh.yml runs exactly this.
#
# Usage: bash deploy/ovh/package-release.sh <output-dir>
# Env:   RELEASE_REF      the ref the release was requested as (informational)
#        RELEASE_RUN_URL  the workflow run that built it (informational)
#
# Writes <output-dir>/<commit-sha>.tar.gz and prints its path on stdout.
#
# The tarball is the tracked tree at HEAD plus the build outputs, and nothing
# else: `git archive` leaves out node_modules, target/, .git and every other
# untracked cache by construction. `apps/server` is shipped as a REAL directory
# (the private server's apps/server subtree) instead of the workspace symlink
# into .private/crystal-server. With the directory in place the logical and the
# physical path are the same, so `pnpm install` on the host lays out ordinary
# relative links and none of the submodule plumbing (the node_modules mirror and
# the back-link in scripts/links.manifest.sh) has to exist on the server.
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "usage: $0 <output-dir>" >&2
  exit 2
fi
out_dir=$1

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

server_repo=.private/crystal-server
sha=$(git rev-parse HEAD)
server_sha=$(git -C "$server_repo" rev-parse HEAD)
# No dirty-source or gitlink override exists for a production archive.
node deploy/ovh/release-provenance.mjs checkout "$PWD" >&2

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
tree=$stage/release
mkdir -p "$tree"

# macOS tar (bsdtar) otherwise adds AppleDouble files and xattr headers that
# GNU tar on the host warns about.
tar_flags=()
if tar --version 2>/dev/null | grep -q bsdtar; then
  export COPYFILE_DISABLE=1
  tar_flags+=(--no-mac-metadata --no-xattrs)
fi

# Materialize each archive before extraction. BSD tar can stop reading after
# its end marker while git is still writing padding, causing SIGPIPE/exit 141.
git archive --format=tar --output="$stage/public.tar" "$sha"
tar -xf "$stage/public.tar" -C "$tree"
rm "$stage/public.tar"
rm -rf "$tree/apps/server" "$tree/.private"
mkdir -p "$tree/apps/server"
git -C "$server_repo" archive --format=tar --output="$stage/server.tar" "$server_sha:apps/server"
tar -xf "$stage/server.tar" -C "$tree/apps/server"
rm "$stage/server.tar"

cp -R apps/server/dist "$tree/apps/server/dist"
cp packages/render-core/dist/release-provenance.json "$tree/RELEASE_PROVENANCE.json"
# The server loads exactly these two at runtime, through the package's
# "./dist/*" export (frontier-layout's render-core text metrics).
mkdir -p "$tree/packages/render-core/dist"
cp packages/render-core/dist/render_core.js packages/render-core/dist/render_core.wasm \
  "$tree/packages/render-core/dist/"

{
  printf 'sha=%s\n' "$sha"
  printf 'server_sha=%s\n' "$server_sha"
  printf 'installer_contract=2\n'
  printf 'ref=%s\n' "${RELEASE_REF:-}"
  printf 'built_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'run_url=%s\n' "${RELEASE_RUN_URL:-}"
} >"$tree/RELEASE"

node "$tree/deploy/ovh/release-provenance.mjs" archive "$tree" >&2

mkdir -p "$out_dir"
tarball=$(cd "$out_dir" && pwd)/$sha.tar.gz
tar ${tar_flags[@]+"${tar_flags[@]}"} -C "$tree" -czf "$tarball" .
echo "$tarball"
