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
macOS build passed. The public workflow is the source of build results. Automatic
requests build test artifacts only; they never publish releases or update clients.

## Tooling ownership

Native tooling lives under `apps/native/scripts`:

- `dev/`: Vite development document and shutting down the exact worktree app.
- `build/`: shared app lifecycle and local AI resource preparation, used by dev,
  E2E and release builds.
- `release/`: installer packaging and release artifact/manifest format.
- `ci/`: GitHub draft publication tooling, not invoked by the current workflow.

The public distribution repository keeps its request validation, private checkout,
log filtering, dependency cache and upload allowlist under `scripts/ci/`.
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
storage provider. Latest/stable channels, public release publication, client updates
and app-owned provider CLI installation are separate, not-yet-enabled steps.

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
