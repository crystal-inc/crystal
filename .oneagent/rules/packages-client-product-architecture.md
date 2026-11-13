---
name: "@repo/product architecture"
description: "Architecture and API docs for @repo/product"
globs: "packages/client/product/**"
applyTo: "packages/client/product/**"
---

# @repo/product

The editor product itself — every screen, feature, store and interaction a user
meets. `apps/web` and `apps/native` are composition roots of a handful of files
each; they install a `ClientHost` and render this package's `ProductApp`. When a
change sounds like "the editor does X", it belongs here.

This is where Zustand lives. `@repo/renderer` and `@repo/engine` below it are
state-management-free by contract, and this package supplies the adapter that
bridges its stores to the renderer's `CanvasStateProvider` interface.

**Dependencies:** `@repo/engine`, `@repo/workspace`, `@repo/renderer`,
`@repo/ui-kit`, `@repo/paint`, `@repo/shared`, `@repo/api-contracts`, React 19,
Zustand, TanStack Router.

## Where it sits

```
apps/web · apps/native  — composition roots: install a ClientHost, render ProductApp
    └── @repo/product         — THIS PACKAGE: UI, stores, features, interactions
            └── @repo/renderer      — render-core host, interactions, chrome projection
                    └── @repo/engine      — pure TypeScript domain model (zero deps)
```

## Realtime collaboration ownership

The browser/native service composition opens the workspace catalog through the
authenticated server bootstrap. The server selects capability 1 (an account-scoped
legacy catalog) or capability 2 (the authoritative catalog); a client environment
flag must never select an independent device catalog. File creation/import and
editor access must use the same account and server authority. Bootstrap failure
remains a connection failure rather than creating files the editor cannot access.

`workspace/collaboration` owns typed ephemeral room state for the exact acquired
`WorkspaceDoc`; its view adapters isolate page, pointer, selection and live-edit
sessions. The authenticated document socket negotiates v3 collaboration while
v2 retains its document-only protocol. Cursor frames are coalesced; immutable
document updates continue through the existing durable queue.

Explicit authored preview producers publish sparse scene patches. Private
LocalScene owners and canvas preferences remain local. A gesture can span
multiple queued updates; its terminal receipt identifies the final accepted
update. Pending gestures retain their original page when a new gesture starts,
and receiving views hold their final preview until their applied canonical head
covers the verified receipt. Text presence carries Yjs-relative endpoints.

A document-wide authored token preview publishes one bounded, page-addressed
scene envelope under one gesture/receipt identity. It evaluates canonical token
state plus its own draft and resolves indexed consumers across pages through
Workspace's `planValueSourcePreviews`; private draft owners never enter this
projection. A page-specific renderer decodes only its addressed scene. Invalid
new poses do not erase admitted queued previews. Document/view disposal,
disconnection, page changes and loss of edit authority cancel active drafts;
already queued terminal envelopes keep their exact receipt correlation.

A document is opened in the format the SERVER holds it in
(`core/workspace/documentFormat.ts` remembers the last answer; the configured
`VITE_DOCUMENT_STORE` is only the first guess). A v3 socket closed
`4426 'document format compact'` reopens the document on the compact store; a
v4 socket closed `4427` reopens it as Yjs. A compact document syncs through
`compactDocumentSession`: the v4 client is the document's `CompactTransport`,
a device resumes by the cursor stored beside its copy, and a device without
one opens the document from the server snapshot (state, resource roots, and
same-generation pending batches) instead of seeding. A snapshot that
supersedes an open copy reopens it (`CompactDocumentHandoff`). Batches carry
their authored gesture and finish it with their op id as the receipt; they
wait for pending images, retry `rate-limited` refusals in order, and the
socket is bounded by connect and first-frame timeouts. Resource writes
(fonts, plugin data, ledgers) stay on the device: v4 carries no resource
channel yet.

Catalog `changed` events describe metadata and thumbnails; they advance the
subscription cursor without pausing edit authority. Access changes, removal,
resync and feed reconnection still refresh authority across workspace ancestors.
The realtime socket continues its own fresh permission checks.

Document sync retains the first preparation error until its exact source is
ready. A retained foreign-source seed releases only its prerequisite; the new
source must probe independently. The outbox snapshots the exact input view and
reserves queue order before hashing. Version 3 writes immutable byte arrays once
in a payload store; status and upload-ticket changes update separate metadata.
The upgrade preserves legacy inline records, and a successful legacy read
promotes its exact bytes atomically while preserving concurrent metadata changes.
An unreadable legacy Blob remains retained for retry. Reservation lanes are
transient, shared by the actual database factory/name, and exclude hashing and
network work. Quota and unrelated database errors remain failures. A workspace
retry reports that workspace's blocked lanes; account-wide drains still report
their first blocked lane, and account/auth/network failures still reject.

## Public surface

Consumers import through explicit subpaths — there is no root barrel.

| Import                                | What                                                                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@repo/product/ProductApp`            | the whole application, rendered by a host                                                                                                                                                                               |
| `@repo/product/composition`           | service composition for the running app                                                                                                                                                                                 |
| `@repo/product/createProductServices` | the account-scoped Pro/Free service factory                                                                                                                                                                             |
| `@repo/product/platform`              | `ClientHost` contract + registry                                                                                                                                                                                        |
| `@repo/product/editor-engine`         | the canvas-engine composition: plugin registration, the `CanvasStateProvider`, the view-scoped `PresenceProvider`, and the two module-level publications a non-React caller makes (`setCurrentDoc`, `attachSceneGraph`) |
| `@repo/product/bench`                 | `buildBenchScene` / `buildMixed` / `BENCH_SCENES` — the deterministic stress-scene generators used by the in-app bench screens                                                                                          |
| `@repo/product/testing`               | `__resetForMeasurement` — puts the editor's module-level singletons back                                                                                                                                                |
| `@repo/product/styles.css`            | the product stylesheet                                                                                                                                                                                                  |

`editor-engine` is published for the headless `@repo/perf` harness, which boots
the real editor to count work. A harness supplying its own state provider or
its own plugin subset would drift from production without anyone noticing, so
the composition is exported rather than re-implemented.

`bench` is published for the same harness's committed-scene generator
(`testing/perf/cli/generateScenes.ts`): it builds the exact scenes these
scene-building functions already produce and captures them as fixtures, so a
second hand-written scene builder can never quietly diverge from the one the
in-app bench screens use.

## `ClientHost` — the one platform seam

Anything that genuinely differs between a browser and a Tauri shell enters
through one injected object, never through runtime platform detection:

```ts
interface ClientHost {
  navigation: NavigationHost;
  files: FileHost;
  renderer: RendererHost;
  detachedRenderer: SceneRasterizerHostFactoryV1;
  configureViewport(document: Document): () => void;
  sessionCarrier: SessionCarrier; // cookie, or bearer with host storage and durable compare-exchange
  localAi?: LocalAiHost; // macOS-only, bundled helper running user-installed provider CLIs
  localAgent?: LocalAgentHost; // macOS-only, the design agent running in that helper for local documents
  /** Present only when the shell can place native glass below the webview. */
  toolbarGlass?: ToolbarGlassHost;
  /** Present only when the shell supports isolated embedded browser sessions. */
  browser?: BrowserHost;
}
```

A host is installed once, at startup, by its application. Product code reads
capabilities off the host; it never asks _which_ platform it is running on.

`features/ai-agent/aiExecutionService` owns model discovery and, on macOS, the
device connection (`localAiConnection`). For a HOSTED document the selector
groups models as **Na tym urządzeniu** (the user's own Codex or Claude Code,
reached through the macOS helper) and **AI Crystal** (Vertex), and either way
the server owns the turn journal. AI Crystal uses Crystal's model loop; a
device model runs Claude Code's or Codex's native agent loop on the Mac, with
Crystal tools relayed back to the server over a turn-scoped MCP endpoint. Web and iOS have no local
executor and show a device-required diagnostic. Missing CLI, login, version or
an offline device remain unavailable.

A LOCAL document's agent runs on the device instead (see "The agent under the
AI panel"), for Free and Pro alike, and only ever offers device models.

`sessionCarrier` is how the signed-in session reaches the server. The browser
host and a bare native browser preview (a document served over `http://`) use `cookie`: the
HttpOnly cookie pair plus the in-memory CSRF proof. The packaged native app,
whose document is served from `tauri://`, uses `bearer`: the server answers
that origin with a token pair in the body, the access token lives only in the
session's memory, and the refresh token is kept by the host in the macOS
Keychain — never in `localStorage`, `sessionStorage` or IndexedDB. Each rotation
replaces the kept token before the new access token is used, because the server
revokes the whole session when a spent refresh token comes back. Request sites
never branch on the carrier: they apply the session's `RequestAuthorization`
(credentials mode plus headers) as given.

A bearer carrier also runs provider sign-in (`openProviderSignIn`): the product
makes a PKCE pair, the host opens the server's start URL with
`client=native&code_challenge=…` in the system browser and returns the one-time
code from the `crystal-auth://callback` deep link, and the product redeems it at
`/auth/native/exchange` with the verifier it held in memory for at most five
minutes. On a cookie carrier the provider button stays a plain link to the
server's start URL.

For the rarer case where the difference is in the module itself rather than in a
capability, resolution picks a platform-suffixed file:

```
feature.web.tsx  →  feature.tsx      (web target)
feature.tauri.tsx →  feature.tsx     (native target)
```

Reach for a suffix only when the browser and the shell need genuinely different
implementations. Shared product code is the default, and a capability on
`ClientHost` is the better answer whenever the difference is behavioural.

## Folder layout

```
src/
├── ProductApp.tsx        — the application root
├── composition.ts        — service composition
├── createProductServices.ts
├── navigation/           — router provider + route table
├── platform/             — ClientHost contract, registry, probes (.web / .tauri), saveFile
├── shared/               — cross-feature: api client, app-shell, panel, overlays,
│                           components, stores, capability, render-core glue
├── features/             — one folder per product feature (see below)
├── dev/                  — development-only surfaces
├── assets/ · styles/
└── env.ts
```

### Features

```
editor                — the canvas editor (by far the largest; see below)
ai-agent              — the agent surface and its transport
agent                 — unified agent sessions, event timeline and chat hooks
auth                  — the auth boundary, sign-in/sign-up/recovery screens, account menu
profile               — the signed-in account's profile
text-editor           — ProseMirror text editing surface
tokens                — the Token manager: Sets, Themes, the picker, binding UI,
                        the canvas-side module, import/export
plugin-host           — plugin runtime adapters, permission UI, sandboxed plugin panel
workspace-catalog     — the workspace list
workspace-dashboard   — a workspace's landing surface
workspace-preview     — offscreen preview baking (has its own README)
workspace-surface     — the WorkspaceSurface implementation
figma-import          — .fig file import
crystal-file          — .crystal export and import
web-import            — the "import web page" flow (capture → @repo/workspace/web-import → new workspace)
canvas-autocomplete   — the canvas ghost: a .crystal window around the selection,
                        voted model completions previewed in LocalScene, Tab to
                        apply as one undo entry, Esc to dismiss (has its own README)
e2e-fixtures          — deterministic scenarios the E2E suite prepares
focus-mode            — Focus: a frame's live, behavior-running HTML twin over the
                        dimmed canvas, with its bar, devices and report
```

**Browser capture** — select / insert / copy from the built-in browser
(`features/editor/core/browser`). `captureFromBrowser` asks the host's
`capturePage` for a FRESH, hidden load of the browser's URL — never the visible
page — and normalizes the layer tree into the shared source-import IR. **Insert
page** loads the whole page at 1440 × 900 (`INSERT_PAGE_VIEWPORT`), whatever
the pane's size, matching the dashboard's **Import from web**; an element
capture loads at the pane's own size, so the element lays out as the user saw
it, and finds it again by the picker's structural path. When the fresh load
has no such element the capture fails with "This element isn't on a fresh load
of the page." and the selection stays, since it is still on the live page.
**Insert** places the result to the right of the page's content as one undo
step (`core/operations/insertCapturedLayers`); **Copy** publishes it to the
canvas clipboard for an ordinary paste. Only the native host provides
`capturePage` today.

`web-import/api/captureClient.createWebLayersCaptureRequest` owns API capture
format and viewport defaults for both authenticated scoped requests and the
default client: format 2, 1440 × 900 and the shared display density policy.
Omitting format 2 selects the server's older paint/effect unions and removes
gradients and blur effects. Scoped request authorization remains with the
original catalog runtime.

Both are answered ahead of the click where they can be
(`browserCaptureSource`, created per tab by `useBrowserCaptureActions`):

- **Insert page.** Once a page has loaded without error, sat unchanged for
  `PAGE_PREWARM_DELAY_MS` and the pane is on screen, the exact request Insert
  page would make is captured in the background (`pageCapturePrewarm`). A click
  uses that capture, or waits for the one under way; Insert then costs turning
  the tree into layers. One page is kept per tab, keyed by document, address,
  viewport and density, and dropped — cancelled when nobody waits for it — on a
  navigation, a reload (a new `documentId`), the tab hiding or closing, and
  after `KEPT_CAPTURE_TTL_MS` (a minute). A background failure is never shown:
  the click makes its own attempt; a background capture that found the host
  `busy` or was cancelled is tried again.
- **Element Insert / Copy.** While the picker is on and the pane is shown, the
  page is loaded at the pane's size and prepared once through the host's
  `prepareCapture` (`elementCaptureWarmup`), so a pick costs that element's
  capture alone. The prepared page is closed when the picker goes off, the pane
  resizes or hides, the page changes, or after `PREPARED_PAGE_IDLE_MS` unused;
  an expired one, or one prepared more than `KEPT_CAPTURE_TTL_MS` before a pick,
  falls back to a fresh load. A preparation the host refused as `busy` is tried
  again after `ELEMENT_PREPARE_RETRY_MS`. The last `MAX_KEPT_PICKS` elements are
  kept per page, so Copy after Insert reuses the capture; they are forgotten
  when the picker goes off or the tab hides. It is still a fresh load of the
  page, so an element it lacks still fails with "This element isn't on a fresh
  load of the page."

**When a page is loaded a second time unasked.** Prewarming Insert page loads
every page the user looks at a second time, in a hidden session with the
browser's cookies. `pagePrewarmPolicy`'s `pagePrewarmAllowed` is the one rule
for when that may happen: an `http:` / `https:` address that is not on this
machine or the local network (`localhost`, `*.localhost`, `*.local`, and IP
literals in loopback, private, link-local, carrier-grade NAT or unspecified
ranges, IPv4 and IPv6), with no query or fragment parameter named like a
credential or one-time grant (`token`, `code`, `sig`, `signature`, `otp`,
`key`, `auth`, `session`, `reset`, `magic`, `invite`, also as a word of a longer
name such as `access_token`). Any other page is captured only when the user
clicks Insert page. The guest does not report whether a document was reached
by a form POST, so that is not part of the rule; the hidden load is always a
GET and never resubmits a form. The picker's prepared page is not subject to
the rule: turning the picker on is the user asking for it.

**How long a kept capture stands.** A kept page or pick is a fresh load from at
most `KEPT_CAPTURE_TTL_MS` before the click. The guest reports no input events,
so the closest signals stand in for them: a title change within the same
document and the user focusing the guest drop what was kept (and re-prewarm the
page once it is stable). A page that changes on its own within the minute — a
timer, a live feed — can still answer from before the change.

**One budget, and a click always wins.** Kept captures share one budget per
host (`keptCaptures`: `MAX_KEPT_CAPTURES` entries and `MAX_KEPT_CAPTURE_BYTES`,
measured as the UTF-8 size of the layer tree, oldest evicted first, every tab
together). Background work for every tab of a host runs through one lane
(`backgroundCaptureLane`): one capture at a time, the picker's before a page's,
leaving the host's other session for a click. A click never waits behind
background work it did not join, and when another tab's click holds that other
session, a click answered `busy` preempts the background holder — it closes its
session — and tries once more (`captureInForeground`). Background work a click
already waits for is never preempted.

### Inside `features/editor`

```
core/                 — the editor's domain layer (no JSX)
│   ├── stores/          — Zustand stores: scene, selection, viewport, tools, editing,
│   │                      activePage, frameLock, rendererStatus, canvasPreferences, …
│   ├── hooks/           — where a component reads a store from (useScene, usePage,
│   │                      useEditing, useRendererStatus, …). NOT complete: the
│   │                      per-node reads (useSceneNode, useSceneNodes) still live
│   │                      beside the scene store itself, so "components never
│   │                      import a store" is unsatisfiable for those today. Moving
│   │                      them here is the fix; until then, prefer this folder and
│   │                      do not add new direct-store reads.
│   ├── engine/          — stateProvider.ts: the CanvasStateProvider adapter
│   ├── operations/      — user-level scene operations composed from engine primitives
│   ├── selection/ · creation-property-memory/ · text-creation-properties/
│   ├── preview/ · text/ · values/ · tokens/ · constants/ · types/
│   ├── accessibility/   — the DOM spatial mirror E2E measures
│   ├── fonts/ · images/ · storage/ · workspace/ · render-core/
├── ui/                  — compound components, structure only (its own README)
│   └── editor/ · toolbar/ · panel/ · layers/ · properties/ · values/ · tasks/ · ai/
├── templates/primary/   — the layout that composes those compounds
├── ai-chat/ · devtools/ · bench/ · spike/
```

## The agent under the AI panel

The editor's active AI work space uses the unified `agent` API. A draft has no
session until its first message; that message pins a model. The sidebar lists
server sessions for the open document, and the chat folds a resumable event
stream into messages, tool cards and reviews. Reopening the page or another
tab replays the same event log; these sessions do not use the IndexedDB
conversation store.

`features/agent` owns the RPC service, event reducer, stream registry and
`useAgentChat`. `features/editor/ui/agent-chat` supplies the visual compounds,
and `templates/primary/AgentChatPanel` connects them to the editor.

A new conversation opens on the composer alone — no heading or starter
prompts. The composer is the work-surface variant of `AiChatInput`: the prompt
card sits on a tray whose strip carries the attachment chips and **Add images
or files**, which attaches from the picker; files can also be dropped natively.
`AgentSessionService.sendMessage` uploads files for the session
when the message is sent (`features/agent/application/uploadAgentAttachments`,
tus), then sends the attachment IDs. For a text-only device model, the composer
warns that attached images cannot be viewed. The model picker shows only the
chosen model's name, with an icon for where it runs (this device or AI Crystal).

The chat shows a session only once its history has drained (`useAgentTimeline`
holds the last settled snapshot while a replay folds), so a finished turn never
reads as running during a reload. A turn's outcome reads as the agent's closing
line (an alert when it failed); per-turn activity notices and look screenshots
stay inside the collapsed activity history.

A failed turn the server can retry offers **Try again**, beside **Undo turn**
when both apply. A completed turn with server eligibility offers **Undo turn**. The server replays that
turn's writes, applies one safe compensation and records a receipt. Reloads and
other tabs see the same result. If a later edit overlaps, the server preserves
that edit and reports the skipped changes; a full conflict leaves the turn
eligible to retry.

The agent writes the document live through canonical server commands. Each tool
call has a card in the chat and each write appears on the canvas through realtime.
The end-of-turn review reports lint and visual feedback when available. The
client sends the current page and selection as context; the agent may edit the
whole document but cannot remove a page.

A `spawn_agents` card groups its child tasks in task order. Each child card shows
its brief, status, final score when available and its own activity. **Przybliż
do ramki** opens the page holding the child's frame and focuses it through
`features/editor/core/operations/viewport/zoomToNodes`; a deleted frame gets a
short notice. Replayed child events use `sessionPath` to join their parent card.

Canvas autocomplete remains a separate Crystal-provided feature.

### On the device, for local documents

A local document's agent is not the server's: `ClientHost.localAgent` (macOS)
runs Claude Code's or Codex's own agent loop inside the Local AI helper, with
Crystal tools through private per-turn MCP. The helper owns the local journal,
review and Undo; nothing about the document reaches the Crystal server. Native
conversations resume after restart, and cancel interrupts the CLI and revokes
its tool capability. A missing native runtime makes the turn unavailable.

Device engines are named Claude and Codex, with the CLI sign-in shown as detail.
Subscription authentication stays with the CLI. The existing Claude API-key
option accepts a pasted key stored privately by Crystal; users whose API key
exists only in Claude Code paste it once. Crystal never imports CLI secrets.

- **Origin routing.** `createProductServices` routes every agent request by the
  document's own origin (`getWorkspaceOriginKind`): local → the device agent's
  client (`features/agent/local/localAgentClient`, the same `agent` contract
  carried over the host), hosted → the server; a document whose origin is not
  known yet is refused rather than guessed. Free has only the device agent;
  Pro has both. The panel is offered by `useAgentPanelAvailable` (Pro, or a
  host with an on-device agent).
- **The helper principal lease.** The helper serves one principal per
  process, shared with the Pro device connection, so binding is leased per
  installed host (`helperPrincipalLease`): it is unbound only once no holder
  remains. `leasedLocalAgentHost` binds before every helper request and, when
  the helper answers unserved (a respawned helper lost its binding), binds
  again and replays the request once if it changes nothing.
- **Document mirrors.** `localAgentDocuments` mirrors a local document into the
  helper only while the AI panel shows it (`useLocalAgentDocumentStatus`) or
  once an agent request needed it (until it closes); opening a file costs the
  helper nothing. `localAgentDocumentBridge` keeps the mirror in sync: editor
  edits are merged (`Y.mergeUpdates`) into one push at a time, agent writes are
  applied under an untracked origin (never on Cmd+Z; undo of agent work is the
  turn's own), and any gap is closed by a two-way catch-up (`syncDocument`) that
  never replaces the helper's replica. Requests that read or write the
  document wait until its mirror is in sync.
- **Look and measured geometry.** The helper never imports the renderer; when
  the agent needs a `look` or the end-of-turn lint needs real text geometry, it
  sends the editor an `editor-request` on the document subscription and the
  editor answers (`features/agent/local/editor-requests`, registered with
  `ClientHost.localAgent.handleEditorRequests` while a local document is
  mirrored). Geometry is measured with the main canvas's text metrics over the
  editor's own font residency (`@repo/design-render`'s `measureSceneGeometry`).
  A look is drawn by the detached rasterizer (`ClientHost.detachedRenderer`) from
  a scene that carries the component sets the roots' instances render, limited
  in device pixels rather than world units, so a tall page is drawn at a smaller
  scale instead of refused. The scene carries the program definitions it uses,
  drawn as an export draws them (time 0, no pointer); a definition the session
  refuses is answered in `programsNotDrawn`. The live canvas reports no refusal,
  so a look that uses programs is never taken from it. When the editor cannot
  answer (no canvas yet, the file closed, no handler), `look` fails `renderer-unavailable` and lint keeps
  the stated geometry and reports `geometry-unavailable`; the turn itself ends
  cleanly either way.
- **Failures** read as the panel's own copy: a helper that cannot take the
  document shows "Local AI is currently unavailable.", one too large for it
  "This file is too large for AI on this device." The composer offers no
  attachments on a local document; the device agent takes none yet.

## Behind one auth boundary

`ProductApp` wraps the product in `AuthBoundary`. Signed-out visitors see the
matching `/auth/*` screen or sign-in; signed-in users see the dashboard at auth
routes. The boundary switches the rendered tree without changing browser
history. The query client sits above it so identity changes clear shared cache.

`features/auth` owns sign-in, sign-up, email confirmation, password recovery,
session hooks and account controls. `features/profile` edits the signed-in
account through `apiContract.profile`.

Selected editor consumers use `useEffectiveSceneRevision` through
`useSelectedScene`: invalidation follows selected targets, instance roots and
canonical ancestors in the exact bound view, so unrelated private changes do
not refresh the selection. Active authored appearance keeps canonical semantics
and canonical transform-transport decoding, while untouched geometry fields
retain their effective values. Ghost selection keeps its effective projection.

The canvas host captures geometry source permits against the exact Doc and its
authority snapshot. Write permission and geometry suspension stay separate from
projection readiness, allowing view-only geometry to settle privately. Revocation,
rebind and disposal retire outstanding authority. Deferred fixed-text baseline
measurements preserve that authority until a real answer is available; resource
wakes and unproved resolved-instance inputs remain private even beside a new
owned sibling edit. These renderer rules require no broader host permit.

`effectiveExportReader(doc, capturedCanonicalGraph)` resolves only that Doc's
main presence and a registered scene based on the captured graph. `runExport`
and plugin exports use it for SVG/text geometry and bounds, with canonical
identity retained in SVG `sceneContext`; raster preflight uses effective bounds
and pixel serialization already reads the effective scene. Missing canvases or
mismatched Doc/page bindings fall back to canonical. `.crystal`, save and internal
clipboard transport remain canonical.

## Onboarding is a step, not a file

Every account, Free or Pro, is onboarded, between signing up and using the product. For Pro,
`OnboardingBoundary` waits for one fresh server answer before opening the product; Free works
offline from its local library, so it opens at once and the onboarding starts once the server
confirms one is pending (the server lets any signed-in account call `onboarding.get` /
`onboarding.complete`; usage reporting stays a Pro service). The boundary publishes the onboarding
through `OnboardingSessionProvider` (`useOnboardingSession()`; `null` once there is nothing to do).

While it is pending, `AppRoutes` shows `OnboardingSurface` in place of any route, and the route is
kept: finishing lands wherever the reader was going (the dashboard for a new account, an
invitation they opened). The surface wears the editor's clothes — its frame, a titlebar whose tabs
are the steps, the Tasks card where the left column sits, a canvas, and a tools row cut down to
Move and **Skip questions** — with no document behind any of it. The canvas pans and zooms like a
canvas (scroll, pinch, drag the background) within bounds (`shared/pan-zoom`), so the questions can
never be lost. Number keys pick an answer and Enter continues.

The questions are the shared contract's steps (`getOnboardingSteps`: role, then where the user
found Crystal); copy and icons live in `onboarding.definition.ts`. Where the host can sign in device
agents, a **Connect AI** step follows, built on the same preparation and connection hooks as
Settings → Agents. Answers stay in the local draft until one completion write at the end (or **Skip
questions** / **Set up later**). The devtools Onboarding tab replays it on an account that already
finished it.

## The Performance project (local development)

Every account on a local dev stack finds the bench stress scenes as ordinary
workspaces in a **Performance** project, and the devtools Performance tab opens
them by their workspace route. `features/editor/bench/workspaces` names the
scenes and their identities (a prefix plus the account id, shared with the
server through the manifest) and builds each scene's document template;
`scripts/build-bench-workspaces.ts` writes the templates for the dev launchers,
cached by a digest of the scene sources. The local server stores them as each
account's documents (see the server README). `modern-100k` (~136 MiB) is over
the production document limit of 128 MiB, so the dev stack starts its server
with `DOCUMENT_MAX_MIB=256`. The client's inbound document bounds are a ceiling
above any limit a server can be configured with; the server's configured limit,
which the client reads from `/rpc/uploads/capabilities` before uploading, is the
one enforced.

## Opening a file shows its last picture first

Loading a large document (Yjs apply, scene projection, the first bulk delta)
holds the main thread for seconds. `core/render-mirror` keeps, per account
and device, the scene mirror the main canvas last showed of each recently
opened file (IndexedDB `crystal-scene-mirrors`, the 6 most recent, account
scoped like document images): the main canvas's host is wrapped by
`recordSceneMirror`, and `persistSceneMirror` saves the recording 4 s after it
stops changing, never mid-gesture, together with the canvas's box in the
window — the camera means that box. Opening the file again, the canvas
placeholder (the loading surface's and the mounted editor's, one canvas moved
between them) replays it into a standalone WebGL/WASM render-core
(`loadSceneMirrorViewer`, even on native), draws it completely within 600 ms,
and the document waits for that frame to be presented
(`sceneMirrorHeadStart`, at most 1.5 s) before it starts loading. The picture
is released once the editor's own canvas has painted. It is a picture: no
input reaches it, and a file changed elsewhere since shows its older state
until the document arrives.

## Document images

`features/document-images` keeps a signed-in account's document images outside
the documents. `createLocalDocumentSync` installs its store when sync starts and
removes it when the account's sync ends. A new image goes, in one synchronous
step, to memory (a 64 MiB LRU), to this device's IndexedDB copy (scoped to the
account), and to the document sync outbox as an `image` operation keyed by its
SHA-256. The drain sends images before seeds and updates
(`POST /rpc/documents/:id/images/uploads`, where the server answers `existing`
when it already holds the bytes, then tus and `…/images/commit`), and the
realtime client holds each local update until `whenImagesPublished` resolves
for the images pending when it was queued. A document update therefore never
names an image the server cannot yet serve. Reads go memory, then the device
copy, then `GET …/images/:sha256` with the share link the document was opened
by. The renderer, previews, `.crystal` and HTML export, the clipboard and the
fill thumbnail read through `loadImage`; imported and pasted image nodes point
at their key rather than carrying a `data:` URL. Known gaps: the device copy is
never evicted, and an image whose outbox enqueue fails stays on this device only
(reported in the console, not to the user).

## Pages, spaces and splits

The titlebar strip is two lists. **Pages** on the left are open pages (grouped
by document when more than one is open), followed by **New page**. **Spaces** on
the right, after a divider, are everything else: browsers and splits.

A split is a tab of its own (`EditorSplitResource` in
`core/editor-tabs/editorTabs.ts`): Main's view — a page or a browser, which keeps
its own tab — on `mainSide`, and one second view, side-pane content anchored to
the split tab. Clicking a page shows it alone; clicking the split shows both.
Opening anything beside Main (**Open in split**, **Open in browser**, a browser
popup) makes a split of the view on screen, or replaces the second view of the
split on screen.

Dragging a tab onto a left or right dock card on a standalone page opens a
Space (`useEditorTabActions().dockTab`). An inactive page or browser lands in
the chosen pane beside the view on screen. Dragging the view on screen moves
it to the chosen pane and leaves the other pane ready to pick a view. Inside a
Space, the dock cards target existing panes or add a third pane below the right
one. Dropping on a tab strip places the tab at the displayed insertion point.
A browser placed beside Main moves its address into the Space and closes its
standalone tab. Closing a split returns to the view it showed in Main.

### Page previews of a local file

A local file's page previews are rendered on this device
(`core/page-previews`, mounted for an open document whose `WorkspaceRef` is
`local`); a hosted file's come from the server. The editor's thread does no
rendering: once it is idle (`requestIdleCallback`, 2 s at most) it hands one
snapshot of the document to a module worker, then forwards its Yjs updates,
coalesced per frame. The worker holds a replica of the document, fingerprints
the pages it is asked about (`workspacePageFingerprints`) and renders those
whose stored fingerprint differs on an `OffscreenCanvas` through render-core's
wasm — 720 × 450, framed on the page's primary content (`fillRatio` 0.92, at
most 2×), on the page's own background. Every page is asked about on start
and again once the document has been quiet for 2.5 s after an edit — every
page, since a page that instances a component set on another page changes with
it, and the fingerprints say which pages did. Pictures are committed one at a
time in arrival order against the fingerprint the store held, so a late one
never replaces a newer one (a commit another writer beat is written once more
over it), and a deleted page loses its record. An empty page is never
rendered: the worker answers it as empty and its stored picture, if any, is
removed, so the picker shows "Empty page". A picture with something missing
is rendered again at most 8 times per fingerprint in a session. The worker
asks the editor for what only it has: the wasm bytes, the bundled faces, the
faces a page's text needs (the editor's own font residency) and the document's
images; an image it cannot read is left out and the picture marked
`incomplete`, which is rendered again on the next start. The worker's imports
are held to the engine, workspace, format and renderer packages
(`localPagePreviewBaker.test.ts`).

In the app the worker is a Blob (inlined in a build, a Blob importing the
served module in dev; `startPagePreviewWorker.tauri.ts`), and WebKit drops what
is posted to a module worker before its module has run, so the editor waits for
its `started` before sending anything. A host whose workers cannot render (no
WebGL2 `OffscreenCanvas`) stops forwarding updates and bakes the same pages
on the editor's thread instead, one page per idle slice, from one snapshot per
pass while the document holds still. A compact-backed document bakes that way
from the start: its changes are batches a worker replica of Yjs updates could
not follow. In the browser the worker is the module
the build emits beside the app. `apps/native/__tests__/host/pagePreviewWorker.webkit.test.ts`
runs the app's worker in WebKit, built and served, from a page on another
origin, and `apps/web/__tests__/host/pagePreviewWorker.chromium.test.ts` the
web build's in Chromium.

## File exchange

`features/crystal-file` moves a design in and out as a `.crystal` file. Every
FORMAT step is `@repo/crystal-format`'s; saving the file (`saveFile`) and
registering the new workspace (`registerImportedWorkspace`) are this
package's. Export (`Export .crystal` in the editor's workspace menu and on a
dashboard card) is `fromWorkspace` → `print` → `collectAssets` → `pack` →
`saveFile`. Dashboard exports borrow an explicit `WorkspaceRef` through the
application document service, verify hosted export access, and drain the
native persistence barrier before capturing bytes. Hosted acquisition waits
for authenticated authority; the helper never guesses a document store from
an ID. Import (`Import .crystal` on the dashboard, or a
web drop on the workspace list) refuses a file over `MAX_CONTAINER_BYTES`
before reading it, then runs `unpack` and a strict `parse`, and refuses a
design with no pages, so a refused file creates no workspace; it then
populates a NEW workspace with `restoreAssets` and one
`applyPatch(diff(fromWorkspace(doc), parsed))`. What the workspace could not
take is reported, not thrown: each `ApplyRejection` becomes an `Import`
warning, and a rounding report counts the fractional `x y w h` values the
engine will round to whole pixels on write (types where
`shouldWriteExactTransformByType` holds are exempt) as one `Geometry` warning.
Both surface through the shared `ImportWarningsSummary`.

Known gaps. FONTS: `restoreAssets` registers a bundle's fonts, but the editor
loads fonts by family from its cache / CDN and the product never calls
`addFont`, so a bundle carries zero fonts in practice. NATIVE DROP is not
supported — the native host has no read-by-path capability, so the Tauri app
imports through the button only.

## Video export

The Export section of the properties panel offers an MP4 video of a single selected
node (the control is hidden for several nodes). Its settings are transient, kept only
while the panel is open and not persisted in the node's export settings: duration 0.5–60 s
(default 5), 24 / 30 / 60 fps (default 30) and scale 0.25–4× (default 1).

Each frame is rendered by the render-core node export at its program time as raw
RGBA (see the renderer's export channel), so time-driven program motion plays. The
frames are composited over the page background (the stored page canvas colour, else
`#fafafa`) and padded to even dimensions, then encoded to H.264 MP4 with WebCodecs
and mediabunny. This runs on web; macOS uses the same WebCodecs path but is not yet
verified on a real run. A host without the needed encoder keeps the control visible
and disabled, with the notice "Video export isn't supported here.". Output is limited to 4K
(3840 × 2160, side and area): over it the control says to lower the scale.
Cancelling, or closing or changing the panel or the selection, aborts the export,
including pending encoder work. A frame reporting lost content stops the export
without saving a partial video.

The finished file is held in memory before it is saved, about 300 MB in the worst
case (60 s). Limitation: stateful fills draw their first state at every frame, so
motion driven by pointer or state is absent from the video.

## Focus mode

`features/focus-mode` shows one frame as its live HTML twin — the
`@repo/engine/html-export` document with behavior running — in a sandboxed
(`allow-scripts`) iframe laid exactly over the frame on a dimmed canvas
(render-core paints the dim from `getFocusFrameId`). It is entered from the
**Preview** split button in the properties panel — where the host has an
embedded browser the main button is **Open in browser** and the arrow lists it
and Focus; on web the main button is Focus and the arrow lists Focus only —
from the canvas context menu, or with
**Alt+F** (Option+F on macOS; `FOCUS_SHORTCUT` in the editor's shortcut table;
plain `F` is the Frame tool). Alt+F inside Focus leaves it, from the editor window or from the
twin, which forwards it unless a page text field has focus.
`resolveFocusFrame` decides the frame: the single top-level frame that is, or
contains, the whole selection (an instance layer anchors through its instance),
judged by parenting config, so a section, slice or group root offers nothing.

Behavior code in the twin has no `fetch`, XHR, WebSocket or WebRTC, but it can
still navigate its own frame, and that request cannot be prevented from inside
an iframe; Focus restores the twin when the frame loads something it did not
ask for.

The `focusMode` store holds `{ frameId, device, customWidth, history }`. `history` is the
frames navigated away from in this session: a twin's `crystal.navigate` pushes,
`crystal.back` pops, and a navigate target that is not a focusable top-level
frame on the page becomes a diagnostic instead. The device is one of
`FOCUS_DEVICES` (`full` follows the frame), remembered per workspace in
`canvasPreferences.focusDevices`; exit keeps it. Focus exits on a document
switch through `installFocusModeDocumentScope`, installed by
`useBootstrapWorkspace`, and on page removal or deletion of the focused frame
through `FocusTwin`.

The **W** field and right-edge resize handle set a session-local custom preview
width, shown as **Custom** in the device picker. The existing Auto Layout,
Fill/Hug, bounds, horizontal Wrap, text sizing and constraints reflow at that
width; no breakpoint rules are inferred. This changes the viewport only: it
does not resize authored nodes, write document history, or replace the live
iframe and its behavior state. The handle accounts for canvas zoom/rotation;
Escape, lost capture and blur cancel its active drag. Arrow keys adjust width
while it is focused, and other editor shortcuts remain suspended. Choosing a
preset or entering/exiting Focus clears the custom width; in-session navigation
retains it. Height still follows the chosen preset or Full frame. The inner
main follows actual iframe width even when the session started at a preset.

`FocusTwin` owns one twin session. The iframe is keyed on doc, page, frame and
device, so entry, a device change and navigate / back REMOUNT it with a fresh
`serializeTwin`; every other change reaches it as a keyed patch, coalesced to
one per animation frame. It serializes the EFFECTIVE scene
(`effectiveExportReader`), so live gesture previews show, and listens to the
page graph, the page list, LocalScene and the component sources the frame
renders (`collectReferencedComponentPages`: other pages wholesale, sets on the
same page by root). Encoded images (128, by content hash) and font tuples (64,
re-resolved each session) come from `focusAssetCache`, a per-document cache
scope.

- **Input.** A click on the dimmed canvas, Esc, Alt+F or the bar's ✕ exits;
  a drag or a Space-held click pans; the wheel pans or zooms. The twin forwards
  Escape, Alt+F, the zoom shortcuts and every wheel; `routeTwinWheel` zooms
  the canvas on a modifier wheel or pinch and otherwise pans only by the axes
  the page could not scroll itself. Panning works over the twin as over the
  canvas: while Space is held — in the editor window, or in the twin, which
  reports `crystal:pan-hold` (never for Space typed into a field or pressed on
  a button) — the twin takes no pointer events, so the press reaches the
  catcher beneath it, which pans from the first pixel with a grab cursor and
  keeps keyboard focus where it was; releasing Space makes the page
  interactive again at once. A middle-button drag that starts in the twin
  never reaches the page: the twin posts `crystal:pan` steps in screen px and
  `FocusTwin` pans the camera by them, as a middle drag on the canvas does. Cmd-click (Ctrl-click off Apple platforms) in the twin
  selects the layer under the pointer, exactly as on the canvas: the twin keeps
  the click from the page and posts its occurrence key, and
  `twinOccurrenceTarget` maps it to the node, or to the instance-layer target
  for a layer rendered by an instance; Focus stays open and a stale key is
  ignored. As on the canvas, Shift does not make that click additive.
- **Inspect.** While that select modifier is held — pressed in the editor
  window or in the twin (the twin reports `crystal:modifier`) — the twin looks
  like the canvas: the element under the pointer gets the canvas hover outline
  (1.5 px) and every selected layer the twin shows gets the selection outline
  (1 px hairline), in the theme's `--selection` colour or the component accent
  (`COMPONENT_SELECTION_COLOR`) for a component-family layer, exactly as the
  canvas chrome picks them. The geometry is the twin's own (`crystal:inspect-
geometry`), not the canvas's, so it matches a device viewport, reflowed
  layout and live page state; `FocusTwin` sends the selection's occurrence keys
  (`twinOccurrenceKeys`) and the overlay maps each quad through
  `twinPointToCanvas` into an SVG layer above the twin, clipped to it and never
  taking the pointer. It follows selection changes (a Cmd-click), scroll,
  resize, patches and camera moves. There are no resize handles and no labels:
  inside a frame the canvas shows no container labels either, and the frame's
  own name is already visible above the twin. Releasing the key, or the editor
  window losing focus, turns it off at once; off, nothing is drawn and the twin
  behaves as before. The keyboard guard lets a bare Meta / Control press
  through so the editor window can see it.
- **Keyboard guard.** While Focus is open a capture listener suspends editor
  shortcuts. Inputs and open menus keep their keys, the Focus bar keeps its own
  (they never bubble to editor shortcuts), and Space, canvas zoom and the
  devtools toggle pass.
- **Report.** `focusTwinReport` holds the session's status, export warnings,
  runtime diagnostics (deduplicated, at most 100) and patch failures. The bar
  shows the warnings (each selects its node) and a failure; diagnostics mark
  the entry in the Behavior section. The first patch failure reloads the twin once; a second stops
  patching until the next session. An iframe load nobody asked for — page
  script navigating it away — restores the last full serialization.

## Comments

`features/comments` pins comment threads on the canvas; they are stored in the
document (`doc.comments`, see the `@repo/workspace` README), so they work the
same on local and hosted files and sync with the document. With the Comment
tool (`C`) a click opens a composer where it landed — nothing is stored until
it is posted — anchored to the topmost element under the click (a layer inside
an instance anchors to the instance), or to the page point on empty canvas.
`CommentLayer` (mounted in `EditorCanvas`) draws pins only while the tool is
active or a thread is open; a pin follows its element, falls back to where it
was placed once the element is gone ("Detached"), and is hidden rather than
clamped when off the surface. Resolved threads are hidden unless "Show
resolved" is on. Only a message's author edits or deletes it; deleting a
thread's first message deletes the thread. Comments never enter Undo.

**Hand to agent** (`handOffThread`, through the shared
`features/agent/application/agentTask`) starts a new agent task with the
thread's messages as quoted data and the anchored element selected, opens its
chat, and records an agent message (`Crystal`) carrying the turn, so every
collaborator sees the hand-off; this client updates its status when it sees the
turn end. The compact document store does not carry comments yet: there the
tool is disabled.


The **Behavior** section (after Appearance) edits a layer's
`NodeComponents.behavior` entries. A single concrete layer lists its own
entries, editable, followed by everything its descendants carry, aggregated
like Selection colors (siblings with the same kind and title collapse to ×n;
a dangling navigate target or a twin diagnostic marks a warning row; a row
selects its owners). A multi-selection lists only the aggregate. An instance's
entries come from its component and are read-only — "Behavior is edited on the
component." The aggregate re-collects only when a change lands inside the
selected subtrees or a component source they render.

- An entry is one strip like an Effects layer: trigger icon, title, eye,
  minus. Clicking it opens it (one at a time) to its description and its
  params; title, kind and the CSS / JS / HTML sit behind a quiet **Code**
  disclosure inside it. Aggregate rows use the same strip, read-only.
- Params are ordinary property fields — a number scrubs with its unit and is
  clamped to its range, a colour opens the colour picker, a select offers its
  options, a toggle is a checkbox. A scrub previews through the live-edit
  overlay and commits once on release; every other edit commits at once.
- Editing the description never writes it. Enter (Shift+Enter for a new line)
  or **Apply** starts a NEW agent task on the layer
  (`core/operations/behavior/rewriteBehaviorEntry`, through
  `AgentSessionService`) asking it to rewrite only that entry — same id and
  enabled flag, the new description, matching code, params and title — on the
  document's last-used model, else the first available one. Blur or Escape put
  the stored text back. While the turn runs the entry shows a spinner and the
  description is read-only (`useBehaviorRewrite`, state in the
  `behaviorRewrite` store so it survives reselection); a failed turn's notice
  shows on the entry for a few seconds.
- Code fields commit on blur and are measured in the engine's own bytes; a
  draft over the 16 384-byte limit stays on screen, marked, and is never
  written. Adding stops at 32 entries.
- Every add, update and remove (`core/operations/behavior/`) commits the whole
  list as one `Edit behavior` action through a property intent, so the
  engine's property decision — slice, instance layer, locked node — is the only
  editability rule.
- **Open in browser** exports the selection as a standalone document whose
  extra pages are `collectNavigateClosure` of it, so navigate entries work
  there too. `browserPreviewDocument` presents that document in a sandboxed
  iframe with view-local 100%, Fit width and Fit viewport (default) modes.
  The player snapshots the app's chrome theme roles when opened, keeping its
  compact controls and typography consistent with the surrounding Browser.
  The export's normalized initial viewport supplies W/H; resizing the Browser
  pane scales the preview without changing its logical width or reloading its
  behaviors. W explicitly changes the layout viewport (including Auto Layout
  and Fill); H is editable in Fit viewport, automatic in the other modes.
  The wrapped document is charged against the same preview byte budget.

## Program knobs

A fill or effect that runs a program shows as one row in the Fill and Effects
sections: the program's name, the usual eye and minus, and a chevron that
expands its knobs, one control per input of the program definition in the
definition's order (`ProgramFillRow`, `ProgramEffectRow`, `useProgramKnobs`).

- **Controls follow the input type.** `number` is a scrub field clamped to its
  range, `point` is an X/Y pair, `color` opens the colour picker, `toggle` is
  a toggle switch and `choice` is a segmented control (a select when it has
  many options).
- **One edit, one undo step.** A scrub previews through the live-edit overlay
  and commits once on release, and dragging inside the colour picker does the
  same (live preview, one undo entry on release); a toggle, choice or typed
  value commits at once. A write starts from each layer's stored inputs, so inputs the
  definition no longer lists keep their values.
- **Mixed selections.** Across several layers the row is shown whenever each
  has a program at that position (`programInputsAcross`). Layers running the
  same program show its knobs: a knob whose values differ reads **Mixed**
  until edited, and an edit writes that knob to every layer while leaving the
  others' remaining knobs alone. A point is decided per axis: the shared axis
  keeps its value, and editing one axis writes it into each layer's own point,
  never the other axis. Different programs at a position read **Mixed** with
  no knobs.
- **Instances.** On an instance layer a knob edit is an ordinary collection
  override (the whole Fill or Effects list), so it is reset from the instance
  menu like any other override. Once overridden, later edits of the main
  component's fills or effects do not reach that instance until it is reset.
- **Missing program.** A row whose program has no definition in the document
  shows a **Missing program** placeholder with no knobs; they appear as soon
  as the definition arrives (it may sync later than the layer), and a
  redefined program shows its new inputs live.

## The three layers, and the rule that keeps them apart

```
hooks (core/hooks)  →  compounds (ui/)  →  templates (templates/)
```

- **Domain hooks wrap the stores.** A component never imports a Zustand store
  directly; it calls a hook from `core/hooks/`. That indirection is what lets a
  store be split, renamed, or backed by something else without touching the UI.
- **Compound components are structure only** — zero domain logic — and expose
  React context in the `{ state, actions, meta }` shape.
- **Templates compose compounds into a layout.** Swapping the template swaps the
  UI style without touching a feature.

React 19 throughout: `use()` rather than `useContext()`, ref as an ordinary
prop, no `forwardRef`.

## House rules

- **Product code never detects its platform at runtime.** Read a capability off
  `ClientHost`, or add one. `.web` / `.tauri` suffixes are for module-level
  differences, not for branching on an environment check.
- **Components never import a store.** Go through `core/hooks/`. The per-node
  scene reads are the standing exception, not a licence — see `core/` above.
- **Compounds hold no domain logic**; templates hold no domain logic either.
- **Never re-export another workspace's symbol.** Import `@repo/engine/scene`,
  `@repo/workspace`, `@repo/ui-kit/...` directly at the call site — a local
  bridge module that only forwards a symbol is banned repo-wide.
- **Every insertion or reparent calls `canAcceptChild`** (`canAcceptChildInGraph`
  when a graph is at hand) before writing. The scene graph does not enforce
  placement rules; the caller does.
- **User-visible mutations go through `doc.atomic(label, fn)`** so the action
  lands as one labelled undo entry. Live gesture previews use
  `doc.ephemeralLive` plus one `atomic` on release.
- **Colours come from theme tokens**, never hardcoded values.
- **Never import `@repo/product/testing` from production code** — the subpath
  export exists so test-only usage stays visible in imports.

## Testing

```bash
pnpm --filter @repo/product test
pnpm --filter @repo/product test:watch
pnpm --filter @repo/product check-types
pnpm --filter @repo/product lint
```

`test:production-bundles` asserts that development-only surfaces stay out of
production bundles.

DOM tests are `*.dom.test.tsx` and run under jsdom through `renderWithDoc`,
which opens a real in-memory `WorkspaceDoc`. Prefer integration-style tests that
drive a whole feature the way a user does over isolated component tests — see
the repo's testing conventions.

### Teams and authenticated sharing

The shared product owns independent Teams, membership/settings/avatar, private projects,
Personal Drafts/Shared with me, authenticated project/file Share, invitations/access requests,
notifications/activity and resource transfer/trash recovery. Administrative owner/admin/member
roles determine administrative powers. Team owners and admins can edit every Team project
and file, including private content, regardless of stored default content access. Members use
default view/edit access on inherited content, plus explicit resource grants or valid links.
Team administration grants no Personal Drafts access; Team ownership transfer and deletion
remain owner-only.
Organizations and collaborative presence/cursors are outside this feature.

The catalog owns resource query namespaces, cache invalidation and current resource link proof.
Feature query and mutation hooks own their data callbacks; rendered UI consumes those hooks.
Raw catalog query keys stay private to the catalog.

Catalog mutations also own import attempts: original scope/capture, retry, held completion and
committed-child recovery are shared across format adapters. Temporary refetch pauses new
creation and acceptance without retiring a still-owned result or losing its receipt. Format
conversion, pickers and warning presentation remain with their feature.

Hosted catalogs use server capabilities1/2 and current resource records. Direct links and file
rights do not depend on the selected Team. Acquisitions retire on account/session changes;
current foreground access never adopts older pending updates. The editor preserves original
operation bytes, IDs, account/session/link origin, within-source FIFO and receipt identity while
retaining the concurrent Yjs foundation. Transfer preserves file identity/history; recovery is
30 days from original deletion and does not renew independently revoked rights.

Web/native apps remain composition roots. A native shared link requires an explicitly configured
public application origin paired to its backend; missing/invalid configuration makes copying
unavailable. See the [Teams release checklist](../../../docs/audits/2026-10-07-teams-release-checklist.md)
for exact evidence layers and deferred host acceptance. Local unit/DOM/backend checks do not
establish browser/native runtime or production release readiness.

## Free and Pro product access

One composition supports two server-issued editions. `pro` retains cloud catalog/document synchronization, collaboration and Crystal AI. `free` creates native files and contacts only authentication and signed-update endpoints. Native local files are also available explicitly to Pro accounts and never join the cloud outbox. An unavailable or malformed access response never implies a Pro grant.

The Pro agent origin owns one combined cancellation signal per verified hosted scope. Repeated document/catalog captures reuse that identity; a new capture must not reset the live conversation or its Undo history. Account/edition retirement aborts the same owner.

`createProductServices` owns capability admission and origin-aware document services. UI capabilities, HTTP, realtime, resource links, autocomplete and AI all use the same access lifetime; the server independently enforces its current revision. A downgrade drains native work and retires cloud/AI lifetimes. A protected native library identity permits reopening its exact account/library offline without fabricating an authenticated cloud session.

The macOS local catalog exposes its library location, retained trash, explicit legacy-browser migration and recovery import. Migration copies a claimed source into a separate verified native library and retains the original. Full-document emergency exports import as separate idempotent files; pending-state archives require the original account, library and bootstrap. Regular edits save continuously; only real storage failures present Retry and recovery actions.

Native imports and editor views share the resource owner of the exact pooled
document. Its storage lease survives catalog closure and import handoff. An
ordinary reopen keeps the existing lazy resource bootstrap; complete resource
audits run explicitly before import publication. Preview snapshots carry an
in-memory reader for their native origin, including after the editor closes;
their immutable scene checkpoint and the existing render queue stay unchanged.
Font exchange retains subset coverage, axes and fallback metadata. Legacy
compact storage, future schemas and incomplete resource bundles are refused
without changing their original databases.

Hosts without durable local storage show the macOS download screen. Installer links come only from explicit HTTPS `installerUrl` fields in the public release manifest. Enable new Free-account distribution only after a compatible native release and both supported installer links are published and verified.
