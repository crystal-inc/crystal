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

## Public surface

Consumers import through explicit subpaths — there is no root barrel.

| Import | What |
| --- | --- |
| `@repo/product/ProductApp` | the whole application, rendered by a host |
| `@repo/product/composition` | service composition for the running app |
| `@repo/product/createLocalProductServices` | the local (browser/native) service set |
| `@repo/product/platform` | `ClientHost` contract + registry |
| `@repo/product/design-agent` | the design-agent surface: durable runs, the canvas review, protocol types |
| `@repo/product/editor-engine` | the canvas-engine composition: plugin registration, the `CanvasStateProvider`, the local `PresenceProvider`, and the two module-level publications a non-React caller makes (`setCurrentDoc`, `attachSceneGraph`) |
| `@repo/product/bench` | `buildBenchScene` / `buildMixed` / `BENCH_SCENES` — the deterministic stress-scene generators used by the in-app bench screens |
| `@repo/product/testing` | `__resetForMeasurement` — puts the editor's module-level singletons back |
| `@repo/product/styles.css` | the product stylesheet |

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
  sessionCarrier: SessionCarrier; // { kind: 'cookie' } | { kind: 'bearer', load/save/clearRefreshToken }
  localAi?: LocalAiHost; // macOS-only, bundled helper running user-installed provider CLIs
  /** Present only when the shell can place native glass below the webview. */
  toolbarGlass?: ToolbarGlassHost;
}
```

A host is installed once, at startup, by its application. Product code reads
capabilities off the host; it never asks _which_ platform it is running on.

`features/ai-agent/aiExecutionService` combines authenticated Crystal offers with
the macOS helper's local discovery. The selector groups them as **Na tym
urządzeniu** and **AI Crystal**. A local choice opens a device-scoped connection
and routes its turn through `localAi.completeConversationTurn`; a Crystal choice
uses `ai.completeConversationTurn`. Conversation and run controls retain their
original binding even if the dropdown later changes. Web and iOS have no local
executor; they show a device-required diagnostic. Missing CLI/login/version and
offline device states remain unavailable. A saved local continuation cannot be
replayed on another device or silently switched to a Crystal API.

`sessionCarrier` is how the signed-in session reaches the server. The browser
host and `native:dev` (a document served over `http://`) use `cookie`: the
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
├── createLocalProductServices.ts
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
web-import            — captured web page → design tree conversion
design-agent          — the server-run design agent: durable design runs behind
                        the AI panel's canvas work, the on-canvas review, and
                        the full run panel as a devtools tab (see below)
canvas-work           — scoped conversation-to-design-run dispatch and cancellation
canvas-autocomplete   — the canvas ghost: a .crystal window around the selection,
                        voted model completions previewed in LocalScene, Tab to
                        apply as one undo entry, Esc to dismiss (has its own README)
e2e-fixtures          — deterministic scenarios the E2E suite prepares, including
                        candidate-render regression fixtures
```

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

## The design agent under the AI panel

The editor's active AI work space uses the unified `agent` API. A draft has no
session until its first message; that message pins a model. The sidebar lists
server sessions for the open document, and the chat folds a resumable event
stream into messages, tool cards and reviews. Reopening the page or another
tab replays the same event log; these sessions do not use the IndexedDB
conversation store.

`features/agent` owns the RPC service, event reducer, stream registry and
`useAgentChat`. `features/editor/ui/agent-chat` supplies the visual compounds,
and `templates/primary/AgentChatPanel` connects them to the editor. A completed
turn with server eligibility offers **Cofnij turę**. The server replays that
turn's writes, applies one safe compensation and records a receipt. Reloads and
other tabs see the same result. If a later edit overlaps, the server preserves
that edit and reports the skipped changes; a full conflict leaves the turn
eligible to retry.

The legacy design-run workflow described below remains in the repository until
the unified-agent removal phase; the primary editor no longer starts it from
the AI work space.

The AI panel is a conversation and stays one. When the agent runtime delegates
canvas work to the client, an editor composed with a design runtime executes
it as a durable, server-owned design run (`frontierRun` v2).
`createDesignRunCanvasGeneration` is the
`CanvasWorkRun` the canvas-work executor drives, and the client never
writes a candidate into the document. The run is bound once per open document
by `DesignRunWorkspaceProvider` in the primary layout, above the editor body.

For a candidate run — today only the devtools start path creates one — the
decision is taken on the canvas. `DesignRunCanvasReview` sits over the
work surface and offers the choice, the approval and the discard next to the
projected checkpoint; an approval is gated on the checkpoint the canvas is
showing being the candidate the verified review binds
(`designRunCanvasApprovalGate`). The complete run surface — start options,
evidence, steering, review facts, conflicts, rollback — is the **Design run**
tab of the development-only editor devtools, reading the same bound panel
through `currentDesignRunPanel`.

Canvas work from the conversation starts a durable **crystal** run: the server's agent
writes `.crystal` patches straight into the live document, and the client
never applies an agent patch itself. The run owns the top-level page roots the
selection lives under (`ownedRootIds`); "Give the agent this frame" hands it
another (`GRANT_OWNERSHIP`). The initiating user's client applies the run's
updates under one tracked `'agent'` origin per document and run
(`agentOriginFor`), so Cmd+Z undoes them step by step. The realtime author
carries no label: each step is named from its `PATCH_APPLIED` event
(`agentStepLabels`), reading `Agent` until that event arrives and relabelled
after. The run panel shows the step timeline and "Undo run", and hides the
candidate-only surfaces (choice, approval, review) for a crystal run.

Codex CLI and Claude Code execute only in the local macOS helper. A canvas child
uses the existing server-owned candidate and commit workflow through an
authenticated, scoped relay; canonical writes, attribution and undo remain
owned by that workflow. Canvas autocomplete is a Crystal-provided feature and
does not use the user's local CLI subscription.

The runtime itself is composed by `createEditorDesignAgentRuntime` and rides
the same session as the rest of the product. Every composition supplies it
together with `auth`.

## Behind one auth boundary

`ProductApp` wraps the product in `AuthBoundary`. Signed-out visitors see the
matching `/auth/*` screen or sign-in; signed-in users see the dashboard at auth
routes. The boundary switches the rendered tree without changing browser
history. The query client sits above it so identity changes clear shared cache.

`features/auth` owns sign-in, sign-up, email confirmation, password recovery,
session hooks and account controls. `features/profile` edits the signed-in
account through `apiContract.profile`.

The feature is split by ownership:

- `composition/` binds the authenticated runtime to application and document lifetimes.
- `runtime/` owns request admission, sessions, reducers, and conversation ownership.
- `transport/` owns RPC access, event streams, and evidence uploads.
- `checkpoints/` verifies resources and projects checkpoints through canonical handoff.
- `review/` verifies review artifacts and prepares decision previews.
- `canvas-work/` adapts conversation delegations to durable runs.
- `ui/` contains the conversation, canvas, and devtools presentation.

`@repo/product/design-agent` is the public surface. Protocol types come directly
from `@repo/api-contracts`; the product does not forward shared contract types.

## File exchange

`features/crystal-file` moves a design in and out as a `.crystal` file. Every
FORMAT step is `@repo/crystal-format`'s; saving the file (`saveFile`) and
registering the new workspace (`registerImportedWorkspace`) are this
package's. Export (`Export .crystal` in the editor's workspace menu and on a
dashboard card) is `fromWorkspace` → `print` → `collectAssets` → `pack` →
`saveFile`. A dashboard export borrows the document without seeding it, so a
workspace this device has never opened — one with no local copy — is refused
(`CrystalExportError` `not-local`, shown as "Open this workspace once before
exporting it.") rather than exported as an empty seed that would later merge
into the server's document. Import (`Import .crystal` on the dashboard, or a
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
