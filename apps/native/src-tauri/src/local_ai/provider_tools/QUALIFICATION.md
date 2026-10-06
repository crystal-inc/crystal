# Codex 0.160.0 qualification

Qualified on 2026-10-04 from the official [rust-v0.160.0 release](https://github.com/openai/codex/releases/tag/rust-v0.160.0). These compiled values provide the bundled baseline; the startup resolver may select a newer official release within the same major.

| macOS target | Archive bytes | Extracted executable bytes | Archive SHA-256 | Executable SHA-256 |
| --- | ---: | ---: | --- | --- |
| aarch64 | 95,893,648 | 241,555,024 | `07c3c7ca376a8f791115342f53138dda37e97cfa29b8125d0652d93784894b5d` | `112fae7a5a1223e673c8a1791d32338f37df8b527ff1159bb8adac6c4dbf1b4b` |
| x86_64 | 104,691,669 | 260,633,072 | `a50c10606e4e81b8dd2f7b6bab635595aabc773c84cf2071773fbaf067825fbf` | `5383ef71dd1bd8d2f3658c04a219e2cf165c7969aebd0cceced1bc9f0f68877f` |

Each tar.gz contains exactly one regular executable named `codex-<target>-apple-darwin`. Both archive digests matched the GitHub release asset digest. Both executables passed `codesign --verify --strict` with the requirement `anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"` (OpenAI's Developer ID). Signature validation preserves the downloaded executable; Crystal neither resigns it nor removes quarantine.

Both executables returned `codex-cli 0.160.0` from `--version`. The arm64 executable ran natively on Apple Silicon; the x86_64 executable ran through Rosetta, rather than on a physical Intel Mac. Both accepted the existing adapter's `--enable multi_agent_v2 app-server` launch and its `initialize` request with experimental API enabled, returning `codexHome`, `platformFamily`, `platformOs`, and `userAgent`. Processes exited successfully after stdin closed. Runs used separate empty temporary `HOME` and `CODEX_HOME`, with no inherited environment, authentication requests, or inference.

This slice qualifies installation, version, signature, and app-server handshake. Subscription/API login, credential reuse/refresh, authenticated inference, continuation and physical Intel hardware remain qualification work for later tickets. Codex's native executable has no npm package wrapper or npm self-update behavior in this installation.

Installation admission reserves measured archive + extracted sizes and 64 MiB of headroom, retaining any existing versions. Download writes and pre-extraction/activation checks revisit available capacity; actual filesystem ENOSPC remains an explicit failure. Downloads live in the app cache; extraction stages beside the app-data destination so activation uses a same-volume atomic rename. Readiness never means authenticated access.


# Claude Code 2.1.289 qualification

Qualified on 2026-10-04 from Anthropic's official native distribution. The [versioned manifest](https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/2.1.289/manifest.json) supplies raw `claude` binaries, not archives. Its detached GPG signature passed in a separate temporary keyring using fingerprint `31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE`. Crystal compiles those verified digests and byte sizes as its baseline. Every original executable must independently pass its selected digest, size, permission, Apple signature requirement and isolated version smoke check before atomic activation.

## Startup version selection

Once per Crystal process, the macOS owner checks GitHub's latest non-prerelease
Codex release and Anthropic's native `latest` channel. It accepts only newer
minor/patch versions in the bundled supported major, including Codex's 0.x
major. Metadata failures preserve the installed selection or bundled baseline.
Checks do not require accounts, inference, a service, or a compatibility gate.

Candidates use the existing download, resume, disk admission and staging owner.
Claude's versioned manifest supplies download size and SHA-256. Codex's release
asset supplies compressed size and SHA-256; its single executable is bounded to
four times the archive size, capped at 2 GiB. The original Apple Developer ID
signature and isolated `--version` check remain mandatory for both providers.
Runtime Claude manifests are obtained over HTTPS; the baseline's separate GPG
qualification above is not a runtime GPG gate.

An existing copy remains usable while its replacement downloads. Only verified
copies become the persisted selection for new sessions. Open conversations keep
their captured binary and environment, including Codex process recovery. There
is no app restart or polling timer. A signed future Crystal update may prefetch
its catalog without selecting those tools in the current application process.

| macOS target | Download and executable bytes | SHA-256 |
| --- | ---: | --- |
| aarch64 | 229,616,464 | `03d66745e3bb69ec727d66023696f3820bc0a00a8a5ba725eb6706d0c67cbe69` |
| x86_64 | 238,082,176 | `358aa0e31666c48b2340ad9fa4003436105086ca12e1ecd4c5266d18598c2f7f` |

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

| Variant | Production behavior | Current evidence / limitation |
| --- | --- | --- |
| Codex 0.160 regular file subscription | Uses the original credential file through the isolated credential-only link; no rotating-token copy. Account + user claims and selected method bind execution and recovery. | Pinned source's writer truncates through the link. Synthetic startup, token-refresh identity and changed-account recovery checks pass. Official 0.160.0/0.160.1 reader/writer probes used local mock routing/refresh; 0.160.1 Connect also verified ordinary CLI recognition. Live-account refresh remains deferred. |
| Codex regular file API | Sole API selection is automatic. Explicit `auth_mode` controls stale mixed fields; subscription is preferred when both candidates are usable in the provider's store. | Fake app-server validates selected mode. Static API-key fingerprint is conservative identity; changing a key invalidates continuation. |
| Codex keyring-only / unsupported auth mode | Falls back to Connect using the default file store. | Keyring namespace is tied to canonical `CODEX_HOME`; safe isolated reuse is not established, and tokens are never cloned into another namespace. |
| Claude 2.1.289 file / Keychain subscription | Uses the existing secure-storage namespace with isolated config/history and provider-owned refresh. Stable account metadata is checked before each new invocation. | Synthetic namespace/status/identity fixtures pass. The secure-storage override is undocumented; real Keychain permission/refresh behavior is unverified and remains a release qualification checkpoint. |
| Claude default direct API store | Uses the default macOS API Keychain entry first, with the vendor config-file fallback. A valid subscription takes precedence; explicit API connection captures the shared key and validates it before invocation. | An isolated test Keychain and official 2.1.289/2.1.290 readers verified supplied-key interoperability, metadata preservation and subscription precedence. Auth helpers, cloud gateways and environment-only credentials are unsupported. |
| Missing / unreadable / denied or locked diagnostics | Missing login and unavailable storage remain separate outcomes; unsupported variants use Connect in the default credential store. | Real file-kind failures and synthetic diagnostic handling; locked Keychain qualification remains deferred. Provider-suppressed access errors cannot be inferred from a signed-out JSON response alone. |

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
