# Shared provider store and Codex 0.163.0 qualification

Production and dev applications use the same per-user
`com.crystal.design/provider-tools` directories under Application Support and
Caches. Background updates use the existing installer; another app's verified
newer selection is adopted on the next preparation/helper binding. Captured
conversations retain their selected executable. Local AI and MCP session data
remain under each application's own profile.

Cross-process slot locks deduplicate downloads and activation. Metadata writes
preserve newer selections, and shared leases protect selected versions between
CLI invocations. Version probes use independent temporary homes outside the
immutable package. No global CLI fallback or credential migration is introduced.

The official ARM 0.163.0 package no longer includes bundled zsh. Required programs
are `bin/codex`, `bin/codex-code-mode-host` and `codex-path/rg`, with validated
package metadata. Optional resources remain inventoried, integrity checked and
signature checked where executable code. The cached official archive passed the
production installer with digest/signature/version checks, app-server initialize,
real code-mode nested tool execution and packaged rg execution. This qualification
used isolated temporary homes without authentication or inference; Intel 0.163.0
and live authenticated sessions were not exercised.

# Codex 0.161.0 complete-package qualification

Qualified on 2026-10-07 from the official [rust-v0.161.0 release](https://github.com/openai/codex/releases/tag/rust-v0.161.0). The installer selects `codex-package-<target>-apple-darwin.tar.gz`, preserving the vendor's layout version 1. The former single-CLI archives omitted `codex-code-mode-host` and caused real canvas tool calls to fail before reaching Crystal.

| macOS target | Archive bytes | Full payload bytes |   CLI bytes | Archive SHA-256                                                    | CLI SHA-256                                                        |
| ------------ | ------------: | -----------------: | ----------: | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| aarch64      |   131,714,490 |        336,603,987 | 245,096,256 | `f0feee8537daf8dd6b4e0a36e764549ad14afdbb419d8775aeab9feb20182313` | `12ac11d2c7eee27cfae34393986d7b7c9ed0dea537cb749831cdd7033893e6de` |
| x86_64       |   142,998,426 |        360,481,103 | 264,404,976 | `53f7c9081ab83684a3d4fb35dbc4b05d3ebb204beb2eab000626c15f0b15e738` | `f8866e40ddf59530511b0a7b44008ec662c1ee78302ec9c78ada2110f9c11b41` |

Each archive has 42 regular files and 10 directories: CLI, code-mode host, `rg`, packaged zsh, voice host, voice libraries/plugins, runtime manifests, notices and licenses. All are extracted; links, traversal, duplicate entries and excessive expansion are rejected. Required programs and package version/target/layout must match. Every file's digest, size and executable permission are recorded against the immutable archive digest and rechecked before readiness and helper binding. All Mach-O code, required programs and dynamic libraries independently pass strict OpenAI Developer ID verification (`2DC432GLL2`). No executable is resigned or stripped of quarantine. The upstream voice `runtime.json` has an executable permission bit but is data, so signature selection uses code format rather than that permission alone.

The package gets a separate `<architecture>-package` slot. Startup no longer restores a legacy single-binary selection, even if its version is newer than the compiled baseline. Migration prepares the complete official package and leaves legacy copies available to captured sessions/rollback. The helper receives `bin/codex`; vendor sibling/resource discovery therefore resolves the host, path directory and resources. Optional future catalogs can enrich executable metadata without invalidating the same archive inventory. Cleanup traverses only a complete inventory-matching managed tree and conservatively retains unknown files or unsafe paths.

Admission reserves at most four times the compressed size plus 1 MiB for inventory, capped at 2 GiB, with the existing 64 MiB free-space headroom. `installed_bytes` still describes the CLI itself for its exact qualification; it is not the package expansion budget. Download, extraction, resume, activation and shutdown use the existing owner and reservation gates.

The opt-in `official_complete_packages_execute_a_nested_tool` test uses both complete archives through the production installation owner, including digest, signature, isolated version probe, receipt and atomic activation. It verifies helper binding, app-server initialize with experimental API, a real code-mode host session executing `await tools.echo({value: 42})` and receiving its delegate result, plus packaged `rg` execution. Homes and environment are isolated; no credentials, authentication, inference or canvas mutation are used. ARM runs natively. Intel runs through Rosetta, not physical Intel hardware; its first CLI translation took 41 seconds. Cross-architecture qualification allows a bounded 60-second version probe for Rosetta; native ARM and Intel probes retain the original 15-second deadline.

Run after downloading the official archives into a temporary directory:

```sh
CRYSTAL_CODEX_PACKAGE_FIXTURES=/path/to/archives cargo test --lib local_ai::provider_tools::package_tests::official_complete_packages -- --ignored --nocapture
```

Routine native regressions cover complete extraction and all-resource integrity, missing required programs, unsafe archives and expansion bounds, legacy selection migration/restart, richer catalog metadata, owned-path symlinks and conservative package cleanup. Agent loop, dynamic tool bridge, prompts, authentication and Claude installation semantics are unchanged. Live authenticated canvas inference and physical Intel remain separate qualification evidence.

# Claude Code 2.1.289 qualification

Qualified on 2026-10-04 from Anthropic's official native distribution. The [versioned manifest](https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.289/manifest.json) supplies raw `claude` binaries, not archives. Its detached GPG signature passed in a separate temporary keyring using fingerprint `31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE`. Crystal compiles those verified digests and byte sizes as its baseline. Every original executable must independently pass its selected digest, size, permission, Apple signature requirement and isolated version smoke check before atomic activation.

## Startup version selection

Once per Crystal process, the macOS owner checks GitHub's latest non-prerelease
Codex release and Anthropic's native `latest` channel. It accepts only newer
minor/patch versions in the bundled supported major, including Codex's 0.x
major. Metadata failures preserve the installed selection or bundled baseline.
Checks do not require accounts, inference, a service, or a compatibility gate.

Candidates use the existing download, resume, disk admission and staging owner.
Claude's versioned manifest supplies download size and SHA-256. Codex's complete-package release
asset supplies compressed size and SHA-256; its full payload is bounded to
four times the archive size plus inventory allowance, capped at 2 GiB. The original Apple Developer ID
signature and isolated `--version` check remain mandatory for both providers.
Runtime Claude manifests are obtained over HTTPS; the baseline's separate GPG
qualification above is not a runtime GPG gate.

An existing copy remains usable while its replacement downloads. Only verified
copies become the persisted selection for new sessions. Open conversations keep
their captured binary and environment, including Codex process recovery. There
is no app restart or polling timer. A signed future Crystal update may prefetch
its catalog without selecting those tools in the current application process.

| macOS target | Download and executable bytes | SHA-256                                                            |
| ------------ | ----------------------------: | ------------------------------------------------------------------ |
| aarch64      |                   229,616,464 | `03d66745e3bb69ec727d66023696f3820bc0a00a8a5ba725eb6706d0c67cbe69` |
| x86_64       |                   238,082,176 | `358aa0e31666c48b2340ad9fa4003436105086ca12e1ecd4c5266d18598c2f7f` |

Both binaries passed strict Apple Developer ID verification with `anchor apple generic and certificate leaf[subject.OU] = "Q6L2SF6YDW"` (Anthropic) and returned `2.1.289 (Claude Code)` under `--version` with empty temporary HOME and Claude configuration/storage directories. x86_64 ran through Rosetta, not physical Intel hardware. No credentials, login or inference were used for qualification. The manual real-artifact smoke checks installed each host-architecture provider through a local HTTP source and observed its version through the helper's absolute binary path, with updater flags enforced. Each run included a corrupt installation of the other provider: the corrupt provider's connector reports integrity failure, the helper receives its non-executable installation directory, and the healthy provider remains usable.

Claude raw staging preserves its signed bytes; admission reserves download plus staged size and the same headroom as Codex. Each provider owns an independent preparation gate, result and listeners in the shared manager. A missing or invalid managed path never triggers global executable discovery.

Crystal sets `DISABLE_UPDATES=1` and `DISABLE_AUTOUPDATER=1` in the version probe and helper launch, and the private executor's shared Claude environment owner forces both for preflight, discovery, ordinary sessions and bounded tasks. Anthropic's [setup documentation](https://code.claude.com/docs/en/setup#disable-auto-updates) specifies both controls to disable native updates. Crystal never invokes Anthropic's installation script, `update`, a global package manager, or launcher management. The packaged-executor regression uses a non-secret fake process that rejects missing controls and runs outside PATH. Personal CLI installations/configuration stay unchanged; authentication and session-continuation qualification remain later-ticket work.

## Startup and HTTP resume qualification (2026-10-04)

The manual qualification used the previously qualified full artifacts above,
verified their full compiled SHA-256 digests, and seeded persistent cache
checkpoints with all but 4096 bytes. It probed each catalog URL for its strong
ETag and exact one-byte range, then ran the production installation owner
against that official endpoint.
Both providers returned matching 206 ranges/validators and the first published
progress retained the seeded byte count; each fetched only its 4096-byte tail.
The resulting complete artifact passed full digest, original Apple signature,
isolated `--version`, staging and atomic activation checks. Codex resumed
95,889,552 bytes; Claude resumed 229,612,368 bytes. No credentials, login or
inference were used. Evidence: `/private/tmp/crystal-ticket03-upstream-resume.log`.

Routine tests use small loopback artifacts and real temporary files to establish
shutdown during a stalled body, exact restart resume, full/changed responses,
validator/range rejection, identity mismatch and cache eviction, bounded retry,
checkpoint symlink safety, joint capacity admission and request promotion.
The startup owner starts asynchronous module work before rendering; a calls-only
`startup.rs` entrypoint leaves transport, admission, waiting and cleanup in the
provider tool owner. Insufficient combined startup space defers both tools until
a connector is selected. Capacity admission uses Apple's opportunistic/requested
capacity keys with physical-free-space fallback and per-write checks. It reserves
remaining download plus staged executable bytes; already stored partials and
retained versions are included in observed filesystem usage. Filesystem writes
consume their future reservation atomically with shared admission. A refused
range resets its file and reservation under that same accounting gate, so freed
prefix space cannot be admitted to another transfer in between.

Backup exclusion remains deferred after the previous automatic approval review
rejection; no alternative backup mutation is introduced by this slice.

The existing official helper-isolation qualifications also replace each of the
four owned installation directories (data/provider/version/architecture) with
a symlink to the identical signed official fixture. Both installation and helper
startup now share the same ownership guard and reject that path before probing
its executable. Higher system ancestors remain unrestricted, including macOS's
legitimate `/var` symlink. This closes an inherited helper-startup invariant found
by the parent review; it does not alter credentials or the private helper.

## Startup credential adoption (ticket 06)

Live-account login, inference, refresh, real credential-store access and installed-app checks remain deferred by the user-approved 2026-10-04 amendment. Later isolated fixtures use synthetic credentials and a disposable test Keychain only. The following describes implemented production paths and synthetic boundary evidence, not live qualification.

| Variant                                             | Production behavior                                                                                                                                                                                               | Current evidence / limitation                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex 0.160 regular file subscription               | Uses the original credential file through the isolated credential-only link; no rotating-token copy. Account + user claims and selected method bind execution and recovery.                                       | Pinned source's writer truncates through the link. Synthetic startup, token-refresh identity and changed-account recovery checks pass. Official 0.160.0/0.160.1 reader/writer probes used local mock routing/refresh; 0.160.1 Connect also verified ordinary CLI recognition. Live-account refresh remains deferred. |
| Codex regular file API                              | Sole API selection is automatic. Explicit `auth_mode` controls stale mixed fields; subscription is preferred when both candidates are usable in the provider's store.                                             | Fake app-server validates selected mode. Static API-key fingerprint is conservative identity; changing a key invalidates continuation.                                                                                                                                                                               |
| Codex keyring-only / unsupported auth mode          | Falls back to Connect using the default file store.                                                                                                                                                               | Keyring namespace is tied to canonical `CODEX_HOME`; safe isolated reuse is not established, and tokens are never cloned into another namespace.                                                                                                                                                                     |
| Claude 2.1.289 file / Keychain subscription         | Uses the existing secure-storage namespace with isolated config/history and provider-owned refresh. Stable account metadata is checked before each new invocation.                                                | Synthetic namespace/status/identity fixtures pass. The secure-storage override is undocumented; real Keychain permission/refresh behavior is unverified and remains a release qualification checkpoint.                                                                                                              |
| Claude default direct API store                     | Uses the default macOS API Keychain entry first, with the vendor config-file fallback. A valid subscription takes precedence; explicit API connection captures the shared key and validates it before invocation. | An isolated test Keychain and official 2.1.289/2.1.290 readers verified supplied-key interoperability, metadata preservation and subscription precedence. Auth helpers, cloud gateways and environment-only credentials are unsupported.                                                                             |
| Missing / unreadable / denied or locked diagnostics | Missing login and unavailable storage remain separate outcomes; unsupported variants use Connect in the default credential store.                                                                                 | Real file-kind failures and synthetic diagnostic handling; locked Keychain qualification remains deferred. Provider-suppressed access errors cannot be inferred from a signed-out JSON response alone.                                                                                                               |

Startup arms the app/profile owner once. Native current-catalog readiness events wake pending discovery without forcing downloads deferred by disk admission. Principal rebinding replaces only the task executor, identities and receipts. New Crystal logins update the default credential store used by ordinary CLI installations. Login and inference both retain private configuration/history; only credentials are shared. Custom credential locations are not selected by the desktop launcher. Shared credential changes never select another account during a task; lease guards refuse a changed identity at new-process, continuation recovery and inference boundaries. External stores may still change while a provider process is in flight, and provider authentication failures are reported without automatic inference retry.

## Crystal update preparation (ticket 07, 2026-10-04)

`catalog.json` is the single code-owned provider artifact source for Rust and the
native release build. The release lifecycle generates `provider-catalog.json`
inside the built app's Resources before signing, using the app's actual
Info.plist version and native Mach-O architecture. The updater reads only this
bounded regular entry from the archive bytes returned by its detached-signature
verifier; it also checks the signed archive's actual Info.plist version and
executable architecture. Unsigned update JSON never supplies provider descriptors.
Legacy updater signatures remain compatible; this slice does not enable
`require_signed_version` or alter release signing/promotion.

Optional preparation shares the existing installer, bounded retry, signature and
integrity checks, and capacity reservations keyed by artifact identity. It runs
alongside app installation, so download, disk or catalog failures do not prevent
installation or the existing restart notice. Current helper paths remain tied to
the compiled catalog for the running app; only the matching restarted app selects
future pins. A conflicting digest/descriptor for the same provider version and
architecture is refused without replacing current files. App shutdown stops
future preparation too.

Unchanged current pins forward readiness to the armed startup authentication
owner; future pins never refresh current helper bindings. Explicit preparation
leases protect work across overlapping catalogs. Completed superseded future
copies lose protection immediately after their final waiter finishes.

Cleanup uses managed receipts, preserves current/upcoming copies and one prior
catalog for rollback, and checks actual macOS process executable paths to retain
older in-use copies beyond rollback. Unavailable process inventory, unsafe paths,
unknown files, links or missing receipts cause conservative retention. Deletion
is confined to known managed tool/cache files; credentials, history and global
installations are outside this operation. Routine native fixtures cover two
catalogs, fixed current binding and restart selection, unchanged pins, optional
failure/shutdown, same-provider current/future disk priority, and an actual
compiler-generated older executable process through cleanup and exit, plus
successive/overlapping catalogs and deferred startup readiness.

The affected native frontend/Rust build checks are internal verification, not a
signed installed-app or release qualification. Controlled installed-app update,
live credentials/inference/refresh/Keychain, and release publication/promotion
remain deferred to the user's later checkpoint.

## Claude Code 2.1.299 baseline (2026-10-28)

This release was added to the bundled catalog and set as the required minimum. Anthropic's [versioned manifest](https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.299/manifest.json) passed detached GPG verification in an isolated temporary keyring with fingerprint `31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE`. Both official executables were downloaded and matched the manifest's full SHA-256 digests and sizes below. Strict Apple signature verification passed with Anthropic's team requirement `Q6L2SF6YDW`. Each returned `2.1.299 (Claude Code)` in an isolated temporary HOME and Claude configuration directory with updates disabled, without credentials or inference. x86_64 ran through Rosetta; its initial 60-second version probe timed out, and a repeat with a 90-second bound passed. The installation owner independently verifies bytes, signature and version before activation.

| macOS target | Download and executable bytes | SHA-256                                                            |
| ------------ | ----------------------------: | ------------------------------------------------------------------ |
| aarch64      |                   247,931,696 | `ba5ab7b8c195fa03ab8d5bf3915c76153b576a2c40e79a5c46e265e7ed9744b3` |
| x86_64       |                   257,765,072 | `099dcc53dabbbefabed8926dab25b0318775c175a7c87bb6ba6c54fde9f8ece2` |

This baseline includes Anthropic's [image resizing fix](https://code.claude.com/docs/en/errors#image-was-too-large) for images attached while an agent is working.

## Claude Code 2.1.321 bundled release (2026-11-12)

The bundled catalog uses 2.1.321 to support Claude Fable 5.2. The required minimum is 2.1.299. The [release manifest](https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.321/manifest.json) verified with Anthropic's release key (`31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE`). Both macOS executables matched the signed manifest's SHA-256 and byte count, passed strict Apple signature verification (`Q6L2SF6YDW`), and reported `2.1.321 (Claude Code)` with isolated Claude configuration. Intel ran through Rosetta.
