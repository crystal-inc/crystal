---
name: "native architecture"
description: "Architecture and API docs for native"
globs: "apps/native/**"
applyTo: "apps/native/**"
paths:
  - "apps/native/**"
---

# apps/native

The independent Tauri composition root for Crystal on macOS, Windows, Linux and iOS. It installs the native `ClientHost` before rendering the shared `@repo/product` `ProductApp`.

## Preview on macOS

[Build macOS installers](scripts/README.md#build-requests) can produce one
signed Preview from a trusted source commit. Install Crystal Preview.app
alongside Crystal. Preview uses its own app data and sign-in callback, with
no updater or channel selector. It connects to the hosted API, so use a
test account to keep cloud edits separate.

## Startup

The native entry registers the close listener before loading the product. A close that arrived earlier is replayed when the listener arms. The local MCP relay starts alongside Home, and callers share its connection result. A connection failure does not prevent Home from mounting. Stopping refuses new starts and waits for the ones already sent before native stops the service. Background tasks keep the worker readiness handshake while the bundled factory loads. Page capture loads the font normalizer on first use.

On macOS, attach the canvas view on the main thread and construct the render host in the blocking pool. Replay the latest size and scale on the main thread before releasing commands through `await_main_canvas`. A failed construction rejects the renderer's readiness promise without blocking Home. Exit retires the canvas first, so a host that finishes later is dropped on its own worker.

An answer from the shell needs free turns of the page's thread, which an opening file keeps busy. The page therefore numbers the requests of a canvas host and sends them without waiting for the answers before them (`src/host/render-core/nativeRequestOrder.ts`), and `src-tauri/src/request_order.rs` runs them in that order. What the page would not have sent, had it waited, does not run: a request whose failure ends the host refuses the ones behind it, and so do the end of the host, a newer host of the same output, and a number that has not arrived for five seconds. Such a command does all its work inside `RequestOrder::run`; one that may fail on its own takes a `turn` first. A frame, a size and a place are total state, so only one of each is on the way and the newest replaces the one waiting. A command without a number travels alone.

## Ownership

`src/host/createNativeHost.ts` owns Tauri navigation/history, native file saves, native renderer transport, and viewport policy. All `@tauri-apps/*` JavaScript dependencies and imports belong to this application, never to the shared product or web app.

The packaged app (document served from `tauri://localhost`, or `http(s)://tauri.localhost` on Windows) carries the session as a bearer token: the refresh token lives in the system credential store (`tauri-plugin-crystal-credentials`), and provider sign-in runs in the system browser (`tauri-plugin-opener`) and returns through a deep link (`tauri-plugin-deep-link`). Desktop development apps load their document from the same packaged origin with modules from Vite, so they use the same bearer carrier and native auth, HTTP and realtime transports as the installed app. The release scheme is `crystal-auth://`; every dev app uses a separate `crystal-auth-dev-s<slot>://` scheme for its slot and every E2E build `crystal-auth-dev-<digest>://`. The app names its scheme in the provider start URL (`scheme`), and the server returns the code there, so a sign-in always lands in the app holding its PKCE verifier. A bare Vite preview (`pnpm --filter native dev:macos`, `http://localhost:5172` on slot 0) uses browser cookies and talks to its own origin, which proxies `/auth`, `/rpc` and `/realtime` to the slot's API. The same scheme opens the mailed account links an account created in the app receives: `<scheme>://confirm#token=…` and `<scheme>://reset#token=…` open the app's own screens, where the password is chosen (and, on confirm, the session opened) in the app; `src/host/invitationDeepLink.ts` admits only these shapes and `invitations#token=…`. The server's link page hands the token over only for links it mailed to the app (`client=native`), and keeps setting the password in the browser one click away. The E2E config replaces the app's capability list, so a permission a new plugin needs is granted in both `capabilities/default.json` and `tauri.e2e.conf.json`.

`src-tauri/` is the native Rust application. It owns Tauri commands, native renderer integration, plugin services, and Apple-specific integration. It is built and run by the Tauri CLI; it is not a shared package.

On macOS the page resolves the saved theme before loading styles. It asks the shell to set the opaque window backing and show the window once. Later theme changes update only that backing. If the page never loads or the request fails, a native timer shows the main window after two seconds using the system appearance. A link opened before that focuses the window once, when it is first shown. The E2E runner retains its own ordering policy.

On macOS the shell installs window dragging at document start, independently of
React and the current screen. The top 42 CSS pixels are always a window drag
area, except for interactive controls. A taller `AppShell.TopBar` extends that
area to its full height. The handler preserves controls, page-tab dragging and
macOS double-click zoom, and works during sign-in, loading and failure states.
Keep this policy in `src-tauri/src/platform/macos/windowDrag.js`; screens do not
need to add a drag overlay for it to work.

On macOS the signed app bundles a private Local AI helper. Crystal manages verified Codex CLI and Claude Code binaries, with sign-in owned by each CLI on the user's Mac; the backend receives device-scoped assignments and neutral results, never provider CLI credentials or a CLI process. `native dev`, `e2e`, and `release` build the helper from the private server source and package it as a macOS-only resource. Every macOS build includes it, whether it talks to the local dev stack or the hosted API: hosted development bundles the same local AI helper and MCP runtime as ordinary native development; only the API origin changes. Neither web nor iOS packages this helper. `local_ai_prepare_agent` asks the helper for an install plan and makes an ACP registry agent runnable on demand: the user's own command when it qualifies, otherwise a per-version copy in Crystal's `acp-agents` store under the app data folder (registry digest, else GitHub's, else unverified; npm packages installed with Crystal's Node), then binds it in the helper. When the helper has no plan (registry unreachable or nothing installable) it binds the newest installed version. The store is shared by every Crystal app, like the Node runtime, so receipts are read tolerantly and a native executable a running process runs from is never deleted. An npm agent's tree is per Node major (`<version>/npm-node<major>`), so apps pinning different Node versions never replace each other's. A JS agent runs under Crystal's Node, which neither the sweep nor the busy guard sees: every bind and reuse stamps `.used`, but an agent process that keeps running more than 7 days after its last bind can be swept. At startup versions nothing uses are removed (the newest for this app's Node major and for each other major whose Crystal Node runtime is still installed, any used within 7 days, running or being installed stay). Nothing downloads before a user picks an agent.

The helper and the local MCP server run on Node, which the app does not ship. At launch it installs Crystal's Node runtime (`src-tauri/src/local_ai/node_runtime`) into a per-user store shared by every Crystal app (`~/Library/Application Support/com.crystal.design/runtimes/node/<version>/<arch>/`), beside, never inside, the provider-tool store; the first helper launch waits for it. The runtime is the official Node release re-signed with Crystal's Developer ID and only the JIT entitlements (`entitlements/node.plist`), plus npm, whose built-in configuration sends global installs to `~/.local`. Its catalog (`node_runtime/catalog.json`) pins the release asset, its sha256 and the digest of the unpacked tree; the app verifies the tree and the team signature of `bin/node` before the first launch and whenever a file changes, and replaces a tree that fails. Whenever it hands out its verified runtime, the app removes trees of other versions that nothing runs from and nobody is installing, by the rules shared with the provider CLIs (`downloads/retention.rs`): the production app (`com.crystal.design`) removes them at once, development apps only after 30 days without use, since dev slots on one Mac pin different versions. The production app also keeps a version a dev slot used within those 30 days. The Node version has one source, `node_runtime/version`. To update Node, change it on a branch, run the **Build Node runtime** workflow of `crystal-inc/crystal-releases` on that branch (it builds and signs both architectures, publishes them with their catalog as release `node-runtime-<version>` and never replaces a published one), then run `pnpm --filter native node-runtime sync` on the branch: it verifies the published runtime and writes `catalog.json`, whose entries are never edited by hand. Every release first runs `node-runtime verify` for its architecture and stops when the pinned runtime is unpublished, altered or cannot run. The runtime is Node 22.13 or later: the on-device agent's journal uses `node:sqlite`, which needs no flag from 22.13 on.

Startup preparation (`src-tauri/src/local_ai/setup.rs`) installs the Node runtime first, then the provider CLIs. Only the CLIs the user is already signed in to are prepared, as an important use of the disk, judged from where the CLI itself keeps its credential (a file's metadata, a Keychain item's attributes), never from its contents; any other CLI is installed when the user picks it. Preparation runs once per app run at launch (before anyone signs in, since nothing it installs depends on the account), then again only when it could now succeed: when the editor's window gains focus (`resumeSetup`, at most every 30 s), when the network comes back (at once), both only while something is missing, when a helper needs Node, or on **Try again**; nothing polls. A download resumes from the bytes already on disk. When the runtime or such a CLI does not fit, or its download failed on two attempts in a row, the app keeps a setup issue (with the bytes to free, for space); the editor shows it as a lasting toast with **Try again** (`LocalAiHost.onSetupIssues` / `retrySetup`, which answers the state after the attempt, so a retry that fails the same way shows the toast again) and drops it once the step succeeds. While that retry runs, the same toast shows its progress (`installingPercent`: the bytes of the steps with an issue already on disk); preparation nobody asked for shows none. The runtime asset is a `.tar.xz` (about 26 MB on arm64, 134 MB unpacked).

The helper starts lazily under the current app profile, stores its device key and receipts in that profile's application data, and stops with the app. `local_ai_agent_catalog` returns the helper's agent catalog (native CLIs and ACP registry agents) for `LocalAiHost.agentCatalog`; it is local only. Hosted device turns run the CLI agent locally and relay its Crystal MCP calls to a scoped server endpoint bound to that turn. Local and hosted device turns reach Crystal tools through one private stdio MCP shim per agent session. Its entry is the shim plus a session id and a Unix socket in an owner-only helper directory, with no secret, and it stays the same across restarts. The helper routes each call to the conversation's current turn (`turn-ended` between turns), and cancelling a turn aborts its calls and ends its tool binding. Any process of the same macOS user can reach an open session, the same as the external Crystal MCP relay. External MCP client registrations are separate. Those registrations follow the device setup: `local_mcp_setup_state` reads the device's choice (`mcp/client-setup.json` in the app's data, no relay needed), `local_mcp_inspect_clients` asks the relay which agent apps are on this Mac, and `local_mcp_apply_setup` records the choice after an automatic one adds Crystal to the chosen apps. Each start passes those apps to the relay, so nothing is added unasked, and the installation's own relay port (production `23589`, dev slot `n` `23590 + n`), so the address agents keep stays the same; an E2E build offers no setup and never touches client configurations (`apps/mcp/README.md`). Disconnects can leave an assignment uncertain, which requires explicit reconciliation rather than a second provider turn.

Subscription sign-in completes in the unmodified CLI; Crystal reads account
identity through CLI status, never subscription-token or vendor-store contents.
The Claude API-key option stores only the key the user pastes into Crystal in
owner-only profile data and passes it through the CLI environment. Keys stored
only in Claude Code must be pasted once; Crystal performs no secret migration.

### The on-device design agent

The helper also hosts the design agent for **local documents** (Free and Pro alike): Claude Code or Codex runs its own agent loop, with Crystal tools over the session's MCP entry and Crystal's existing review, journal and Undo. Local document content stays off the Crystal server. Native conversation IDs persist for restart/resume, and cancellation interrupts the CLI, aborts its in-flight tool calls and ends the turn's tool binding. Claude keeps one process per conversation, closed after 10 minutes idle and resumed with `--resume`. `src/host/localAgent.ts` is the product's `ClientHost.localAgent`, over five Tauri commands:

- `local_agent_rpc` / `local_agent_rpc_cancel`: one request to the agent's oRPC contract, answered as streamed frames (a head, body chunks, then an end or error); a cancel is sent only once its request has reached the helper.
- `local_agent_document`, the editor's document replicas: `document-open` (a snapshot, only when the helper holds none), `document-update`, `document-sync` and `document-close`. Answers are the helper's own, its error code included (`TOO_LARGE`, `NOT_OPEN`, `UNAVAILABLE`).
- `local_agent_document_subscribe`: the agent's writes into open documents, streamed until the helper ends the subscription.
- `local_agent_editor_response`: the editor's answer to an `editor-request` frame (macOS only). The same subscription also carries these frames: the helper asks the editor for a rendered `look` or for measured text geometry, `localAgent.ts` hands the request to the handler the product registered with `handleEditorRequests` and posts the result (or an error code) under the request's token, as raw JSON bytes with the token and answer kind in headers, so a whole-document answer is never parsed on the app's main thread. With no handler it answers `unavailable` at once; a result for another op than the request is refused as `failed`. The helper times a request out (20 s geometry, 60 s look) if no answer arrives.

Opening a local file in an editor starts its mirror even with the AI panel closed. A dashboard borrow alone starts none. The last editor can leave immediately if the mirror has served no request, panel or incoming write. Its listener retires at once. The existing document queue orders its close before a replacement subscribes. Once used, the mirror drains accepted work before storage closes. Agent writes arrive in the editor under the untracked agent origin, so they are journaled to the local library like any edit but never land on the user's Cmd+Z stack. A Yjs update too large for one frame travels in parts, both ways. When a write may have been missed (a gap in the subscription, an overflow while nobody listened), the editor and the helper catch up two ways with `document-sync`, state vectors in both directions, so the helper's replica is never replaced and no agent write is discarded.

The helper serves one principal: the product binds the account before the first agent request, and native records it, so a helper that crashed and was respawned is bound to it again before any other frame reaches the new process; the subscription is reopened and every document caught up. The agent's session journal is a SQLite database (`node:sqlite`, `PRAGMA user_version`-versioned) in the helper's application data, per principal (`<app data>/<sha256(principal)>/local-agent/<sha256(principal)>/journal.sqlite3`), so conversations survive a restart.

Workspace previews are the exception that proves where the rule stops. The ownership rule covers the renderer that draws ON SCREEN; the preview renderer deliberately allocates its own detached canvas, so it never touches that surface. This application therefore bakes previews through the same WebGL/WASM offscreen renderer as the browser: its build already prepares that artifact (`prepare:wasm`).

The cost is a second renderer resident alongside Metal while previews are being baked. The fix for that is to bake the OPEN document through the `RenderHost` this application already drives (`Msg::ExportRegion` exists for exactly that), not to leave the application without previews.

## A window nobody sees

`src-tauri/src/platform/macos/window_visibility.rs` tells every canvas when macOS shows nothing of the main window: it is hidden, minimised, on another desktop or covered whole, or the displays sleep. The canvases then draw no animation, and draw the current moment as soon as the window is seen again (`@repo/render-core`, `RenderHost::set_window_seen`). The E2E build does not watch its window, because its tests run behind others. Windows and Linux do not tell their canvases yet.

## Agents working out of sight

When nothing of the window is visible (covered, minimised, hidden), macOS and WebKit move the page and the app into the background CPU band, where an agent's edit or look takes about ten times longer. The product calls `ClientHost.holdBackgroundWork` while an agent uses Crystal and for a short while after; `src-tauri/src/platform/macos/background_work.rs` then lifts the three mechanisms behind that (listed there) and gives all of them back on release, on a reload and when the page's process dies. An idle hidden app keeps saving energy, and the display and the computer sleep as they would.

- A hold lives in an empty `WKWebView` in the page's own web content process and ends with it. Do not set the same preference on the app's page: WebKit would then keep App Nap off its network process for as long as that page lives. A different `background_throttling` policy does not help either: WebKit does not undo that one at runtime.
- **Private WebKit SPIs.** `_setRelatedWebView:` and `_setPageVisibilityBasedProcessSuppressionEnabled:` are needed, and `_webProcessIdentifier` checks the result. Without the first two the app logs one line and agents get the slow page, as they would with no hold. The App Store caveat under **Page capture** applies.

## Browser tabs

On macOS the editor can show live pages beside a design. `src-tauri/src/browser/view.rs` owns one `WKWebView` per tab, laid over the editor's own webview, with no app IPC, app schemes or injected scripts. `src/host/browserSession.ts` drives it through the `browser_*` commands, which only the app's main webview may call (`permissions/native-product.toml`), and mirrors its state from a channel. The product says where the page sits, which of the container's rounded corners it reaches (`BrowserViewFrame`) and which parts of the editor's UI lie over it (`BrowserViewOcclusion`), so menus and dialogs stay above the page. A session ends with its tab, and a reload of the editor closes every page.

## Page capture

On macOS, `src-tauri/src/browser/` also owns a hidden capture profile (`profile.rs`, no app IPC) and the capture sessions that load a page for the agent's `browser` tool and **Import from web**.

Page capture runs the same `capturePage` pipeline as the server's **Import from web** (`@repo/web-capture`), through `@repo/web-capture/hosts/webview` (`createWebViewCaptureHost`, given this app's Tauri `invoke`) over one hidden capture session:

- **What a session is.** An off-screen `WKWebView` in a borderless, fully transparent window ordered behind every other window at an origin no screen covers, never key or main and kept out of the Window menu, window cycling and Mission Control. It uses the capture profile and loads the URL fresh. The only thing injected ahead of time is a style hiding the page's scrollbars (`HIDE_SCROLLBARS`, at document start, in the session's own content controller only), so a Mac set to show scrollbars always still lays the page out at the full viewport width the server captures at; closures run in the `crystal-capture` world one call at a time.
- **Five commands**: `capture_session_open` (URL + viewport; answers once the page has loaded), `capture_session_evaluate` (a closure and its JSON argument), `capture_session_snapshot` (a document rect snapshotted from the viewport where the page is: larger regions are tiled by the host; see **Region snapshots** below), `capture_session_fetch` (an asset with the profile's cookies, `""` when refused or failed; one HTTP client per session, built at open) and `capture_session_close`. The host reads an asset in the page first (a same-origin or CORS asset comes from WebKit's cache with the page's credentials) and only falls back to `capture_session_fetch` when the page cannot read it.
- **Cookies.** A session's native asset fetches send the profile's cookies only where the page's own origin and `SameSite` policy allow, and refuse non-public addresses.
- **Limits.** At most 2 sessions are open (`MAX_SESSIONS`; one more `open` answers `capture-session-limit`). A session that receives no call for 60 s closes itself; time inside a call does not count. The page load has 45 s, and the shared capture pipeline has its own 45 s after navigation. Each `evaluate` uses the caller's `timeoutMs` (at most 120 s), and each snapshot and fetch has 15 s, so no WebKit or network callback can hold a slot forever. Results over the IPC cap answer `capture-too-large`.
- **A name that does not exist fails first.** Before **Import from web** makes a file, the product asks `resolvePageHost`, backed by `browser_resolve_host`: the system resolver's answer for the page's host name, off the main thread and bounded to 2 s (`host_lookup.rs`). Only a name the resolver says does not exist (`EAI_NONAME` / `EAI_NODATA`) stops the import, unless the system proxy settings route the URL through a proxy that resolves names itself; anything else, a slow answer included, lets it go ahead. Nothing is sent to the page's server.
- **Cancellation.** A session whose web content process ends after it opened (a crash, or the system reclaiming it) is closed natively, so subsequent calls answer `capture-session-closed`. WebKit fails a call in flight before reporting the termination. The caller's `signal` ends a capture during navigation or extraction. A cancelled navigation keeps its slot until the native load fails or returns a session to close.
- **Region snapshots.** `capture_session_snapshot` photographs a rect at the page's current scroll and never scrolls, restyles or moves the page; a rect not wholly in the viewport answers `""` (`WKSnapshotConfiguration.rect` alone answers blank pixels outside the visible area). Bringing a region under the viewport belongs to `createWebViewCaptureHost`, which owns the isolated region element: it composes an offset onto that element's own `translate` (`shiftVisualRegion`), restored with the rest of its styles on every path (success, a refused tile, a failed or closed session), so only the photographed subtree moves and the page is not scrolled. A translate makes the element the containing block of its out-of-flow descendants, so the shift is refused when the region or any `absolute` / `fixed` descendant would not move by exactly the offset (one laid out against an ancestor or the viewport); such a region is scrolled to instead and the scroll put back, which runs the page's scroll listeners for that region only. An earlier version translated `<html>` natively; any root `translate` makes it the containing block of every `fixed` element and every `absolute` one without a positioned ancestor (measured: a `bottom: 0` element of either kind moved from 590 to 2990 on an 800 × 600 viewport over a 3000 px page), so regions were photographed with a different layout. One limit: a shifted region changes what intersects the viewport, so a page's `IntersectionObserver` can see it come into view. The view also draws no background of its own (`_setDrawsBackground:`), so a snapshot keeps the page's alpha (transparent corners and shadows), as the server's `omitBackground` screenshot does.
- **Private WebKit SPIs.** An off-screen page counts as hidden to WebKit and stops rendering, so the session switches off window-occlusion detection with `_setWindowOcclusionDetectionEnabled:`; without it `open` refuses with `capture-session-unsupported`. It sets the page's `devicePixelRatio` with `_setOverrideDeviceScaleFactor:` where available (otherwise the screen's scale, with a warning), and switches off the view's own background with `_setDrawsBackground:` (otherwise snapshots keep an opaque backdrop, with a warning). All three are private selectors, probed with `respondsToSelector:` before use. **App Store caveat:** private API use is grounds for rejection in Mac App Store review; the direct-distribution build is unaffected, but a store build would need these replaced or the feature removed.
- **Fonts.** The page's fonts are normalized off the main thread by a pool of Web Workers running the wasm, as many as one capture normalizes at once (`MAX_CONCURRENT_FONT_JOBS`), less one core for the editor; a request goes to an idle worker, a new one while there is room, else the least busy (fewest fonts queued and running), and each worker keeps its own queue, deadline, idle timeout and wasm. A worker is posted one font at a time, so a font's deadline starts when it is posted rather than when it was asked for; a font whose `signal` ends while queued is never posted, and one that ends while running answers null at once, its reply ignored. Any other font answered null tells its `onLost` why (the font itself, the wasm, a worker that failed or missed the deadline), and the fonts queued behind it go on (`fontNormalizer.worker.ts`, `fontNormalizerClient.ts`, wired in `fontNormalizerHost.ts`). The worker is always a Blob, so it never crosses origins: a build inlines it (`?worker&inline`, wawoff2 bundled in, no chunk to load), and the dev server (which does not inline) starts a Blob module worker that imports the served module. The main thread fetches `harfbuzz-subset.wasm` and hands each worker the bytes; the worker fetches nothing. `__tests__/host/fontNormalizerWorker.webkit.test.ts` runs the real build and the real dev server in WebKit with the page on another origin than the modules, as `native:dev` does, and checks the output against Node byte for byte.
  - **Still to verify by hand under `tauri://`** (no automated test reaches it): in a packaged build (`pnpm native:build:macos`) and in `pnpm native:dev`, import a page whose text uses a WOFF2 webfont with a variable axis, and check that the imported text keeps that family (the capture warns `EXTRACTOR_PARTIAL` when it does not). That exercises a Blob module worker created by a `tauri://localhost` document, the wasm fetched from the `tauri://` scheme (release) or from Vite under CORS (dev), and its `WebAssembly.instantiate` from bytes inside the worker.

## Resolver and native targets

The Tauri resolver uses `.tauri` before the shared implementation for both macOS and iOS:

```text
feature.tauri.tsx → feature.tsx
```

The JavaScript frontend has one Vite config and one application TypeScript config. macOS and iOS use the same Tauri frontend; the Tauri CLI and Rust target select the operating system. JavaScript does not carry an OS identity, platform environment variable, or runtime detector.

For the same product capability, keep the product shared and inject the platform adapter through `ClientHost`. If host behavior or presentation differs, use `.web` and `.tauri`. OS-specific native integration belongs under `src-tauri/`.

## Commands

From the repository root:

```bash
pnpm native:dev
pnpm native:dev:local
pnpm native:dev:hosted
pnpm native:ios
pnpm native:build:macos
pnpm native:build:hosted
pnpm native:build:ios
```

`pnpm native:build:hosted` builds the macOS release against the hosted API
(`https://api.crystal.design`). Its build-time values live in
`apps/native/hosted.env`; they are not secrets, because every one of them ends
up in the shipped bundle. `pnpm native:build:macos` without `VITE_API_URL`
still builds a release that talks to the local dev stack.

The three development modes differ only in the backend the app talks to:

- `pnpm native:dev` needs no server. The app opens already signed in to one
  fixed Free account, so everything except signing in can be worked on: the
  editor, local files, plugins and the on-device agent. What only Crystal's
  servers provide (Pro, Teams, sharing, Crystal AI) is unavailable. Everything
  this mode fakes lives in `src/dev/devAccount.ts` (the account, its session and
  its edition); the native library accepts that account without asking a
  server only in a debug build with the `dev-account` Cargo feature
  (`src-tauri/src/local_library/dev_account.rs`), which only this mode enables,
  and `test:production-bundles` keeps the file out of release bundles. Nothing
  in this mode uses the Keychain, so the app is signed ad hoc and needs no Apple
  signing identity or provisioning profile; without the private `crystal-server`
  checkout it is built without Local AI, and the app then offers no on-device
  agent or MCP and downloads neither Node nor the provider CLIs
  (`local_ai_bundled`).
- `pnpm native:dev:local` runs against the local dev stack, described below.
- `pnpm native:dev:hosted` runs against the hosted API.

`pnpm native:dev:hosted` runs the native development app with hot reload against
the same hosted API, using `apps/native/hosted.env`. It starts Vite and the native
app without starting the local API or Docker services. Local AI and MCP remain
on the user's Mac: the same bundled helper, installed Node runtime and loopback MCP
server are built and started as in ordinary native development, so the private
`crystal-server` submodule must be checked out to build the helper. Like every
dev app it registers its slot's own `crystal-auth-dev-s<slot>://` scheme and names
it when it starts provider sign-in; the server returns the code to that scheme, so
the callback never reaches a release Crystal app installed on the same Mac.
Mailed account links still use the release scheme.

`pnpm native:dev:local` runs one local **dev stack**: the API, the native Vite server
and a development app. Stacks are numbered by slot, and slot `n` uses API port
`3011 + 100n` and native Vite port `5172 + 100n` (slot 0 is 3011/5172). The
launcher picks the first slot whose ports are free and prints it, for example
`[native:dev] slot 1 · API :3111 · frontend :5272 · app "Crystal 3111"`;
`pnpm native:dev:local --slot 1` forces a slot and fails if its ports are busy. So a
second worktree runs beside the first without configuration. (Two stacks of one
worktree share its Cargo build directory: start the second once the first app
has opened.) `scripts/dev-stack.ts` owns these values and hands the chosen stack
to every child process.

The development app's identity follows the slot. The checked-in
`com.crystal.design` identity remains the release identity; slot `n` receives
`com.crystal.design.dev.s<n>` so its IndexedDB, localStorage, Keychain entry
and Tauri application data cannot overlap another stack or the normal Crystal
profile. On macOS, `native:dev` builds a debug `.app`, installs it as
`/Applications/Crystal <API port>.app` (`Crystal 3011.app` on slot 0; the release app stays `Crystal.app`),
and opens it; the Dock, app switcher and menu bar show that name, and the window
title adds the branch (or worktree folder) it was built from. This lets macOS
deliver the browser's OAuth callback to the running development app. Its HTML
stays at `tauri://localhost`, preserving bearer authentication, Keychain access
and native permissions, while JavaScript and styles load from Vite at the
selected slot's native frontend port. React and CSS changes hot reload without
rebuilding or restarting the app. The launcher embeds only the development
HTML entry using [Vite's external HTML integration](https://vite.dev/guide/backend-integration)
and waits for that slot's Vite server before opening the app. Restart
`native:dev` after changes to Rust, native configuration or the HTML entry. Vite
runs in development mode, so editor devtools (`Cmd+Shift+P`) and native profiling
remain available. Release and E2E builds retain their production frontend. The launcher
signs and verifies a staged app before replacing the installed one; it first
asks the running app of this slot to quit. If Crystal cannot quit, close it and
rerun the command. Ctrl+C in the terminal stops the API, frontend and this
slot's Crystal app, including an app opened through macOS LaunchServices. Other
dev slots and shared Docker services remain running. Always start it from the
repository root, which starts the API first. Stacks share one set of local services (database, object storage,
identity provider, mail), so do not run two branches with diverging migrations
side by side.

On Windows and Linux, `native:dev` and `native:dev:hosted` skip Apple signing
and installation: they stage the development HTML under the ignored
`apps/native/src-tauri/target/crystal-dev-app-bundles/s<n>/frontend`, run
`cargo tauri build --debug --no-bundle`, and start the built
`Crystal <API port>.exe` (`Crystal <API port>` on Linux) from the artifact
directory Cargo reports for that build. Tauri sets the executable name through
`mainBinaryName`, and Cargo applies the configured target and target directory.
The document keeps its packaged
origin (`http://tauri.localhost` on Windows, `tauri://localhost` on Linux) while
Vite serves the modules, so hosted sessions use the bearer carrier, the native
auth/HTTP/realtime commands and the hosted API's accepted `Origin`. The Tauri
overlay names `frontendDist` relative to `src-tauri`: Tauri parses an absolute
Windows path as a URL. Debug builds on Windows and Linux register the slot's
`crystal-auth-dev-s<n>://` scheme with the OS at startup, so provider sign-in
and mailed links reach the running development app. Without `VITE_API_URL`,
both Vite and the compiled library backend use the slot's Vite origin
(`http://localhost:5172 + 100n`), since no local API server is running.

Native E2E builds keep a per-worktree profile (`com.crystal.design.dev.w<digest>`)
independent of any slot, while their WebView remains incognito. The single
`native` lifecycle script selects `dev`, `e2e`, or `release`; use the package
commands instead of invoking Cargo/Tauri directly. A `release` build bakes the
`VITE_API_URL` it is given; without one it points at the local dev stack.

Native session credentials use the Data Protection Keychain. Each developer
needs an **Apple Development** signing identity and a Mac App Development
provisioning profile authorizing their Mac and Crystal's dev bundle IDs.
A profile for `com.crystal.design.dev.*` can cover dev slots and E2E worktrees.
Keep certificates, private keys and profiles outside the repository.

The launcher finds profiles in Xcode's standard user profile directories.
If multiple profiles match, set `APPLE_PROVISIONING_PROFILE` to the desired
profile's path. `APPLE_SIGNING_IDENTITY` can select a certificate when needed;
otherwise the profile must match exactly one valid installed identity.
Production packaging needs a **Developer ID Application** identity and a
matching Developer ID provisioning profile for `com.crystal.design`.
Ad-hoc signing cannot authorize persistent native credentials.

Profiles are checked before building or replacing a working dev installation.
Only the main app receives its private credential entitlement; the Node runtime
and the plugin host do not share it. Sessions remain local to this Mac and
available when it is unlocked, without a user-presence requirement. Old
file-based Keychain entries are neither read nor deleted; sign in again after
switching storage. No plaintext fallback is used.

### Building on Windows

There are no public Windows installers yet, but the app builds from source. You need:

- PowerShell 7 and Git for Windows
- x64 Node.js and pnpm, in the versions from `.node-version` and `package.json`
- Rust from `apps/native/rust-toolchain.toml` with the Tauri CLI, the MSVC build tools and the Windows SDK
- WSL with Node.js, rustup and Emscripten (CI uses `EMSDK_VERSION` from `.github/workflows/test.yml`)

Once, inside WSL, from `packages/render-core`:

```bash
rustup target add wasm32-unknown-emscripten
rustup component add rust-src
```

Then in PowerShell, from the repository root:

```powershell
pwsh ./scripts/windows-native.ps1 -Mode Check      # checks most of the tools
pwsh ./scripts/windows-native.ps1 -Mode Bootstrap  # installs dependencies, builds the renderer
pwsh ./scripts/windows-native.ps1 -Mode Dev        # runs the app
pwsh ./scripts/windows-native.ps1 -Mode Package    # builds the installer
```

### Previewing a native dev app

Every `pnpm native:dev` prints the slot it runs on, for example
`[native:dev] slot 1 · API :3111 · frontend :5272 · app "Crystal 3111"`. That
slot's app is `/Applications/Crystal <API port>.app` with bundle ID
`com.crystal.design.dev.s<slot>`; its executable and process carry the same
`Crystal <API port>` name, and the window title adds the branch it was built
from. On Windows and Linux the running app is
`target/debug/Crystal <API port>.exe` by default
(`Crystal <API port>` on Linux) with the same slot label in its window title.
In desktop automation select that bundle ID or app path, never the bare name
`Crystal`, which is also the E2E and release executable.

A slot is not tied to a worktree: whichever worktree last ran `native:dev` on
it owns the installed app. To confirm which source a running app came from,
check its window title, or, on a local stack, find the launcher serving its API port:

```bash
lsof -nP -iTCP:3111 -sTCP:LISTEN   # the slot's API port
lsof -a -p PID -d cwd              # PID of the launcher's server process
```

Reuse a running app you have matched; if it is absent, start `pnpm native:dev`
rather than asking automation to open the app, which would run it without its
stack. To close a stale app, quit only that bundle ID and leave other slots
running. The E2E build is separate: it keeps the worktree identifier
`com.crystal.design.dev.w<digest>` under `$TMPDIR/crystal-e2e-app-bundles/`.

When attaching the desktop app to an already-running Vite server, run
`pnpm --filter native prepare:wasm` first. Starting only the native process
does not run Vite's `predev:macos` hook, so its WASM asset can otherwise remain
stale.

Endpoint commands:

```bash
pnpm --filter native dev:macos
pnpm --filter native dev:ios
pnpm --filter native dev:native
pnpm --filter native build:e2e:native
pnpm --filter native build:native
pnpm --filter native dev:ios:tauri
pnpm --filter native build:macos
pnpm --filter native build:ios
pnpm --filter native test:macos
pnpm --filter native test:ios
pnpm --filter native check-types:macos
pnpm --filter native check-types:ios
```

`src-tauri/tauri.conf.json`'s `devUrl` (slot 0's `http://localhost:5172`) is
read only by `pnpm --filter native dev:ios:tauri`, which therefore runs on slot 0.

The E2E variant is a release-profile Tauri build with explicit test-only
features and permissions. The release variant uses the canonical product
identity and contains none of that instrumentation. The lifecycle copies the
finished bundles outside the worktree before signing them, under
`$TMPDIR/crystal-release-app-bundles/<digest>/Crystal.app` for release and
`$TMPDIR/crystal-e2e-app-bundles/<digest>/Crystal.app` for E2E. This keeps macOS
file-provider metadata from invalidating a signature after the build finishes.

The native product webview has an explicit `native-product` capability for the
existing platform, renderer, browser, plugin and AI commands. Local-library
commands retain their separate account-bound capability. Both target the trusted
`main` webview and grant no remote origin. The E2E manifest references the same
product permission source; its additional test grants cannot establish that the
ordinary app can boot. `src-tauri/tests/native_permissions.rs` exercises the compiled Tauri
runtime authority without opening a window or touching Keychain.

### Third-party notices

Every macOS bundle (`dev`, `e2e`, `release`) carries
`Contents/Resources/THIRD_PARTY_LICENSES`: the third-party software the app
distributes, with each license text. Nothing in the app shows it.
`pnpm --filter native prepare:third-party-licenses`
(`scripts/build/thirdPartyLicenses.ts`) generates it before the Tauri build into
the ignored `src-tauri/resources/THIRD_PARTY_LICENSES`, through
`@repo/third-party-licenses`, from:

- the Rust crates the app ships for both macOS targets (render-core and the
  plugin host are path dependencies, so their crates are included);
- the production npm packages of the native frontend and the bundled MCP server;
- the software every Crystal app bundles, kept by `@repo/third-party-licenses`;
- the Node runtime the app installs: `third-party-notices/node.txt`. Replace its
  version and text with the new release's `LICENSE` when the Node version
  changes.

## Local files and product editions

Free and Pro are account capabilities in the same installed application. Pro retains hosted defaults from `hosted.env`. The Free edition uses the native library regardless of those hosted feature flags; only auth and signed updates use the server. Provider preparation and CLI authentication discovery serve local documents after either Free or Pro admission. The hosted device connection and external MCP registrations follow their own Pro lifetime. Account retirement cancels work and releases its bindings.

Local libraries live under the operating system's application-data directory, outside webview caches. Each opaque library directory holds its identity marker, locked SQLite WAL journal and verified recovery copies. Account/library ids and admission are checked by the native command boundary; renderer paths cannot choose arbitrary files. The in-app location action reveals the actual library in Finder. Uninstalling caches, signing out or changing edition does not delete these files. No software can protect against deleting the entire application-data directory or losing the disk; separately exported copies remain useful for that case.

The native writer owns all synchronous disk work off the UI thread. Atomic journal commits use full durability; ordered receipts, integrity checks and verified checkpoints govern replay. Backups retain verified generations rather than replacing the last good copy with unverified data. A check reads stored documents in pieces (`stored_bytes.rs`), never a whole one into memory, and a start checks copies from the newest on, only until one is good. Actual disk errors retain their owners and provide Retry or an emergency export.

### Closing a local library

Window close, quit and update restart share one ticket for the current page. On macOS, AppKit asks the delegate before termination. The final termination notice is too late to save. Request an update restart only after closing, because Tauri cannot veto a restart once requested.

The page unmounts the editor to save its last view, then drains the document writers and releases the library handles. A second edit may still be in the page while an earlier SQLite receipt is in flight. Native waits for the remaining writer queues. A failed opening has no editor changes to save. A reader drawing a card may release its handle later. A failed drain cancels the request, keeps recovery available and asks whether to quit without saving. Only that answer closes the app without its last changes. The question never appears for a storage error alone. A repeated request joins the same ticket. For macOS application quit, acknowledge before unmount and report each completed write or transfer part. A large paste, page return or document apply can block the page for one to two seconds before it can even receive quit. With no acknowledgement for five seconds or no progress for fifteen seconds after acknowledgement, native retires the ticket and lets macOS quit. A stalled page can lose edits still in memory. An explicit storage error cancels the ticket, including its deadline.

A departing page disarms only after draining its writers. This completes a pending close only if it still owns the ticket. An old page cannot confirm a replacement’s writes. If WebKit dies without disarming, the replacement page can adopt the pending ticket under the original deadline.

Release requests must never start a helper. A live helper still answers document close after delivering accepted writes. If device shutdown already removed the process, unbinding only clears the account kept for replay. A late document close reports unavailable. The editor drains deliveries it already received, and the next open recovers any remaining committed updates from the journal.

Disk and protected-identity tests use temporary directories and an injected
in-memory protected store. They cover process crashes, lost receipts, recovery
and disk failures without opening the application or accessing the real
Keychain. Free/Pro browser acceptance runs headlessly against an isolated
server. The isolated MCP check uses an ephemeral port and disables external
client configuration. These checks do not establish native pixel or OS file
panel acceptance.
