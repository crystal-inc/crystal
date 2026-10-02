# Native macOS builds and distribution

## Where builds run

The heavy macOS pipeline lives in `crystal-inc/crystal-releases`, on standard
Apple Silicon and Intel GitHub runners. Its public workflow is
`.github/workflows/build-macos.yml`. It fetches one private Crystal commit and
only its pinned `crystal-server` submodule, then reuses
`pnpm --dir apps/native release:package` to build and verify the app and DMG.

The private `.github/workflows/native-release.yml` only requests that build:

- Internal pull requests touching native release tooling or bundle configuration.
- Pushes to `main`.
- Manual requests with a version such as `0.1.0`.

Fork and Dependabot pull requests cannot request builds with the App credentials.
A green private dispatch job confirms the request was accepted, **not** that the
macOS build passed. The public workflow is the source of build results. Internal
PRs and manual requests create test artifacts. Pushes to `main` create a nightly
release after both architectures succeed. Publishing installers does not enable
client updates.

## Tooling ownership

Native tooling lives under `apps/native/scripts`:

- `dev/`: Vite development document and shutting down the exact worktree app.
- `build/`: shared app lifecycle and local AI resource preparation, used by dev,
  E2E and release builds.
- `release/`: installer packaging and release artifact/manifest format.
- `ci/`: GitHub draft publication tooling, not invoked by the current workflow.

The public distribution repository keeps its request validation, private checkout,
log filtering, dependency cache and upload allowlist under `scripts/ci/`.
`scripts/release/` owns channel rules, artifact verification and publication. Its
internal CLI separates those rules from the GitHub storage adapter; another
storage adapter can preserve the same build and channel records.
The manual installer design tools live beside the assets in
`apps/native/src-tauri/dmg/tools/`; CI uses the prepared template directly.

## First manual test

In `crystal-releases`, open **Actions → Build macOS installers → Run workflow**.
Choose the source branch or exact commit and a stable version without `v`.
Before this source PR is merged, choose `codex/native-release-ci`; afterwards
`main` is the default. The request is resolved to one SHA before either macOS job.

Each successful job exposes a seven-day `crystal-macos-*` artifact containing
only its DMG and `SHA256SUMS`. The packages use ad-hoc signatures and do not
require an Apple membership. They are not Apple-notarized, so macOS may require
explicit approval in Privacy & Security. Test them on the matching architecture.

Private checkout messages, dependency output, test output and compiler diagnostics
are suppressed in public logs. Failures identify the stage and exit code; reproduce
that stage in the private source repository for detailed diagnostics. Public caches
contain the Emscripten SDK, pinned Tauri CLI, public Rust toolchain, crates.io
package archives and public npm registry packages. Keys include architecture,
tool versions or dependency lock fingerprints. A missing cache falls back to
installation; cached packages still go through version and integrity checks.

The pnpm store is populated in isolation using only the lockfile and public npm
registry, with scripts disabled. It is saved before installing or building private
workspaces. File/Git/URL resolutions and patched packages disable that cache.
Private source, node_modules, Cargo targets, extracted crate sources, Git
dependencies and project WASM are excluded from cache paths. The uploader allows
only the prepared DMG and checksum; raw build metadata is not uploaded.
Installer-only builds do not generate updater archives.

## Release channels and promotion

- **nightly**: automatically published after a successful build requested by a
  push to private `main`. There is no scheduled nightly rebuild.
- **latest**: manually selects a verified nightly build.
- **stable**: manually selects a verified latest build by default. Selecting
  nightly as its source explicitly skips latest.

In the public repository, use **Actions → Promote Crystal release → Run workflow**.
Choose `target` (`latest` or `stable`). `stable_source` defaults to `latest` and
can be changed to `nightly`; it is ignored when the target is latest. Leave
`build_id` empty to select the current build in that source channel, or enter the
numeric ID from a historical channel release. GitHub's form uses a static choice
for the source and a text field for the build; it cannot populate a dependent
build dropdown. Promotion never rebuilds or changes the app version.

Nightly versions use the major/minor in the pinned source `tauri.conf.json` and
replace the patch with the public build workflow's run number, for example
`0.1.124`. Test runs also consume run numbers, so gaps are expected. Channel names
are separate from versions: the exact installer and version remain unchanged
through promotion. The build ID is GitHub's global run ID, not the version patch;
release tags use `nightly-<build_id>`, `latest-<build_id>` and `stable-<build_id>`.
Manual test builds keep the version supplied in their form.

Each published channel release contains only the two installers, `SHA256SUMS`,
`build.json` and `channel.json`. The build record identifies the source commit,
version, architecture filenames, sizes and SHA-256 hashes. The channel record
identifies the source channel and actor. Promotion checks provenance and the
actual bytes before uploading, then checks GitHub's uploaded asset digests before
publishing. Published artifacts are never overwritten; interrupted draft uploads
can resume only if existing assets match the same verified bytes.

`channels/nightly.json`, `channels/latest.json` and `channels/stable.json` in the
public repository point to the current build for each channel. Updating those
small files retains previous releases and their metadata. Publication and
promotion share one concurrency group; a slow older nightly cannot move its
pointer backwards. Stable releases receive GitHub's **Latest** badge. The Crystal
latest channel is a prerelease and has its own pointer.

Publication and promotion use the job's `GITHUB_TOKEN` with Contents write;
no additional App credentials or secrets are needed. Automatic client updates,
Tauri updater signing and staged rollouts remain disabled.

## Installer appearance

`apps/native/src-tauri/dmg/template.dmg` is the committed empty installer shell:
it already contains the Retina background, Applications link and Finder layout.
`buildMacosDmg.ts` copies that template, expands it to fit the app, inserts the
final signed/stapled `Crystal.app`, verifies its signature, and compresses the
result. CI does not render artwork, prepare Retina images, install Python tools
or automate Finder. The window is 720×480 points with native icons and labels.

To change the design, update `apps/native/src-tauri/dmg/background.tiff` locally
and regenerate the template before committing both assets. Python 3.10+ is needed
only for that one-time design step:

```bash
python3 -m venv /tmp/crystal-dmg-tools
/tmp/crystal-dmg-tools/bin/python -m pip install --require-hashes --only-binary=:all: -r apps/native/src-tauri/dmg/tools/requirements.txt
/tmp/crystal-dmg-tools/bin/python apps/native/src-tauri/dmg/tools/create-template.py apps/native/src-tauri/dmg/background.tiff /tmp/crystal-dmg-template.dmg
cp /tmp/crystal-dmg-template.dmg apps/native/src-tauri/dmg/template.dmg
```

The generator pins every public wheel with its SHA-256 hash. Code signing and
notarization remain in `distributeMacos.ts`, around the packaging step.

## GitHub App configuration

One GitHub App is installed on `crystal-inc/crystal`, `crystal-inc/crystal-server`
and `crystal-inc/crystal-releases`, with Contents write and Metadata read.
In **both** `crystal` and `crystal-releases`, configure:

| Kind     | Name                              | Value                      |
| -------- | --------------------------------- | -------------------------- |
| Variable | `CRYSTAL_RELEASE_BOT_CLIENT_ID`   | The App's Client ID        |
| Secret   | `CRYSTAL_RELEASE_BOT_PRIVATE_KEY` | The entire PEM private key |

Source fetching requests Contents **read** restricted to the two source repositories.
Dispatch requests Contents **write** restricted to `crystal-releases`. Tokens are
revoked at job completion. The PEM itself can mint write tokens for all three
installed repositories; runtime token restrictions do not narrow the App's powers.
The existing `GLAZE_SYNC_BOT_*` secrets remain for the other private workflows.

## Prepared signing and updater tooling

The internal CLI runs directly from the repository through `tsx`; nothing is
published to npm. TypeScript is checked separately before running the scripts.

```bash
pnpm --dir apps/native release:package
pnpm --dir apps/native release:package --app-signing developer-id --updater-signing signed
pnpm --dir apps/native release:draft
```

Packaging defaults to an ad-hoc signed app and DMG. `--app-signing developer-id`
adds hardened runtime and Apple notarization/stapling. Independently,
`--updater-signing signed` creates and signs an updater archive with the Tauri key.
The current public workflow uses only the default installer build.

Packaging requires `CRYSTAL_RELEASE_VERSION` and `CRYSTAL_RELEASE_OUTPUT`, and
loads the hosted frontend configuration from `apps/native/hosted.env`. Metadata
records the actual application Git commit plus both signing choices.

`release:draft` validates updater-signed builds for both architectures with Zod,
then creates a GitHub draft. It requires `CRYSTAL_SOURCE_SHA` identifying their
application commit, `CRYSTAL_RELEASE_REPOSITORY`, `CRYSTAL_RELEASE_VERSION`,
`CRYSTAL_RELEASE_OUTPUT` and a scoped `GH_TOKEN`. It never publishes the draft;
the public workflow does not invoke it.

Public preparation uses `npm run ci -- request|cache|artifacts`. The few shell
scripts handle private checkout, log suppression and isolated package fetching.
CI tooling is installed from its own pinned lockfile before private dependencies.

When Apple signing is enabled later, the signing job will need:

| Kind     | Name                                     |
| -------- | ---------------------------------------- |
| Variable | `APPLE_SIGNING_IDENTITY`                 |
| Variable | `APPLE_TEAM_ID`                          |
| Secret   | `APPLE_CERTIFICATE` (base64 `.p12`)      |
| Secret   | `APPLE_CERTIFICATE_PASSWORD`             |
| Secret   | `APPLE_ID`                               |
| Secret   | `APPLE_PASSWORD` (app-specific password) |
| Secret   | `TAURI_SIGNING_PRIVATE_KEY`              |
| Secret   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`     |

Updater signatures are independent of Apple's certificate. Use one stable updater
key pair and embed its public key in the client before enabling automatic updates.
The prepared `latest.json` schema has `installationPolicy: { kind: 'automatic' }`
and a `static-http` storage source, so its URLs can later point to another HTTPS
storage provider. Installer channels and public release publication are separate
from this updater manifest. Client updates and app-owned provider CLI installation
are not enabled yet.

## Verification

```sh
pnpm --filter native exec vitest run --config vitest.release.config.ts
pnpm --filter native exec tsc -p tsconfig.node.json --noEmit
actionlint .github/workflows/native-release.yml
```

In the public distribution repository, install the pinned tooling with
`npm ci --ignore-scripts`, then run `npm run check-types` and `npm test`.
Older actionlint catalogs incorrectly require
`app-id` and reject `client-id` for `actions/create-github-app-token@v3`; compare
those specific findings against the action's current published `action.yml`.
