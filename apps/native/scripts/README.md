# Native builds and releases

Crystal's macOS distribution builds run in the public
`crystal-inc/crystal-releases` repository on Apple Silicon and Intel runners.
The application repository requests a build. Both architectures use the same
resolved source commit and its pinned private server dependency. Packaging
targets the hosted Crystal backend.

## Build requests

**Request nightly macOS build** runs daily at 03:17 Europe/Warsaw on `main`
and accepts manual requests there. The public **Build macOS installers**
workflow also builds **Preview** on demand. Leave the source on `main` to
test its current commit. Download the matching signed and notarized DMG
from the draft linked by the workflow. Keep the release in draft.

**Crystal Preview.app** has its own identifier (`com.crystal.design.preview`),
profile and sign-in scheme (`crystal-auth-dev-preview`). It can run beside
Crystal. Use a test account for separate cloud documents. The Preview build
uses the hosted API and does not create an isolated backend. Install another
DMG to change the version. Preview never reserves a release number, offers
channel selection or installs updates. It cannot certify a rollback pair.

Create a Developer ID provisioning profile for the Preview identifier on
the existing Apple team. Set `PREVIEW_PROVISIONING_PROFILE_BASE64` in
`crystal-releases` and leave the production profile unchanged.

## Channels and promotion

In `crystal-releases`, open **Manage Crystal releases** on protected `main`.
**Promote Nightly to Stable** selects Nightly at dispatch or an explicitly
chosen eligible historical Nightly. Both architectures keep the original
Developer ID signed and notarized application, DMG, version-bound Tauri
signature, archive and checksums. The internal Latest stage is retired.
Keep GitHub Latest, historical releases, `latest.json`, the legacy Stable
manifest and its event stream for existing installations.

A Nightly such as `1.0.20-nightly.20270102.3` becomes Stable `1.0.20` without
a rebuild. The next patch series starts at `1.0.21-nightly.20270103.1`.
The date follows run creation in UTC. The suffix counts reservations for the
same numeric version across dates. A rerun keeps its original identity.
Major, minor or patch applies when opening a series. A separate global build
number keeps increasing across releases and withdrawals. Each channel also has
its own decision revision so a newer decision may offer an older package.

## Automatic app updates

On a writable installed Mac, the new updater defaults to Stable and saves the
channel on that device. Development, E2E and Preview builds skip automatic updates.
A change to a channel offering the running build requires no download or restart.
A different authorized package downloads in the background. The same **Update
ready** notice offers **Restart now** or **Later** for upgrades, switches and
rollbacks. A pending package is checked again on restart or normal quit. A
withdrawn package, expired decision or unavailable final check skips installation.
Closing a window while the process remains alive does not install a package.

SSE hints trigger an uncached channel lookup. The updater verifies signed
decisions, revision history, the archive digest and its Tauri signature.
The signed raw GitHub fallback can prepare an update during an API outage.
The API must confirm it before installation. A user waiting for compatible
Stable can still receive an emergency return for the running Nightly.

## Activation and withdrawal

Follow [the release runbook](https://github.com/crystal-inc/crystal-releases/blob/main/docs/mac-release-channels.md)
for key setup, distribution checks, pair approval and recovery.

1. Deploy the dual-protocol server and download page. Configure the separate
   Ed25519 public key on the server and in the release workflow, and keep the
   decision private key confined to the publisher. Preserve the Tauri key.
2. Ship the first compatible Stable A as an ordinary increasing update. Earlier
   clients cannot downgrade and may still need a higher corrective version.
3. Before allowing B to return to A, verify installed A → B → A on both CPU
   architectures, including offline edits, local files and exactly-once sync.
   Record the reviewed pair and report digest in `channels/policy.json`.
   Approve voluntary downgrades separately. Monitor the daily renewal of
   seven-day decisions.
4. Choose **Rollback Stable** or **Rollback Nightly**. Both channels withdraw
   a shared bad build. Without an approved destination the affected channel
   stops offering downloads until a safe replacement is published. Check the
   workflow summary and all public distribution paths.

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
exposed only to Nightly packaging. The public key belongs in app configuration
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
