# Native builds and releases

Crystal's macOS distribution builds run in the public
`crystal-inc/crystal-releases` repository on Apple Silicon and Intel runners.
The private source repository requests a build; both architectures use the same
resolved source commit and its pinned private server dependency. Packaging
targets the hosted Crystal backend.

## Build requests

| Trigger                                            | Result                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| Daily schedule at 03:17 Europe/Warsaw              | Nightly from the current private `main` after both architecture builds succeed |
| Manual private request, nightly selected (default) | Nightly from `main`                                                            |
| Manual request, test selected                      | Test installers for the selected source and version                            |

PRs and pushes do not request native builds. Scheduled runs use the default
branch, and nightly requests require `main`. Both scheduled and manual nightly
requests share a build key, so a newer request can cancel an older build in progress.
The schedule can run later when GitHub Actions is busy, following
[GitHub scheduling behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

A successful request means the public pipeline accepted it; it does not mean the
app compiled. Check the public pipeline for the build result.

For a manual nightly, open **Actions → Request native macOS build → Run workflow**
in `crystal`, use `main` and keep nightly selected. Its version is assigned by
the public build; the test version input is ignored. Select test instead to build
installers without publishing a nightly.

For a manual test, you can also open **Actions → Build macOS installers → Run workflow** in
`crystal-releases`. Select a trusted source branch, tag or commit and a numeric
version without `v`. Successful architecture jobs provide a DMG, a signed
updater archive, its signature and SHA-256 checksums as temporary artifacts,
retained for seven days.

## Channels and promotion

- **nightly** follows successful daily or manually requested builds from `main`.
- **latest** manually selects an existing nightly build.
- **stable** manually selects an existing latest build by default. Choosing
  nightly as the source explicitly skips the latest stage.

Use **Actions → Promote Crystal release → Run workflow** in `crystal-releases`.
Choose latest or stable as the destination. The source choice applies to stable
and defaults to latest; the latest destination always takes its build from
nightly. Enter a build ID to select a historical release, or leave it empty to
use the current build in the selected source channel.

Promotion reuses exactly the same installers, updater archives, signatures,
version and checksums. It checks build identity, source channel and artifact
bytes, then verifies the uploaded asset sizes and SHA-256 digests before
publication. Published files are never overwritten. An interrupted draft upload
can resume only when its existing files match the verified build.

Historical channel releases remain available. Each channel has a separate
current build pointer containing its updater manifest. Every release also
includes a manifest whose download URLs point to that release. Publication and
promotion are serialized, and a slow older build cannot move nightly backwards.
GitHub's **Latest** badge belongs to stable; Crystal's latest channel is a
prerelease.

## Build identity and versions

Every release records its source commit, version, build ID, artifact checksums,
sizes and updater signatures. Promotion also records its source channel and the
actor who requested it.

Nightly takes major/minor from the pinned application's version and uses the
public build workflow's run number as patch, for example `0.1.124`. Test runs
also consume run numbers, so gaps are expected. Manual tests use their requested
version. Channels are separate from versions: promotion never renumbers a build.

The build ID is GitHub's workflow run ID, not the version patch. Use the ID
shown on a channel release when selecting a specific build for promotion.

## Packaging and signing

The current pipeline produces DMGs containing ad-hoc signed applications. It
signs and verifies nested native code before signing the containing app.
Packaging inserts the final app into the prepared installer design and verifies
it before creating the compressed DMG. CI reuses the prepared artwork and Finder
layout.

These installers do not require an Apple membership and are not notarized. macOS
may require explicit approval in Privacy & Security on first launch. Apple
Developer ID signing and notarization are supported by packaging but are not
enabled in the public pipeline.

Updater signatures are independent of Apple signing. The pipeline signs the
updater archive and verifies it against the public key included in the app
before it can be uploaded. A mismatched private key fails packaging. Signatures
and archives remain unchanged during promotion; only manifest download URLs
change. The app configuration points to the stable manifest.

## Automatic app updates

Installed macOS release builds check the stable manifest in the background at
startup. A persisted six-hour cooldown prevents repeated launches from making
repeated requests; it is not a periodic timer. A changed installed version checks
again. Development and E2E apps do not update themselves.

Only an explicit automatic installation policy enables background installation.
The client downloads over HTTPS, verifies the updater signature with its bundled
public key, and replaces the installed app without interrupting the running
session. Once installation finishes, a persistent notice asks the user to quit
and reopen Crystal. There is no restart button or automatic restart.

Updates require a writable installed app location. The client skips read-only
locations, including a mounted installer, rather than requesting administrator
access in the background. Failed checks and downloads leave the running app
usable. A release signal or reconnect retries immediately; startup-only checks
retry at the next eligible launch.

Release builds keep a server-sent events connection open for the lifetime of the
application, including before sign-in. A new stable signal bypasses the startup
cooldown and immediately starts the same signed background update. One native
worker serializes downloads and ignores versions already installed or ready.
Connections retry with bounded backoff; a reconnect receives the current stable,
covering releases missed while offline or while downloading another update.

Stable promotion notifies the backend only after publishing assets and the stable
pointer. GitHub Actions uses a short-lived OIDC identity restricted to the public
repository, its main branch and promotion workflow. The backend reads the pointer
centrally, persists it in Redis and broadcasts a version hint. CI checks that the
backend acknowledges exactly the published pointer; notification failures can be
retried without changing release artifacts. Latest and nightly do not notify
stable clients.

Clients read the backend's uncached manifest first, with the configured GitHub
manifest as an outage fallback. Only signed downloads can replace the app; a
signal itself does not authorize installation. Changing artifact hosting does
not change this signal protocol.

The client uses configured URLs rather than a GitHub API or token.
Distribution hosting can change independently of its update logic. Existing
clients must receive a configuration change before the old endpoint is retired.

Staged rollouts, manually approved updates and app-managed provider CLI
installation are not enabled.

## Credentials and source privacy

One GitHub App is installed on Crystal, its private server repository and the
public release repository, with Contents write and Metadata read. Both Crystal
and `crystal-releases` need:

| Setting                                  | Value                  |
| ---------------------------------------- | ---------------------- |
| Variable `CRYSTAL_RELEASE_BOT_CLIENT_ID` | App Client ID          |
| Secret `CRYSTAL_RELEASE_BOT_PRIVATE_KEY` | Entire PEM private key |

Build requests use a write token restricted to the public repository. Source
fetching uses read-only tokens restricted to the private source repositories.
Tokens are revoked when their jobs finish. These runtime restrictions do not
reduce the permissions available to someone holding the App's private key.
Publication and promotion use the public job's `GITHUB_TOKEN` with Contents
write; no additional publication token is needed.

Stable notifications use the public variable `CRYSTAL_RELEASE_NOTIFY_URL` and
the notification job's `id-token: write` permission. They need no permanent secret
or token in the distributed app.

Only `crystal-releases` also needs `TAURI_SIGNING_PRIVATE_KEY` (the complete
encrypted updater key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. They are
exposed only to the packaging step. The public key belongs in app configuration
and is not a secret. Changing the signing key after distributing clients
requires a planned key rotation so existing clients can verify subsequent
updates.

Public logs suppress private checkout, dependency, test and compiler output.
Failures report the stage and exit code; reproduce the stage privately for full
diagnostics. Uploads allow only installers, signed updater archives, signatures,
checksums, updater manifests and validated public build and channel records. The
source checkout and raw build diagnostics are not uploaded.

## Dependency caches

CI caches public SDKs, toolchains, signature verifier downloads and registry
package downloads. Cache keys account for architecture, tool versions and
dependency locks. Cache misses install the required dependencies; builds still
verify their versions and integrity.

Public npm packages are fetched in isolation, without lifecycle scripts, before
private workspaces are installed. Locks containing file, Git, URL or patched
package resolutions disable the npm package cache. Private source, installed
workspaces, project build outputs and private dependencies are not cached.
Compilation runs for each build; promotion does not compile again.
