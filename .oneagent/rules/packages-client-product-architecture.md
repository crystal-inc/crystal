---
name: "@repo/product architecture"
description: "Architecture and API docs for @repo/product"
globs: "packages/client/product/**"
applyTo: "packages/client/product/**"
paths:
  - "packages/client/product/**"
---

# @repo/product

The editor product itself: every screen, feature, store and interaction a user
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
apps/web · apps/native  # composition roots: install a ClientHost, render ProductApp
    └── @repo/product         # THIS PACKAGE: UI, stores, features, interactions
            └── @repo/renderer      # render-core host, interactions, chrome projection
                    └── @repo/engine      # pure TypeScript domain model (zero deps)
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
document updates continue through the existing durable queue. An atomic action
released in the task that wrote it reaches that queue once, as its merged update.
A hold that outlives that task freezes each held update in the queue and removes
it once the merged update that sends them is durable. Those copies stay unsendable
until the hold releases, even past the document's sync lifetime, and a client
attaching mid-hold defers its catch-up until then.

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

Consumers import through explicit subpaths. There is no root barrel.

| Import                                | What                                                                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@repo/product/ProductApp`            | the whole application, rendered by a host                                                                                                                                                                               |
| `@repo/product/composition`           | service composition for the running app                                                                                                                                                                                 |
| `@repo/product/createProductServices` | the account-scoped Pro/Free service factory                                                                                                                                                                             |
| `@repo/product/platform`              | `ClientHost` contract + registry                                                                                                                                                                                        |
| `@repo/product/editor-engine`         | the canvas-engine composition: plugin registration, the `CanvasStateProvider`, the view-scoped `PresenceProvider`, and the two module-level publications a non-React caller makes (`setCurrentDoc`, `attachSceneGraph`) |
| `@repo/product/bench`                 | `buildBenchScene` / `buildMixed` / `BENCH_SCENES`: the deterministic stress-scene generators used by the in-app bench screens                                                                                           |
| `@repo/product/testing`               | `__resetForMeasurement`: puts the editor's module-level singletons back                                                                                                                                                 |
| `@repo/product/plugin-ui-document`    | `createPluginUiDocument` / `PLUGIN_UI_IFRAME_SANDBOX`: the plugin UI frame, for the browser sandbox e2e                                                                                                                 |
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

## `ClientHost`: the one platform seam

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
  holdBackgroundWork?(): () => void; // macOS-only, full speed while the window is out of sight
  /** Page capture, and `createSession` where the shell can show a live page. */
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
Keychain, never in `localStorage`, `sessionStorage` or IndexedDB. Each rotation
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
├── ProductApp.tsx        # the application root
├── composition.ts        # service composition
├── createProductServices.ts
├── navigation/           # router provider + route table
├── platform/             # ClientHost contract, registry, probes (.web / .tauri), saveFile
├── shared/               # cross-feature: api client, app-shell, panel, overlays,
│                           components, stores, capability, render-core glue
├── features/             # one folder per product feature (see below)
├── dev/                  # development-only surfaces
├── assets/ · styles/
└── env.ts
```

### Features

```
editor                # the canvas editor (by far the largest; see below)
ai-agent              # the agent surface and its transport
agent                 # unified agent sessions, event timeline and chat hooks
auth                  # the auth boundary, sign-in/sign-up/recovery screens, account menu
profile               # the signed-in account's profile
text-editor           # ProseMirror text editing surface
tokens                # the Token manager: Sets, Themes, the picker, binding UI,
                        the canvas-side module, import/export
plugin-host           # plugin runtime adapters, permission UI, sandboxed plugin panel
workspace-catalog     # the workspace list
workspace-dashboard   # Home, the file lists and their shell (sidebar, bar)
workspace-preview     # offscreen preview baking (has its own README)
workspace-surface     # the WorkspaceSurface implementation
figma-import          # Figma import: .fig files, and links read through a connected account
crystal-file          # .crystal export and import
html-import           # HTML files, and tools whose designs are HTML (Paper): one path, a small format each
web-import            # the "import web page" flow (capture → @repo/workspace/web-import → new workspace)
import-jobs           # the one import path (`startImportJob`) every importer runs
                        through: the job registry, the loading-surface gate, the
                        failure toast and its retry
e2e-fixtures          # deterministic scenarios the E2E suite prepares
tour                  # the in-app product tour: coach marks over the UI, after onboarding
```

**Page capture**: the device agent's `browser` tool (`features/editor/core/browser`).
The browser tabs a user opens beside the canvas are separate (see Pages) and no
part of this tool.
`captureFromBrowser` asks the host's `capturePage` for a fresh, hidden load of a
URL at 1440 × 900 (`INSERT_PAGE_VIEWPORT`), matching the dashboard's **Import
from web**, optionally rooted at the first match of a CSS `selector`, and
normalizes the layer tree into the shared source-import IR. Only the native
host provides `capturePage` today.

`open` loads a URL hidden and answers a screenshot with the page's details
(`createBrowserToolExecution`). `place_on_canvas` (`core/browser/placeBrowserPageOnCanvas`)
captures a `url`, or one `element` of it (`selector`), and lands it on `pageId`,
any page the user works on, or else the page the user is on
(`core/operations/placeCapturedLayers`) without touching anyone's view: no
camera move, no selection, and a page the canvas does not show receives the
content hidden until it is shown. One rule decides when an arrival moves the
camera (`operations/viewport/revealFirstContent`): content that lands on a page
the canvas shows, empty as the write began, is framed as opening that page
would frame it (`revealOpeningView`); on a page with content the camera stays
where the user left it. `core/workspace/revealAgentFirstContent` applies it to
an agent's live writes. It answers only the canvas `pageId` and the placed
`rootIds`, so the agent never reads a page to rebuild it. A request in the
1.0.0 shape (a `viewId`, `list`, `screenshot`, `reload`) is admitted by
`@repo/api-contracts`' `compatibility/browser` and answered there: `list` with
no views, the rest with `unknown-view`.

`web-import/api/captureClient.createWebLayersCaptureRequest` owns API capture
format and viewport defaults for both authenticated scoped requests and the
default client: format 2, 1440 × 900 and the shared display density policy.
Omitting format 2 selects the server's older paint/effect unions and removes
gradients and blur effects. Scoped request authorization remains with the
original catalog runtime.

### Inside `features/editor`

```
core/                 # the editor's domain layer (no JSX)
│   ├── stores/          # Zustand stores: scene, selection, viewport, tools, editing,
│   │                      activePage, frameLock, rendererStatus, canvasPreferences, …
│   ├── hooks/           # where a component reads a store from (useScene, usePage,
│   │                      useEditing, useRendererStatus, …). NOT complete: the
│   │                      per-node reads (useSceneNode, useSceneNodes) still live
│   │                      beside the scene store itself, so "components never
│   │                      import a store" is unsatisfiable for those today. Moving
│   │                      them here is the fix; until then, prefer this folder and
│   │                      do not add new direct-store reads.
│   ├── engine/          # stateProvider.ts: the CanvasStateProvider adapter
│   ├── operations/      # user-level scene operations composed from engine primitives
│   ├── selection/ · creation-property-memory/ · text-creation-properties/
│   ├── preview/ · text/ · values/ · tokens/ · constants/ · types/
│   ├── accessibility/   # the DOM spatial mirror E2E measures
│   ├── fonts/ · images/ · storage/ · workspace/ · render-core/
├── ui/                  # compound components, structure only (its own README)
│   └── editor/ · toolbar/ · panel/ · layers/ · properties/ · values/ · tasks/ · ai/
├── templates/primary/   # the layout that composes those compounds
├── ai-chat/ · devtools/ · bench/ · spike/
```

## The agent under the AI panel

The editor's active AI work space uses the unified `agent` API. A draft has no
session until its first message; that message pins a model. The Projects sidebar
lists the open document's sessions, and the chat folds a resumable event
stream into messages, tool cards and reviews. Reopening the page or another
tab replays the same event log; these sessions do not use the IndexedDB
conversation store.

`features/agent` owns the RPC service, event reducer, stream registry and
`useAgentChat`. `features/editor/ui/agent-chat` supplies the visual compounds,
and `templates/primary/AgentChatPanel` connects them to the editor.

A new conversation opens on the composer alone: no heading or starter
prompts. The composer is the work-surface variant of `AiChatInput`: the prompt
card sits on a tray whose strip carries the attachment chips and **Add images
or files**, which attaches from the picker; files can also be dropped natively.
Its card, the chat's cards and their controls take the system edge and shadow
(the ui-kit's `fieldSurface`), as the properties panel's fields do.
`AgentSessionService.sendMessage` uploads files for the session
when the message is sent (`features/agent/application/uploadAgentAttachments`,
tus), then sends the attachment IDs. For a text-only device model, the composer
warns that attached images cannot be viewed. The model picker shows only the
chosen model's name, with an icon for where it runs (this device or AI Crystal).

The chat shows a session only once its history has drained (`useAgentTimeline`
holds the last settled snapshot while a replay folds), so a finished turn never
reads as running during a reload. A long conversation opens on its newest
turns; the older ones are drawn above them right after, a few in each frame
(`shared/components/RestInSlices`, as in a long list of files), and what is on
screen stays where it is. A turn's outcome reads as the agent's closing
line (an alert when it failed); per-turn activity notices and look screenshots
stay inside the collapsed activity history.

A failed turn the server can retry offers **Try again**.

**Canvas undo and redo.** Cmd+Z and Cmd+Shift+Z apply to the user's own edits.
Agent writes update the shared document as they arrive. They preserve the user's
redo branch and stay outside canvas history throughout live delivery and replay,
including when a large edit arrives in parts. The same rule applies on device and
on the server. Canonical commits retain their author for activity and animation.
Every canvas undo and redo runs through `runCanvasHistory`: pending edits and
gestures settle, input freezes, history writes. Leaving a text is no step of its
own: the next Cmd+Z takes back what was typed last and opens the text again, and
only a text left empty is removed, as one step. A text without a character has
nothing to hold its style, so `emptyTextStyle` keeps the one it was typed in.
Undoing or redoing a move of `HISTORY_PREVIEW_MIN_MOVED` or more elements shows
them in place first (`pendingMovePreview` in `@repo/renderer`), because writing
that many blocks the canvas for longer than a frame.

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
  helper from the first editor view, even with the AI panel shut. A dashboard
  borrow alone starts no copy. Closing an unused view releases the document
  immediately. Its final helper close stays ordered ahead of the next mirror
  for that library and file. A panel hold, a document request or an incoming
  write commits that attachment to draining before local storage closes. A
  write cut short by a close stays in the helper's journal and comes with the
  next opening. Hosted files still need explicit demand. An unused copy says so
  when it opens or catches up (`unused`), so the helper neither continues nor
  ends a run because of it.
  The copy starts once the canvas has painted the file (`afterOpening`), so the
  picture never waits for it, with the AI panel showing too. What the panel or a
  connected agent reads by itself (the list of chats, a chat's events, the
  tools' description) leaves the copy to that moment (`whenReady`'s `mayWait`); a
  message or a tool call starts it at once. It is sent as the verified journal
  records the document was opened from with every update since
  (`WorkspaceDoc.takeOpeningRecords`), so the thread the editor needs never
  encodes a whole document for it.
  `localAgentDocumentBridge` keeps the mirror in sync: editor
  edits are merged (`Y.mergeUpdates`) into one push at a time. Agent writes
  carry their own origin so the bridge can skip echoing them. A two-way
  catch-up (`syncDocument`) closes gaps and
  never replaces the helper's replica. A tool call, a new chat and a message
  wait until the mirror is in sync.
- **Chats before the first copy.** What a chat already said is in the helper's
  journal, so a local file's chats, their events and attachments are read while
  the first copy is still on its way. `localAgentDocumentRequests` owns what each
  request waits for. Such a read carries `AGENT_HISTORY_HEADER`, and a helper that
  answers it confirms with the same header. An answer without it never reaches
  the panel: the read is sent again once the copy is there. A conversation is
  handed over when the copy has left this thread (`whenCopySent`), so drawing it
  delays neither the picture nor the copy. Every other request (Stop, Undo, a
  message) waits for the first copy, and a hosted file's requests all do.
- **Look and measured geometry.** The helper never imports the renderer; when
  the agent needs a `look` or the end-of-turn lint needs real text geometry, it
  sends the editor an `editor-request` on the document subscription and the
  editor answers (`features/agent/local/editor-requests`, registered with
  `ClientHost.localAgent.handleEditorRequests` while a local document is
  mirrored). Geometry is measured with the main canvas's text metrics over the
  editor's own font residency (`@repo/design-render`'s `measureSceneGeometry`).
  A file no canvas shows (one an MCP agent works on in the background) is
  measured by the host's `measureAgentGeometry` with no canvas metrics: the
  macOS geometry worker registers the scene's own resident faces, as a look's
  detached render does, so `read` and lint see the laid-out boxes a look draws.
  A look is a detached render (see "Rendering away from the canvas") of a scene
  that carries the component sets the roots' instances render, limited
  in device pixels rather than world units, so a tall page is drawn at a smaller
  scale instead of refused. The scene carries the program definitions it uses,
  drawn as an export draws them (time 0, no pointer); a definition the session
  refuses is answered in `programsNotDrawn`. The live canvas reports no refusal,
  so a look that uses programs is never taken from it. When the editor cannot
  answer (no canvas and no host geometry, the file closed, no handler), `look` fails `renderer-unavailable` and lint keeps
  the stated geometry and reports `geometry-unavailable`; the turn itself ends
  cleanly either way.
- **Failures** read as the panel's own copy: a helper that cannot take the
  document shows "Local AI is currently unavailable.", one too large for it
  "This file is too large for AI on this device." The composer offers no
  attachments on a local document; the device agent takes none yet.

## Rendering away from the canvas

`features/detached-render` draws a design in a render-core of its own, never the
canvas: an agent's `look` and an export of a node no canvas shows. Each is a job (`DetachedRenderJob`: a look request,
`op: 'render'`, or a `DesignExportJob`, `op: 'export'`) that carries its design
as `.crystal` text, so it runs unchanged wherever it runs.

- **One integration point.** `renderDetached(job, deps)` hands the job to the
  host's worker (`ClientHost.renderDetached`) when the host has one, and runs it
  on the editor's thread (`ClientHost.detachedRenderer`) when it has none or the
  worker reports the renderer unavailable. `editorDetachedRender` /
  `detachedRenderDeps` are the one place that reads those host capabilities, so
  a host that gains a worker (web, later) changes only what it installs. The
  editor lends the realm only resource bytes (`DetachedRenderEditorAccess`:
  resident font faces and image bytes).
- **One job runner.** `runDetachedRenderJob(job, realm)` lists every kind of
  job; the macOS worker (`apps/native`, `detached-render-worker/`) and the
  editor's thread both call it. It is published to hosts as
  `@repo/product/detached-render`.
- **One scene.** `scene/prepareDesignScene` is what every job draws from: the
  fonts and images the scene uses within the rasterizer's budget, the painted
  roots, a snapshot that keeps their page layout and component sources, and the
  programs it runs. A look then rasterizes it as one fitted picture
  (`SceneRasterizerV1.rasterize`); an export exports its one root as a file
  (`SceneRasterizerV1.exportFile`: PNG or JPG at the requested scale, or a
  vector PDF), framed at that scale and refused rather than shrunk when it does
  not fit.
- **Images in at the size the session takes.** `collectSceneImages` never
  leaves an image out for its size or format: one over the session's side
  (`CANDIDATE_RENDER_LIMITS.maxDimension`), its share of the session's pixels
  (`maxPixels`, shared evenly by pixel count) or of the input bytes, or a GIF,
  is converted in the background to fit (`convertImage` with an `ImageFit`).
  A tiled use of a smaller image gets a tile scale that keeps its period
  (`keepTilePeriods`). Only an unreadable image, or one past the resource
  count, is reported missing.

## MCP tools the editor runs itself

An external agent connected over MCP (Codex, Claude Code, Cursor) reaches
Crystal through `features/mcp-host`. The app holds one host on the relay for as
long as the user is signed in (`McpAppHost`, mounted above the routes, owning
the connection through `createMcpHostOwner`): an open editor contributes its
file and its own tools to it (`McpWorkspaceAttachment`). The host is admitted
for the account's library, never a file, so a file opening or closing only
changes where a call without `fileId` goes (`McpHostRun.adopt`): the relay
connection, agents' sessions and calls in flight carry on, and the relay is
told the tools changed. The owner has no lifetime of its own: a session runs
exactly while a library or a file is provided, and `close()` ends it without
retiring the owner, so React mounting the effects again (StrictMode in every
dev build and in the DOM tests) leaves one live session. A file admitted otherwise (hosted) gets a host of its
own in place of the library's; two hosts never compete for the relay.

**Files with no file open.** Where the account's library is local and the host
runs the on-device agent (macOS), the host serves the library itself
(`mcpLibraryHost`, `withMcpFiles`), on the dashboard as in the editor:

- `list_files` answers the library's files (drafts and project files, never the
  trash), newest first, with `id`, `name`, `updatedAt` and whether the file is
  the one open; `create_file` (`name`) makes an empty file in the drafts and
  answers its `fileId`. The file appears in the file list like any other and is
  not opened. A file the agent creates or writes (below) is the user's own work
  on it: it counts as their visit, so it joins their Recents, newest first. No tool deletes a file.
- Every document tool takes an optional `fileId`. Without it a call means the
  file open in Crystal, exactly as before (the open editor's port receives the
  same name and arguments); with the open file's id it goes there too. Any
  other id runs in the background (`backgroundMcpFiles`): the file is borrowed
  from the library through the document service (the same pooled document an
  editor would hold, so a file the user has open shows the edits live),
  mirrored into the helper while borrowed (`localAgentDocuments.retainEditor`),
  and its tools run with no page and no selection, in a tool session of their
  own per connection and file. Nothing in the background opens the file, shows
  a page, moves a camera or changes the selection; a tool that would default to
  the page the user is on uses the file's first page. Up to four idle files stay
  borrowed between calls. They belong to the library (`createMcpLibrary`), not
  to a host session, so a file opening or closing never gives them back. A
  write there moves the file's modified time (`WorkspaceCatalog.markEdited`,
  which the local catalog has), so `list_files` shows it first. `navigate`, `comments`, `code_project` and `browser`
  work only on the open file. `guide` reads only reference text: with no file
  open and no `fileId` it answers through a blank document, like the catalog
  below, opening none of the user's files.
- With no file open the catalog is the document tools' last description (kept
  for the signed-in session), else one the helper describes through a blank
  document that exists only for that question (no user file is opened); it
  lists `export` and the file tools but none of the open-file-only tools. The
  instructions gain a Files section (`FILE_TOOLS_INSTRUCTIONS`).

A hosted library (Pro) and the web keep the open-file host alone: with no file
open there is no host.

**While Crystal is out of sight.** `shared/agent-work` owns "an agent is using
Crystal": every MCP call for as long as it runs, and every live event of an
in-app agent's turn. While that lasts, and for 90 seconds after, it holds
`ClientHost.holdBackgroundWork`, so a covered or hidden window answers agents at
full speed. A connected but silent agent, or a turn waiting for the user's
answer, does not count: a hidden Crystal then saves energy as before.

Most tools are the document tools
the server or the on-device helper executes; `McpWorkspaceAttachment` adds the
ones only the open editor can answer (`createEditorMcpTools`), each appended to
the catalog and answering its own calls (`withEditorMcpTools`). A tool whose
capability this host lacks is left out of the catalog rather than refused.

- `export`: Crystal's own export (`produceExport`, the export panel's
  pipeline) as PNG, JPG, SVG or PDF, of any node of the document whatever the
  user is looking at. A node on the page the canvas shows exports from what it
  draws; any other is exported from its own page (`produceExport`'s `page`
  target: SVG serializes that page's graph, the other formats are a detached
  render). Every format comes back the same way: the relay keeps the file and
  answers its path and a resource link (`apps/mcp` file resources), and a PNG/JPG
  also comes back as an image the model sees. One call carries up to
  `EXPORT_TOOL_LIMITS.maxTotalBytes` (what fits the relay's body), a viewable
  image at most `maxImageBytes`; `destination: "save"` hands the files to the
  save flow instead. It writes nothing to the document and changes no view.
- `navigate`: show a page, select nodes, and frame nodes, the selection or the
  page; it answers the page, the selection and the visible world rectangle.
- `comments`: list, read, reply to, resolve and reopen comment threads through
  the document's `CommentStore`, under its write guard. A connection may edit
  or delete only the messages it wrote itself. Off on the compact store.

`navigate` drives the canvas, so a document open without one offers `export`
and `comments` only; it is the one tool that changes what the user sees, and
only when an agent is asked to show something. The input contracts live in
`@repo/api-contracts` (`mcp-host/editor-tools`).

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
invitation they opened). The surface wears the editor's clothes (its frame, a titlebar whose tabs
are the steps, the Tasks card where Layers sits, with Layers' own rows (`PANEL_CARD_ROW_CLASS`), a
canvas, and a tools row cut down to Move and **Skip questions**) with no document behind any of it.
The canvas pans and zooms like a canvas (scroll, pinch, drag the background) within bounds
(`shared/pan-zoom`), so the questions can never be lost. A list that scrolls on it is a
`CanvasScrollList`. Under the canvas's transform WebKit would draw the whole step as a picture at
100% and stretch it, and all its text would go soft, as it still does on the manual setup page when
a box there scrolls. Number keys pick an answer and Enter continues. A step opens with
`StartScreenHeader`, the header of the account screens (`AuthScreenFrame`): the shaded mark, the
title and one line of help.

The questions are the shared contract's steps (`getOnboardingSteps`: role, then where the user
found Crystal); copy and icons live in `onboarding.definition.ts`. Where the host can sign in device
agents, a **Connect agents** step follows, built on the same preparation and connection hooks as
Settings → Agents → Integrated agents. Answers stay in the local draft until one completion write at the end of the
flow. The tools row skips a whole run of steps at once: **Skip questions**, then **Skip agents**,
then **Skip**. The devtools Onboarding tab replays it on an account that already finished it.

**Usage data**, a new account's last step, asks for the same consent as Settings → Privacy
(`answerShareUsage`); nothing optional is collected before it is answered.

**The device setup** comes after the questions, once per device rather than per account
(`features/onboarding/device`): **Connect agents**, then **Connect MCP**. It needs the host's
`ClientHost.mcp.clientSetup` (the macOS app); its choice is the device's, so a second account on
the same Mac never sees it, and a device that has not chosen yet (an existing user's, a new Mac)
gets the same two steps on their own after sign-in, on the same surface (**Skip agents** in the
tools row). The step looks for the agent apps on the Mac (Claude Code, Codex, Grok Build (formerly Cursor), Claude, VS
Code, Gemini CLI, Windsurf, Antigravity, Kiro, Copilot CLI, Cline, opencode, Mistral Vibe, Muse Code, Grok Build CLI, Qwen Code, Zed)
while a highlight sweeps their rows, ticks every app Crystal can add
itself to and adds itself on one click (**Add to N apps**); apps known to share a client's settings
are named on its row, and an app holding someone else's `crystal` server,
or a configuration Crystal cannot read, is shown but never ticked. The list scrolls past a
bounded height. The apps are looked for as soon as the setup is ahead (while the account's questions
are answered), so the step opens on them and looks again quietly. With no agent app on the Mac the
step says so, offers **Look again**, and its
main action is **Set up manually**. Its icon rail shares layout and keyboard navigation with
the model picker. Each app shows a copyable command or configuration entry.
**Other** shows a generic HTTP entry and a note about differences between clients
(`agent-apps/manualInstructions.ts`). Leaving without a choice records **later**;
any choice ends the setup on the device. Nothing is added to an agent app unasked. The devtools
Onboarding tab's **Show setup** runs it again on a device that already chose.

Settings → Agents lists the integrated agents already on this device and the external apps with
a Crystal connection or a connection that needs attention. Their add dialogs are searchable and
lead with popular agents. An integrated agent's **Disable** action removes it from model choices
and prevents new messages to it from this Crystal installation until it is enabled again.
For external apps, **Add** configures one connection. **Set up manually** beside the add
button opens the same picker as onboarding. A row opens only that app's instructions,
using its command or the example from the native configuration writer. Connected rows
omit the manual action. App names, marks, instructions and discovery are shared with
onboarding (`features/agent-apps`).

## The tour comes after the onboarding

The tour points at the product's own UI, one coach mark at a time, once the onboarding is done
(`features/tour`, mounted beside `AppUpdateNotice`). What it shows lives in the client
(`definitions/`): the **intro**, release 1 of the `main` track, and **announcements**, releases
2 and up. The server only keeps, per account and track, the newest release seen
(`tour.get` / `tour.markSeen`, which never lowers it); Free reaches both like the onboarding.

`selectTour` decides: an account with nothing seen meets the intro, and finishing it records the
newest release, since the intro already shows everything; an account past it meets only the
newest release it has not seen and can use. Steps (and whole releases) the account cannot use,
by edition capability or this device's agent, are left out, and a tour left without a step
never runs, so it is never recorded. Accounts that predate the tour were moved past its intro.

A step points at a selector, so it can reuse what the UI already names (a role, an
`aria-label`, an `id`), and shows only while that element is on screen and the user is not
pressing a pointer, editing text or in a modal or menu (`OPEN_OVERLAY_SELECTOR`); an agent at
work does not hold it. An action step has `useDone` instead of Next: it moves on once that is
true, also when it already is as the step comes up. Only the coach mark's own buttons end a
step; skipping counts as seen. Without the server's answer nothing runs, and a tour ended in
this session stays ended even if recording it failed. The devtools Tour tab replays any release
locally, without writing.

## The Performance project (local development)

Every account on a local dev stack finds the bench stress scenes as ordinary
workspaces in a **Performance** project, and the devtools Performance tab opens
them by their workspace route. `features/editor/bench/workspaces` names the
scenes and their identities (a prefix plus the account id, shared with the
server through the manifest) and builds each scene's document template;
`scripts/build-bench-workspaces.ts` writes the templates for the dev launchers,
cached by a digest of the scene sources. The local server stores them as each
account's documents (see the server README). The largest, `modern-100k`
(~136 MiB), fits the server's default document limit of 255 MiB, which the dev
stack keeps. The client's inbound document bounds are a ceiling above any limit
a server can be configured with; the server's configured limit, which the client
reads from `/rpc/uploads/capabilities` before uploading, is the one enforced.

## Where a canvas opens

`core/stores/viewport` owns each canvas's camera and rounds it: whole device
pixels at rest, exact while a zoom runs, with the exact camera kept inside so
that many small scrolls add up. A caller that moves the camera relative to where
it is passes `setViewport` a function; reading `x` and `y` back and adding to
them would build on the rounded ones. A plugin that reads and writes in turn gets
the exact camera (`getNavigationCamera`). When the window moves to a display of
another density, `refreshViewportDensity` puts a still camera on its pixels; a
running zoom or animation goes on and rests on them when it ends.

Main remembers a camera per page: leaving a page keeps where it was, and
showing it again goes back there (`core/workspace/mainPageCameras`), across
reloads through the editor space's saved state. A file always opens on its
first page, through the camera this device last showed it with; which page
was shown last is not carried over (`mainOpeningPageId` in
`core/workspace/mainOpening`, which the canvas, the tab strip and the loading
picture all open by). A page this device has never
shown opens framed on its content at no
more than 100%, or with the origin in the middle on an empty page
(`operations/viewport/frameOpeningView`). The editor space writes Main's
views at once, but a moving camera only once it has been still for a second,
and at once when the window hides or closes, so saving never costs a frame. A
camera from before the canvas is measured is never saved.

## Editor code at startup

The web entry statically imports the layout so a direct document link fetches it alongside the shell. Native Home warms the layout in parts after its first paint opportunity. Hover, focus or press requests the complete module at once. The editor route starts acquiring it alongside the document, even when Home never mounted. The acquisition publishes through `editorEntry.tauri.tsx` without suspending a ready document. Both waits use the existing opening surface and editor error boundary.

## Opening a file shows its last picture first

Loading a large document (Yjs apply, scene projection, the first bulk delta)
holds the main thread for seconds. `core/render-mirror` keeps, per account
and device, the scene mirror the main canvas last showed of each recently
opened file (IndexedDB `crystal-scene-mirrors`, the 6 most recent, account
scoped like document images): the main canvas's host is wrapped by
`recordSceneMirror`, and `persistSceneMirror` saves the recording 4 s after it
stops changing, never while a preview is drawn over the file
(`core/workspace/showsLocalPreview`; geometry the canvas derives privately to
draw the file, as it does for an agent's content, is not a preview), together
with its page and the canvas's box in the window. Only the page the file opens
on is kept, since no other picture would be shown, and it records whether that
was the file's first page: opening shows the picture before the document can
name its first page, so a picture not kept as the first page (one an older
build kept of the page shown last) is not shown. Once the document names the
page Main opens on, a picture of any other page (pages reordered elsewhere
since) is taken away (`confirmSceneMirrorPage`). The picture keeps no camera
of its own: it is shown through the camera Main will open that page with
(`resolveMainOpening` over the editor space's saved view, the same rule the
canvas opens by), and not at all when there is none.
Beside the recording, a host that can read its own screen (`readScreenStill`)
keeps a still: `persistSceneStill` asks for the canvas in at most 384 px two
seconds after the scene and the camera come to rest, of the opening page only,
and never on leaving. The next change of the document on any page, or of what
that page draws, takes it away, so none is of an older design than this device
last had open. Opening through a camera the still covers, enlarged at most
twice, paints it at once
(`sceneMirrorPreview`): no renderer is loaded, so the document's bytes never wait
for one on the thread they share. The placeholder's blur hides everything finer
than the still. Without a fitting still the recording is drawn as described next.
Opening the file again, the canvas
placeholder (the loading surface's and the mounted editor's, one canvas moved
between them) replays it into a standalone WebGL/WASM render-core
(`loadSceneMirrorViewer`, even on native) and draws it completely within
600 ms. A local file's document loads meanwhile, from the moment its lease is
granted. A hosted one gives that frame one browser paint opportunity
(`sceneMirrorHeadStart`, at most 1.5 s) before it starts loading. With no
camera to show the picture through, its store is not read. The picture
is released once the editor's own canvas has painted. From that moment, or once
the opening is given up and no placeholder holds the picture, no new work starts
for it: no read, renderer, replay or redraw. A read or a replay already under
way runs to its end, and its result is dropped. A file opened again while its
earlier attempt still closes keeps its picture. Once Main has restored its
camera, the picture moves with it: a pan or a zoom transforms the pixels already
drawn, and only a resize draws them again. Behind it, the box is painted in the
canvas colour the picture was drawn on, kept with it, so what a pan uncovers and
the soft edges of the blur look like that page's canvas. It is a picture: no
input reaches it, and a file changed elsewhere since shows its older state until
the document arrives.

On native, the placeholder of a local file also starts what any file needs
before its first frame and no document decides: the bundled fonts and the
compiled text measurement module (`renderer.prepareTextMeasurement`). It does so
with no picture to show too. Nothing of it is kept per file, the canvas still
awaits both itself, and one that fails is started again there.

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
by. The renderer, previews, `.crystal` export, the clipboard and the
fill thumbnail read through `loadImage`; an image node, however its picture
arrived, points at its key rather than carrying a `data:` URL. Known gaps: the device copy is
never evicted, and an image whose outbox enqueue fails stays on this device only
(reported in the console, not to the user).

## Pages

The titlebar strip lists the document's pages, followed by **New page**
(`core/editor-tabs/editorTabs.ts`). Clicking a page shows it on Main. Tabs and
views saved by 1.0.0, which may name browser tabs, splits and side panes, are
read through `compatibility/editor-tabs` and `compatibility/editor-space`: their
pages and Main's views are kept, the rest is dropped, and what this client writes
stays readable by 1.0.0.

Page pictures an earlier release stored for a local file are removed when the
file opens (`workspace-catalog/compatibility/page-previews`), so none outlives
its page.

**The titlebar** stands on the shell, above the container. The chats the reader
has opened are tabs over the chat (`TopBarChats`), the pages tabs over the canvas
(`TopBarPages`), each strip starting where its column does; **Components** and
**Tokens** (`TopBarFilePanels`) end it, each opening its panel as a column right
of the canvas (`FilePanelColumn`). A tab is as wide as its name, the open one a
white pill with the strip's only close or options control, and a strip out of
room scrolls and fades at its ends (`shared/scroll/connectScrollFade`).

**The container.** The chat and the canvas are one surface on the shell
(`AppShell.WorkSurfaceFrame`): rounded at its four corners, with the same gutter
(`WORK_SURFACE_GUTTER`) at its right and below it. The canvas is a full-window
layer underneath, so the frame paints the shell over it. Inside, a hairline
divides the header from the canvas and the chat from the canvas; panels float
over the canvas instead (`RIGHT_PANEL_OFFSET`).

**The header** (`templates/primary/PageHeader`) is a row over the canvas with
what the container shows (**Canvas**, the selected layer, the browser tabs), the
live mode switch and the zoom, as tall as the chat's title row beside it
(`WORK_SURFACE_HEADER_HEIGHT`), so the two lines under them meet. It is hidden by
default: an arrow at the canvas's top edge, the open page's tab options and the
Canvas card show it, and the arrow in its middle hides it again. The choice is
kept on the device (`core/stores/editorChrome`, read through
`core/hooks/useEditorChrome`). While it is hidden the canvas fills the container
(`usePageHeader().paneInsets`). A header holding browser tabs cannot be hidden.

**The Projects sidebar** (`templates/primary/projects-sidebar`) stands on the
shell left of the container, as tall as the window: Home, New chat and a search
over files and chats, then the open file with its chats (or the agent at work in
one), the other files opened lately, and the account at its foot with the button
that folds the sidebar to a column of icons. Its parts are the dashboard's too
(`shared/app-shell/sidebar`). **File options** at the end of the open file's row
hold its pages, its name and its export. A double-click on a file's or a chat's
name edits it in its row, and on a chat's tab in the tab. A chat is called by its
first message until it is given a name, which is kept on the device
(`features/agent/application/agentChatNames.ts`). A file that is still opening shows the
same sidebar without the open file's contents. Rows under "Projects" are files:
a chat belongs to a file, not to a catalog project.

**The cards over the canvas** share one look (`shared/app-shell/panelCard`,
`FloatingContainer`'s `panel` tone): a 28px heading, arrows at its end on what
opens and closes, and space rather than lines between their rows. A closed card
is as wide as its name. **Layers** stands at the left. At the right
(`CanvasColumn`):

- **Canvas** (`CanvasCard`), while nothing is selected: the header, the canvas color and, while
  the header is hidden, the live mode and the zoom.
- The inspector (`InspectorColumn`), while something is: one card, as tall as the
  reader gave it. What runs past its end fades over an arrow that opens it whole.

**Browser tabs.** Where the host can show a live page
(`ClientHost.browser.createSession`, the macOS app), the plus in the header
opens a **Browser** tab beside the canvas (`core/browser/browserTabs`,
`ui/editor/components/browser`). A web link pressed in the editor opens there
too, and in the system browser with Cmd (`core/browser/editorLinkNavigation`). A
tab on screen covers the canvas and is the editor space's focused view, so canvas
shortcuts leave it alone. The page is a native view that no CSS can clip or
cover, so `useBrowserSurface` hands the host its box, the container's corners it
reaches and the holes the editor's overlays cut in it. Tabs belong to the open
file, keep their page loaded while out of sight, and are not saved: a reload
closes them.

## Home appears whole

Home of a library on this device is drawn once, with its names and pictures.
`useHomePreparation` reads its lists before `WorkspaceCatalogProvider` publishes the catalog, and
reads and decodes the pictures of its one row before
`WorkspacePreviewRuntimeProvider` publishes the runtime. Neither fails the start: a list or a
picture that cannot be read is left to its own place on Home. Both come from storage, which can be
slow or stuck, so Home waits 300 ms at most for its lists and then for its pictures (a row takes
about 40), and leaves a late one to its own place. A hosted catalog answers over the network, so its
Home shows what is loading, and a start straight into a file prepares nothing. A new list on Home
belongs there too.

## The dashboard stands in the editor's frame

Home, the file lists and Settings use the editor's shell, sidebar and container
(`features/workspace-dashboard/shell`), so nothing moves between Home and a file.
The sidebar is the editor's Projects sidebar with the dashboard's rows in it
(`shared/app-shell/sidebar`): Home, Recents and Drafts, then Search and New file, then the
projects, and the account at its foot, whose menu opens Settings; it does not fold. The
titlebar holds the page's actions (`WindowBar`), ending on **New file**, and a file list or a
project names itself there as a tab. A file's card has the prompt's shape
(`shared/app-shell/workSurfaceCard`): its preview is the white card, and the tray's
strip carries its name and when it was last open.

The greeting under the mark changes its phrase only while the window is in front, so an open Home
costs nothing beside another app.

A dialog that asks for something and does it (a name, a place, an address) is a
`DashboardFormDialog` (`shared/app-shell/dashboard-dialog`), in the same shape: what is asked on
the white card, Cancel and the confirming action on the tray. One that only shows something is a
`DashboardDialog`, closed by its cross. Their titles read as the sidebar's rows do.

## File exchange

`features/crystal-file` moves a design in and out as a `.crystal` file. Every
FORMAT step is `@repo/crystal-format`'s; saving the file (`saveFile`) and
registering the new workspace (`registerImportedWorkspace`) are this
package's. Export (`Export .crystal` in the editor's workspace menu and on a
dashboard card) is `packCrystalFile` → `saveFile`: the document is read and
printed on the editor's thread (`bundleWorkspaceDocument`), then hashed and
zipped in the background. Dashboard exports borrow an explicit `WorkspaceRef` through the
application document service, verify hosted export access, and drain the
native persistence barrier before capturing bytes. Hosted acquisition waits
for authenticated authority; the helper never guesses a document store from
an ID.

**Importing a file into a new one.** Every importer (a web page, `.fig`,
`.penpot`, `.crystal`, HTML, Paper) runs through one path (`features/import-jobs`,
`startImportJob`): it creates the file, starts its job, reports a failure once
as a closed code and keeps the file for a retry; an importer brings only how
it fills the file. A foreign format is a small spec (`convertedFileImport`):
convert the input to the source IR, then `finalizeSourceImport` it into the
file's untouched pages; `.crystal` is the same path with no conversion (its
own patch write), and a web page fills a frame holding its place on the canvas
instead of the loading surface. For a file (the Import menu, or a `.crystal`
dropped on a file list) a file over the format's size limit is refused
before anything exists; otherwise the new file is created empty and opened at
once (`useNewFileImport`: after the pick the menu shows nothing more, and a
failure before the file opens is the same toast), and a job (`importJobs`)
reads the input in the background and writes it in. The file's route shows its ordinary loading surface (`ImportJobGate`)
from the start until the content is in; the gate sits inside the document
runtime, so the editor's own open and connection states replace it, and a
failed open releases it. There is no canvas placeholder and
no warnings step: warnings are counted (`import.warning`), never shown. A
failure keeps the file, opens it, and shows only a toast with its retry
(`ImportJobNotice`), which runs the import again with the same input held in
memory. The toast says why where the error carries copy for the user
(`describeFailure`), and `Import failed` otherwise; the reason goes to `import.failed` as a closed code with the
format as its source. A refused design (unreadable, no pages) is such a
failure: like a page the capture could not load, it is known only once the
input is read, after the file exists. The job ends with the account, the
hosted scope or the file's deletion (`importIntoNewFile`). A file the server
created whose setup then failed is opened and filled the same way, a web page's
too (`registerFileForJob`).

`.crystal` reading runs `unpack` and a strict `parse` in the background,
refuses a design with no pages, plans the absent images (`planAssetRestore`)
and diffs the design from an empty document; the job writes it with
`applyAssetRestore` and one
`applyPatch(rebaseOntoFreshDocument(patch, fromWorkspace(doc)))` while the
file is as it was created. Once anyone has changed it (an edit made before
the job opened it, or before a retry) it writes `rebaseAlongside` instead,
keeping whatever the file holds and dropping only the pages it was created
with that are still empty and untouched; a write that landed is never
repeated: when saving it then fails, the retry only saves the file again and
hands it to the editor, and that failure is not an `import.failed`. What the
workspace could not take is counted, not thrown: each `ApplyRejection` is an
`Import` warning, and the fractional `x y w h` values the engine will round to
whole pixels on write (types where `shouldWriteExactTransformByType` holds are
exempt) are one `Geometry` warning. Duplicate and the prepared benchmarks copy
through `createWorkspaceFromCrystalFile` instead: the container is read first,
so a refused one creates nothing, and the file is handed out complete.

Figma keeps the copies of library components a file uses on a canvas flagged
`internalOnly`, which its UI never shows. `.fig` import puts that canvas's
components on the document's library page (see `@repo/workspace`, Page roles)
and leaves out its other roots (brushes, style samples), counted as one warning;
a canvas with no components adds no page. Every place a user sees, picks, opens
or counts pages reads `getUserPages()`, so the library page is never a tab, a
pages-panel row, a preview or an active page. Its components are listed in the
components panel and insertable, but offer no Go to main component, and zooming
to a node on it does not navigate.

An instance in a `.fig` file stays an instance, and what the designer changed
in it becomes its overrides (`figma-import/convertInstanceOverrides`). It is
written out as plain layers only where the engine could not draw the same
thing; `figma-import/keptInstances` is the one place that decides it and lists
the reasons. Both take their values from `figma-import/figmaComponents`, which
also applies the factor of Figma's Scale tool.

`.fig` and `.penpot` write into the untouched pages only, adding their own
pages beside any page the user already worked on. A `.penpot` archive is
parsed in the background and converted on the editor's thread inside the job
(its text is measured with a DOM canvas); the file is named after the archive.

**HTML and tools whose designs are HTML** (`features/html-import`). One path
imports them all: `convertDesign` takes an `HtmlDesign`, measures it
in a sandboxed frame (`@repo/web-capture/hosts/iframe`), and converts it with
the task a captured web page uses. That is all a tool brings: HTML, the one element
that is the design (or none for a page) and what reading it had to drop. A file is
read by `importHtmlDesign` (`readHtmlText`, in the encoding the page says), a paste by
`recognizeDesign`. Nothing of the input ever runs. Paper has no file: whole files come from a connected account (below), and
what Paper copies is pasted on the canvas. Copy (⌘C) carries the layers themselves, with their names, their
tokens' values and their components' source (`paperClipboard`, an undocumented
format: whatever is not recognised is left out, never refused).
`paperClipboardToHtml` writes each layer as the element Paper exports for it.
WebKit removes that data from a page's paste, so the macOS app reads it through
`ClientHost.files.readClipboardHtml`, only while handling the paste. React code copied
in Paper stays text. Components are drawn
with `evaluateJsx`, an interpreter with no access to anything outside the
design, so each instance is drawn with its own props; what it cannot answer is
left out and reported. `drawPaperShader`
turns a shader into a fill program with its settings as inputs: Paper's own
package works out the uniforms, and `shaders/glslToSksl` converts any GLSL
shader by the rules of the two languages, never by its name. A shader over a
picture is an effect program on a layer with that picture; for one that prepares
its picture first (Heatmap, Liquid Metal, Gem Smoke), `drawPaperShaders` has Paper's
package prepare it and the layer holds the result, stretched, which only the shader
places. Any other picture stands where the shader has it (`PicturePlacement`). A
picture that cannot be read leaves the shader out. A shader's random grain is of the same kind as Paper's, not the same pixels.
`HtmlDesign.programs` carries the shaders past the capture
(`withDesignPrograms`). `HtmlDesign.tokens` does the same for tokens
(`withDesignTokens`): the CSS uses them as custom properties, they land as one
token set, and a layer's property is bound to a token only where it holds the
token's value, so what Crystal draws another way stays a plain value. Text whose font the document does not bring is measured in the
catalog family Crystal then draws it in (`loadCatalogFonts`), or its boxes would
come out the wrong width. A picture on a relative path, or whose server allows no other
origin, cannot be read and is imported without its pixels.

**A connected Paper account** (`paper/importPaperFile`, `features/design-connections`).
The user signs in at Paper in their browser; the server keeps the tokens and reads
the files (`designConnections` in `@repo/api-contracts`), and the client only
ever holds the one-time code of the attempt it started. The row opens
Paper's sign-in at once, and the window to pick files once an account is
connected, or when that failed (one file imported opens, several only join Recents); **Change account** there asks Paper for its sign-in again and replaces
the connection when it ends. A sign-in outlives the menu it was started from. A
server without connections, or one out of reach, has no row. Paper counts what an
account reads, so a file is read frame by frame and what was read is kept for
a retry. On Paper's free plan, whose limit is small, Import first asks whether to spend the
calls it takes (`useSpendPaperCalls`): it opens up to ten files to count their frames, and
the import goes on from what that read. With no calls left the window says so, or the import
is refused and leaves no empty file: its file is made once Paper gave the first frame. The account's limit ends the reading, and the part read by then is
imported with a notice; a file the account may not edit, or an ended
connection, fails the import. Each frame is converted on its own
(`paperFrameToHtml`) and stands where it stood (`joinDesigns`).

**Figma by link** (`figma-import/importFigmaLink`). Where the server can connect Figma
accounts, a **Figma** row below **Paper** replaces the **.fig file** one. Its window takes
links, because Figma lists an account's files to no public app, or a `.fig` file, which
needs no account. Without one, importing links opens Figma's sign-in and goes on by itself
after it. A link is asked where it
leads before anything is imported, which spends none of the account's file
reads; the file itself is read once and kept for a retry, and only the pictures
it uses are fetched. `link/figmaFileToParsedFig` reads Figma's API answer as
what `parseFigFile` answers for a `.fig`, so both share every conversion rule.
The API gives outlines instead of vector networks and no point count of stars
and polygons, which come in as paths; a vector whose regions have fills of their
own comes in as a frame of paths. Variables are not read. A field the reader does
not know is counted by its name (`link/unreadFields`), so what Figma adds later is too. Masks come in as
ordinary layers, from both. Without Figma set up on the server there is only the
`.fig` row.

**What an importer does not support never stops an import.** The layer comes in
without it, or as plain layers where they stood, and the loss is an `ImportWarning`:
counted by kind (`import.warning`), never shown. The same holds for a pasted design.

**Pasting a design onto the canvas.** `editor/core/operations/recognizePastedDesign`
knows layers copied in Figma or in Paper and HTML written as code, a whole page or a piece
of one; everything else (words of a web page, SVG, React code) stays an ordinary paste. Each answers a
`PastedDesign` (`import-jobs/core/pastedDesign`): its name and size, and the
conversion after. What a paste is must be known without reading the design or starting a
worker: every later edit of the file waits for that answer. A copy from Figma says its name and
size a moment later (`lead`). `editor/core/operations/pasteDesign` holds
the place with a frame around the middle of the view (`holdImportPlace`), which takes them
when they come, and
lands the design there with its own names, shaders and tokens, as one undo step. Deleting
the frame, or leaving the file, gives it up.

**Layers copied in Figma** (`figma-import/clipboard`). The copy is a small `.fig`
archive in the clipboard's HTML, an undocumented format, so a paste needs no account
and shares every conversion rule with the file. Its pictures are addresses Figma keeps
for some days: only Figma's own are asked, and one that does not answer is left out. The
copy carries no flattened outlines, so a shape is drawn from what it was made of:
`vectorNetwork` for a vector, `arcSubPaths` for a pie or a ring, and its layers for a
boolean (`combineShapes` in `@repo/engine/paths`). An instance stays one when its
component is copied with it and the engine can show the same (`keptInstances`, the
file's rule too). Any other lands as plain layers showing its own property values,
slots, overrides, swaps and scale (`writeOutInstance`). Where the layers of a resized one
went is not in the copy either: `layOutCopies` places them by their constraints, as Figma
does.

Known gaps. FONTS: `restoreAssets` registers a bundle's fonts, but the editor
loads fonts by family from its cache / CDN and the product never calls
`addFont`, so a bundle carries zero fonts in practice. NATIVE DROP is not
supported: the native host has no read-by-path capability, so the Tauri app
imports through the button only.

## Background tasks

Large pure data transforms run off the editor's thread, so the canvas keeps
its frames while they work. `shared/background` owns the mechanism:

- A task is one module: `defineBackgroundTask({ name, run(input, { signal,
emit }) })`, listed in `backgroundTaskRegistry.ts`. Input and output are
  structured-clone data; buffers named in `transfer` move both ways. A task
  touches no document, scene, store or DOM: whatever cannot be cloned (a text
  body's `Y.XmlFragment`) is encoded by the task and decoded by its caller.
  A large result can go ahead in parts (`emit`), each read by the editor in a
  task of its own.
- `runBackgroundTask(task, input, { signal, transfer, onPart })` runs it in
  ONE shared worker, started on first use and stopped 30 s after its last run
  (right after it once the worker was given a whole document to read), at once
  when its last pending run is cancelled, or when it crashes (every pending run
  then rejects with `BackgroundWorkerCrashed`). Without `Worker`
  (tests), or when the caller is itself on a worker (the macOS detached render
  worker), the task runs on the calling thread. The worker loads from a module URL
  on web and a Blob in the app. It sets its own id generator, so ids it mints
  never repeat the editor's.
- An RPC call can take its answer undecoded (`callForRawResponseBody`, wired
  into every RPC link): auth, headers and typed errors are unchanged, and the
  bytes are decoded in the background (`decodeRpcResponseBody`).

The importers use it:

- **Web pages** (`web-import/convert-captured-page`): the server's capture
  answer, or a device's own unchecked capture (Import from web, the
  on-device agent's page capture), is
  checked against the layer-tree contract, converted to the source IR and,
  for a browser capture, renamed and validated there.
- **Figma**: a `.fig` file (`figma-import/convert-fig-file`), a file read by its
  link (`convert-figma-link`) and copied layers (`convert-figma-clipboard`) share one
  conversion (`convertParsedFig`, run by `runFigConversion`): parse, tree, component
  library and source IR. A `.fig` file's size limit is checked before the file is
  created. Two smaller tasks go first: which pictures a linked file uses
  (`figma-picture-refs`) and what copied layers are led by (`figma-clipboard-lead`).
- **`.crystal`** (`crystal-file/prepare-import`): see File exchange. Writing
  one uses it too (`crystal-file/pack`).
- **`.penpot`** (`penpot-import/parse-penpot-file`): the archive parse only;
  the conversion measures text with a DOM canvas and stays on the editor's
  thread.

A source IR comes back with its nodes in parts (`shared/background/sourceIRParts`)
and its text bodies are rebuilt in frame-sized slices; a `.crystal` patch comes
back in parts too. An importer's own error is answered as its code and message
and rebuilt on the editor's side, so its user copy is unchanged.

## An import holding its place

Import from web opens at once: a frame
holds the page's place on the canvas (`core/operations/landing/holdImportPlace`,
over the workspace's `beginPlaceholderImport`), named after the page's host,
while the page is converted in the background, written hidden in slices, prepared off screen and
revealed in one frame where the frame then is. The frame is never in undo
history: undo while the page loads works on the user's own actions, and only
the revealed page becomes one undo step (deleting the frame cancels the import).
When the canvas stops preparing it (the user switched page), what was written
is hidden in the document and the rest is written hidden until the reveal.

`ImportSkeletonOverlay` draws a loading veil over every such frame through
render-core's animation layer, so it repaints no tile (`importSkeletonClip`):

- **Tiles.** The frame fills in a grid of nearly square tiles of about
  150 world units, the way the canvas bakes its own, so tiles look alike on
  every frame; only a frame that would need more than 240 of them gets
  proportionally larger ones (render-core draws at most 256 primitives per
  clip). Each frame's grid follows its own size, so the overlay builds the
  clips of the frames shown and acquires them only once a frame needs one.
  The tiles light in rings shaped like the frame, so the fill meets all four
  edges together; each ring starts 390 ms after the one inside it, so the
  wave moves at the same pace on every frame. Within a ring the tiles start
  one after another, evenly spaced over up to a further 1.21 s (less in the
  inner rings) in a fixed shuffled order. Each tile only fades (in over
  350 ms, held until 0.52 s, out over 0.86 s) and is never resized. A new wave
  leaves the middle every 2.25 s, before the last one reaches the edges, so
  the middle never sits empty for long; at most half of all tiles, and of the
  edge tiles, are lit at once, like the agent's loader. There is no first
  pass: from its first frame the veil shows this steady pattern over the whole
  frame, rather than an empty frame filling in ring by ring.
- **Colours.** The tiles' tint is translucent, so it sits on any canvas
  colour: on a light canvas (relative luminance above 0.18) `#0F1320` at 9 %,
  on a dark one white at 10 %. A change of theme or page background draws
  the veil anew in the new tone.
- **Hand-off.** Once a frame goes (its content revealed in its place, or the
  import given up) its veil fades out over 320 ms (ease-out cubic) where it
  was, over the content showing beneath it.
- **Reduced motion.** Every tile in place, still, and no fade-out.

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

## Comments

`features/comments` pins comment threads on the canvas; they are stored in the
document (`doc.comments`, see the `@repo/workspace` README), so they work the
same on local and hosted files and sync with the document. With the Comment
tool (`C`) a click opens a composer where it landed (nothing is stored until
it is posted), anchored to the topmost element under the click (a layer inside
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

## Program knobs

A fill or effect that runs a program shows as one row in the Fill and Effects
sections: the program's name, the usual eye and minus, and a chevron that
expands its knobs, one control per input of the program definition in the
definition's order (`ProgramFillRow`, `ProgramEffectRow`, `useProgramKnobs`).

- **Controls follow the input type.** `number` is a scrub field clamped to its
  range: a drag moves by the input's step, and a typed number is kept as typed; `point` is an X/Y pair, `color` opens the colour picker, `toggle` is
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

## Locked layers

A lock protects a layer, and everything inside it, from accidental changes on
the canvas only (the engine's `isLockedOnCanvas`; see the renderer README for
the canvas gates). Arrow-key nudges and the canvas's keyboard and menu commands
refuse it (`isSceneSelectionEditable`, except Shift+Cmd/Ctrl+L, which toggles
the lock). The Layers panel still selects and renames it, and the properties
panel still edits it. A row whose ancestor is locked shows a dimmed padlock;
its padlock toggles the row's own lock. An instance layer's lock comes from its
main component, so its row shows the lock without a button
(`toggleLayerAppearance`, the one owner of the padlock and eye toggles, also
behind the selection's).

## The three layers, and the rule that keeps them apart

```
hooks (core/hooks)  →  compounds (ui/)  →  templates (templates/)
```

- **Domain hooks wrap the stores.** A component never imports a Zustand store
  directly; it calls a hook from `core/hooks/`. That indirection is what lets a
  store be split, renamed, or backed by something else without touching the UI.
- **Compound components are structure only**, zero domain logic, and expose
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
  scene reads are the standing exception, not a licence; see `core/` above.
- **Compounds hold no domain logic**; templates hold no domain logic either.
- **Never re-export another workspace's symbol.** Import `@repo/engine/scene`,
  `@repo/workspace`, `@repo/ui-kit/...` directly at the call site: a local
  bridge module that only forwards a symbol is banned repo-wide.
- **Every insertion or reparent calls `canAcceptChild`** (`canAcceptChildInGraph`
  when a graph is at hand) before writing. The scene graph does not enforce
  placement rules; the caller does.
- **User-visible mutations go through `doc.atomic(label, fn)`** so the action
  lands as one labelled undo entry. Live gesture previews use
  `doc.ephemeralLive` plus one `atomic` on release.
- **A value read from a live object is part of the subscription.** The document,
  a page and a scene graph stay the same object while their content changes, and
  the React Compiler keeps what a render read from them for as long as the object
  is the same. Subscribing only to be drawn again is therefore not enough: read
  the value in the snapshot of `useSyncExternalStore`, or key a `useMemo` on the
  revision the subscription returns (with the `exhaustive-deps` exception that
  says so, which also makes the compiler leave the hook as written).
- **Colours come from theme tokens**, never hardcoded values.
- **Never import `@repo/product/testing` from production code**: the subpath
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
drive a whole feature the way a user does over isolated component tests; see
the repo's testing conventions.

The `dom` project runs the sources as written. The `compiled` project runs a few
of its files again with the React Compiler, as both apps build Product: add a
file to `compiledInclude` in `vitest.config.ts` when it checks that a view
follows a live object.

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
A change that comes while a list is read for the first time is followed by one more read, however
many changes come. A hosted catalog marks its queries `meta.remote`, because each read there is a
request: its first reads are not repeated, and the change shows with the next one.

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
unavailable. Local unit/DOM/backend checks do not
establish browser/native runtime or production release readiness.

## Free and Pro product access

One composition supports two server-issued editions. `pro` retains cloud catalog/document synchronization, collaboration and Crystal AI. `free` creates native files and contacts only authentication and signed-update endpoints. Native local files are also available explicitly to Pro accounts and never join the cloud outbox. An unavailable or malformed access response never implies a Pro grant.

The Pro agent origin owns one combined cancellation signal per verified hosted scope. Repeated document/catalog captures reuse that identity; a new capture must not reset the live conversation or its Undo history. Account/edition retirement aborts the same owner.

`createProductServices` owns capability admission and origin-aware document services. UI capabilities, HTTP, realtime, resource links and AI all use the same access lifetime; the server independently enforces its current revision. A downgrade drains native work and retires cloud/AI lifetimes. A protected native library identity permits reopening its exact account/library offline without fabricating an authenticated cloud session.

The macOS local catalog exposes its library location and retained trash. Regular edits save continuously; a real storage failure pauses editing, keeps pending changes in the window and offers Retry.

Native imports and editor views share the resource owner of the exact pooled
document. Its storage lease survives catalog closure and import handoff. An
ordinary reopen keeps the existing lazy resource bootstrap; complete resource
audits run explicitly before import publication. Preview snapshots carry an
in-memory reader for their native origin, including after the editor closes. A
local file's card is drawn from its live document at one revision (see the
`workspace-preview` README).
Font exchange retains subset coverage, axes and fallback metadata. Legacy
compact storage, future schemas and incomplete resource bundles are refused
without changing their original databases.

Hosts without durable local storage show the macOS download screen. Installer links come only from explicit HTTPS `installerUrl` fields in the public release manifest. Enable new Free-account distribution only after a compatible native release and both supported installer links are published and verified.
