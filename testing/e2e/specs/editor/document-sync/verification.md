# Resumable sync diagnostics — 2026-09-24

Release gate remains OPEN. These browser diagnostics and the packaged build do not
replace packaged authenticated transfer/lifecycle proof.

Real Dex sign-in, production server, isolated PostgreSQL, MinIO, immutable IndexedDB
outbox, production XHR tus, verified seed receipt and binary read ran in Chromium
148.0.7778.96. Generated fixtures use valid Yjs workspace resource bodies.

| MiB | Encoded bytes | Upload ms | Upload requests | Aggregate Chromium peak RSS MiB | Longest overlapping main-thread task ms | Binary hash/length |
| --- | ------------: | --------: | --------------: | ------------------------------: | --------------------------------------: | ------------------ |
| 1   |     1,045,007 |     150.2 |               5 |                          797.81 |                                     <10 | match              |
| 3   |     3,142,167 |     258.0 |               5 |                          829.50 |                                     <10 | match              |
| 10  |    10,482,199 |     704.0 |               7 |                          839.84 |                                     <10 | match              |
| 127 |   133,165,591 |   6,676.5 |              21 |                        1,697.83 |                                  44.221 | match              |

Time is durable enqueue through commit receipt. Request counts include ticket,
capabilities, HEAD, tus POST/PATCH and commit, but exclude preflights and the
subsequent binary GET. RSS samples sum Chromium processes every 100 ms across
fixture preparation, upload, download and tracing; they are sampled peaks with
profiling overhead. Trace summaries retain events >10 ms, hence bounded small-case
values. All tasks overlapping the upload markers count, including a task starting
before the first marker. No screenshots or video were captured.

Run against a local `pnpm web:dev` stack; `--slot N` targets a stack started with
the same slot (default: slot 0, or the stack the launcher handed down). The
current script signs in with the seeded local password account; the measurement
above used Dex at the time it was recorded:

```
pnpm exec tsx testing/e2e/scripts/resumableSyncBrowser.js [--slot N]
```

Baseline tracing attributed a 386 ms task to IndexedDB reserializing 127 MiB for a
metadata state change. Blob storage removed that copy. Corrected overlap accounting
also exposed a 131 ms initial freeze task and a 125 ms WebCrypto call. Hashing the
same immutable Blob in a module worker reduced the final maximum to 44.221 ms.
The JS tus transport and coordinator interfaces are unchanged. Old typed-array
records remain readable, but their performance has not been benchmarked.

The final `pnpm --filter native build:macos` exited 0, including signature checks;
Vite emitted `hashFrozenBlob.worker-Dly75hmj.js`. Build environment:

```
EMSDK=/private/tmp/crystal-task8-emsdk
VITE_API_URL=<the dev stack's API origin>
VITE_LOCAL_DOCUMENT_CONNECTION=true
```

The temporary SDK layout points to the existing Homebrew Emscripten installation.
Bundle ID/version: `com.crystal.design` / `0.1.0`. No runtime worker/native upload
success is inferred from bundling.

Packaged auth is blocked by the existing authentication architecture:

- `auth-browser.http.ts:exactOrigins` rejects `tauri://localhost` because URL.origin
  is `null`; accepting a wildcard or null is not a solution.
- SignInSurface navigates by ordinary href; the OIDC callback only returns a relative
  path, with Secure/HttpOnly/SameSite=Lax cookies. No native callback/session-return
  flow exists in the current native composition.

Tauri documents the macOS production origin in its
[WebView reference](https://v2.tauri.app/reference/javascript/api/namespacewebview/).
Native auth requires an explicit session/return design and security tests. No CORS
or authentication policy was weakened and no native adapter was added speculatively.

Focused documentSync suite: 46/46; proof validator: 3/3; product/server/E2E typechecks
and changed product-file lint passed. The broader focused product run retains one
known unrelated 76px/75px LIVE label layout failure (96 pass/1 fail). Server tests
had an unresolved intermittent tus EPIPE/ECONNRESET (isolated rerun 2/2 pass);
binary-read integration passed 8/8. These are not a fully green release gate.

Outstanding real-host evidence: direct-connect 1/3 MiB comparison, mid-PATCH
interruption, quit/relaunch, physical sleep/wake, 401/sign-in recovery, second-client
publication, fresh-profile editor reopen, and the full authenticated packaged matrix.
The parent server pointer is intentionally not finalized.
