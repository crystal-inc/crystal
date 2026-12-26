# Plugin runtime security model

This document is the security contract for executing third-party Crystal plugins.
The plugin package, its JavaScript, UI, messages, and network responses are all
untrusted. A validated package is well-formed, not trusted.

## Trust boundaries

- The QuickJS-NG guest receives no ambient host objects or operating-system APIs.
- Native guests execute in a separately sandboxed helper process. Failure to
  establish the required OS policy is a terminal `RuntimeUnavailable` result.
- The plugin panel runs the same QuickJS-NG WebAssembly guest in browsers
  and Tauri webviews. A dedicated Worker schedules the guest. QuickJS and the
  restricted WASM imports limit its authority.
- Plugin UI executes in a separate opaque-origin iframe and communicates through
  one session-bound `MessagePort`.
- Document, storage, UI, and network effects cross the versioned RPC dispatcher.
- A plugin owns one long-lived QuickJS realm. The virtual capability module turns
  every host request into a Promise; the native helper or WASM Worker resumes that
  same realm with a sequence-bound terminal response and drains a bounded number
  of pending jobs under a fresh per-turn deadline. There is no production
  one-shot evaluator or fire-and-forget RPC path beside the session protocol.
  The host supplies plugin identity; guest payloads never choose it.

There is no direct-JavaScript, weaker-sandbox, or direct-network execution path.

## Engine and toolchain pins

The only JavaScript engine is the source embedded by `rquickjs-sys 0.15.0`.
That crate is pinned by Cargo.lock checksum
`a0204d8d85764c3e52c58764a91cfcd962d4f3eeb7cba6f37f570e86d4c3a940` and
contains QuickJS-NG commit `d06a85c11f3cb8827be25414bcfe14eca40faf4e`, whose
declared version is `0.18.0`. `rquickjs 0.15.0` is pinned by checksum
`7a4dcc7db1e888829a16605ecec1c3a9a77aced8f768f2edd8206aabfeeef5eb`.
The runtime asserts the engine version in native and web conformance tests.

QuickJS bytecode is never accepted from a plugin. The engine's own security
policy states that its bytecode format is not safe for adversarial input;
Crystal compiles validated UTF-8 source inside the isolated guest instead.

The web build uses the same Rust crate and locked WASI SDK input as native. A
second QuickJS distribution (including `quickjs-emscripten`) is forbidden because
it would create an independently patched security boundary.

## Threat and verification table

| Threat                                                   | Required mitigation                                                                          | Owning module                                       | Enforceable evidence                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------- |
| ZIP bomb, traversal, duplicate names, malformed manifest | Bounded streaming parser, canonical names, exact manifest schema, content digest             | `package/archive.ts` and `install/installPlugin.ts` | Archive adversarial/property tests                               |
| Artifact swapping after install                          | Content-addressed bytes and digest verification at every read/launch                         | Web and native artifact stores                      | Restart, corruption, symlink, and swap tests                     |
| Guest escape or native memory corruption                 | QuickJS authority boundary plus a separately sandboxed helper; no untrusted bytecode         | `plugin-runtime-native` and native OS adapters      | Engine conformance, OS denial probes, dependency audit           |
| Infinite loop, regex/builtin stall, microtask storm      | Interrupt deadline, pending-job budget, explicit cancellation, helper kill escalation        | `limits.rs`, request ledger, Worker VM              | CPU/deadline/cancel/kill-race stress tests                       |
| Heap, stack, result, or message exhaustion               | Engine heap/stack limits and bounded source/result/RPC frames                                | `limits.rs` and RPC codecs                          | Allocation, recursion, cyclic/oversized-frame tests              |
| RPC confusion, replay, duplicate terminal result         | Versioned envelopes, session/request binding, total validation, one request ledger           | Runtime RPC and host dispatcher                     | Forgery, replay, unknown operation, exactly-one-terminal tests   |
| Handle forgery or use after close                        | Host-issued opaque handles bound to plugin/session and lifecycle                             | Runtime handle registry                             | Cross-plugin, stale-session, and use-after-close tests           |
| UI same-origin access, navigation, or covert network     | Opaque iframe, strict CSP, installed-byte assets, nonce plus dedicated MessagePort           | `PluginIframe` and UI bridge                        | Browser origin, CSP, navigation, egress, and handshake tests     |
| Private storage impersonation                            | Host-derived namespace, quota, lifecycle-bound storage service                               | `storage/PluginStorage.ts`                          | Cross-plugin and guest-supplied-ID denial tests                  |
| SSRF, DNS rebinding, redirect escape                     | Exact HTTPS origins, address classification, pinned resolver result, per-hop reauthorization | Network policy and native/server transports         | Shared origin/address/redirect corpus in TS and Rust             |
| Credential, cookie, proxy, or header leakage             | Request-scoped transport without ambient proxy/cookie jar; header allowlist                  | Native/server network transports                    | Proxy/cookie/credential/header stripping tests                   |
| Permission escalation or stale grant                     | Total permission registry and grants bound to installed artifact digest                      | Permission registry and broker token verifier       | Unknown grant, digest mismatch, expiry, revocation tests         |
| Helper substitution or IPC interception                  | Bundled binary digest/signature verification and random authenticated handshake              | Native sandbox launcher                             | Packaged-path, signature, wrong-secret, and premature-exit tests |

## Platform isolation contract

- macOS: a bundled XPC service has its own App Sandbox entitlement set and no
  filesystem or network entitlement. XPC is used for privilege separation; a
  generic inherited child process is not accepted as equivalent isolation.
- On Windows and Linux the plugin panel uses the webview Worker directly.
  The Blob contains only Crystal's worker code or a development import of that
  module. After the worker installs its listener, the host sends the pinned WASM
  and validated plugin source as data. Startup failure returns
  `RuntimeUnavailable`.
- Windows and Linux have no native QuickJS helper. Enabling one requires OS
  isolation and native CI denial probes. The candidate designs use AppContainer,
  a restricted token and a Job Object on Windows, and namespaces,
  `no_new_privs` and seccomp on Linux.

## Network broker contract

- Manifest grants are unique, canonical, exact HTTPS origins. Wildcards, IP
  literals, credentials, non-default canonicalization, paths, query strings and
  fragments are rejected at install time.
- Hosted egress uses a short-lived HMAC capability bound to user, session,
  plugin, artifact digest, exact origins, methods, allowed plugin-supplied
  headers, request/response ceilings, timeout, audience, expiry and a one-use
  nonce. The broker is not mounted as a public proxy until an authenticated token
  issuer owns those claims.
- DNS resolves once per hop; every answer must be public unicast. A request-local
  transport pins one validated address while retaining the original hostname for
  TLS/SNI. Redirects are disabled in the HTTP client and reauthorized explicitly.
- Native egress re-reads the active content-addressed package, extracts network
  declarations from its manifest, checks the active digest and grant subset, and
  uses a request-local pinned `reqwest` client with no proxy, cookie jar or
  automatic redirects. Local-network access is unavailable until it has a
  separate prominent permission.

## Research record (2026-07-15)

Primary references rechecked for this contract:

- Apple, [Configuring the macOS App Sandbox](https://developer.apple.com/documentation/xcode/configuring-the-macos-app-sandbox)
- Apple, [XPC](https://developer.apple.com/documentation/XPC)
- Apple, [Embedding a helper tool in a sandboxed app](https://developer.apple.com/documentation/Xcode/embedding-a-helper-tool-in-a-sandboxed-app)
- Microsoft, [AppContainer for legacy apps](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-for-legacy-applications-)
- Microsoft, [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)
- Microsoft, [UpdateProcThreadAttribute](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)
- Linux kernel, [No New Privileges Flag](https://www.kernel.org/doc/html/latest/userspace-api/no_new_privs.html)
- Linux kernel, [Seccomp BPF](https://docs.kernel.org/userspace-api/seccomp_filter.html)
- QuickJS-NG, [0.18.0 embedded commit](https://github.com/quickjs-ng/quickjs/commit/d06a85c11f3cb8827be25414bcfe14eca40faf4e)
- rquickjs, [0.15.0 documentation](https://docs.rs/rquickjs/0.15.0/rquickjs/)
- WHATWG, [HTML sandboxed origin browsing context flag](https://html.spec.whatwg.org/multipage/origin.html#sandboxed-origin-browsing-context-flag)
- WHATWG, [Channel messaging](https://html.spec.whatwg.org/multipage/web-messaging.html#channel-messaging)
- W3C, [Content Security Policy Level 3](https://www.w3.org/TR/CSP3/)

## Review cadence

Recheck engine releases, RustSec/GitHub advisories, OS isolation APIs, and browser
sandbox behavior before every runtime release and after any sandbox escape or
dependency security advisory. A missing review leaves the affected runtime typed
unavailable; it does not activate an older implementation.
