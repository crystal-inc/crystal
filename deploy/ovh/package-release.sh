#!/usr/bin/env bash
# Package a built checkout into the release tarball crystal-deploy installs on
# the OVH host. Run from a checkout whose private submodule is initialized and
# whose server and render-core WASM artifacts are already built (see README.md,
# "Budowa artefaktów"); .github/workflows/deploy-ovh.yml runs exactly this.
#
# Usage: bash deploy/ovh/package-release.sh <output-dir>
# Env:   RELEASE_REF      the ref the release was requested as (informational)
#        RELEASE_RUN_URL  the workflow run that built it (informational)
#        ALLOW_SUBMODULE_DRIFT=1  package the submodule's checked-out HEAD even
#                         when it differs from the recorded pointer (local tests)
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
pinned_server_sha=$(git rev-parse "HEAD:$server_repo")
if [ "$server_sha" != "$pinned_server_sha" ] && [ "${ALLOW_SUBMODULE_DRIFT:-0}" != 1 ]; then
  echo "✗ $server_repo is at $server_sha but $sha pins $pinned_server_sha" >&2
  exit 1
fi

required=(
  apps/server/dist/main/api.js
  packages/render-core/dist/render_core.js
  packages/render-core/dist/render_core.wasm
)
for path in "${required[@]}"; do
  if [ ! -s "$path" ]; then
    echo "✗ build output missing: $path" >&2
    exit 1
  fi
done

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

git archive --format=tar HEAD | tar -xf - -C "$tree"
rm -rf "$tree/apps/server" "$tree/.private"
mkdir -p "$tree/apps/server"
git -C "$server_repo" archive --format=tar "HEAD:apps/server" | tar -xf - -C "$tree/apps/server"

cp -R apps/server/dist "$tree/apps/server/dist"
# The server loads exactly these two at runtime, through the package's
# "./dist/*" export (frontier-layout's render-core text metrics).
mkdir -p "$tree/packages/render-core/dist"
cp packages/render-core/dist/render_core.js packages/render-core/dist/render_core.wasm \
  "$tree/packages/render-core/dist/"

{
  printf 'sha=%s\n' "$sha"
  printf 'server_sha=%s\n' "$server_sha"
  printf 'ref=%s\n' "${RELEASE_REF:-}"
  printf 'built_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'run_url=%s\n' "${RELEASE_RUN_URL:-}"
} >"$tree/RELEASE"

mkdir -p "$out_dir"
tarball=$(cd "$out_dir" && pwd)/$sha.tar.gz
tar ${tar_flags[@]+"${tar_flags[@]}"} -C "$tree" -czf "$tarball" .
echo "$tarball"
