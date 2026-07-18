---
name: "web architecture"
description: "Architecture and API docs for web"
globs: "apps/web/**"
applyTo: "apps/web/**"
---

# apps/web

The React 19 editor application. It composes the workspace document, domain model, canvas interaction shell, render core, shared UI, backend client, importers, and plugin host into the browser-facing product.

## Runtime composition

```text
React editor UI
  ├─ document: @repo/workspace + @repo/engine
  ├─ canvas: @repo/renderer + @repo/render-core
  ├─ presentation: @repo/ui-kit + @repo/paint
  ├─ plugins: @glaze/plugin-runtime + @glaze/universal-plugin
  └─ backend: @repo/api-contracts + oRPC + TanStack Query
```

The app owns composition and session state. Domain rules stay in engine/workspace, rasterization stays in render-core, and reusable presentation primitives stay in ui-kit.

## Canvas backends

There is one render-core implementation with two platform hosts:

| Environment | Backend id           | Host                                                                                                               |
| ----------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Browser     | `render-core`        | Rust WASM loaded by `core/engine/renderCore/loadRenderCore.ts`, drawing through WebGL.                             |
| Tauri       | `render-core-native` | `RenderCoreHost` proxy in `core/engine/hosts/tauriRenderCoreHost.ts`, drawing through native Metal over Tauri IPC. |

`resolveCanvasBackend()` selects the host from `isTauri()`. There is no runtime backend selector or fallback ladder. Initialization, unrecoverable WebGL context restore, and native-host failures produce a typed `rendererStatus` fatal state rendered by `RendererFatalOverlay`. Render-core never mutates the document, so a rendering outage does not corrupt workspace state.

`useCanvasEngine()` mounts exactly once at the canvas root. It owns the browser canvas or native host, viewport-size observation, native canvas-rect wiring, font wake-ups, preview subscriptions, readback/export channels, profiler hooks, and complete teardown.

## State boundaries

### Shared document state

`WorkspaceDoc` owns pages, scene graphs, variables, persistence, and undo. User-visible writes run through `await doc.atomic('Action name', fn)`. The active page's `SceneGraph` is exposed to React through a thin reactive scene-store adapter; the store does not become the source of truth.

### Per-user session state

Zustand stores under `features/editor/core/stores/` own transient state: selection, viewport, tools, text-edit state, active page, canvas size, renderer status, and interaction locks. Components consume these stores through domain hooks rather than importing stores directly.

### Live edits

Pointer gestures and external previews update presence and `LocalScene` overlays. `@repo/renderer` merges the overlay with the committed scene for delta serialization, while the document receives a single atomic commit when the action finishes.

## Editor architecture

The editor follows three layers:

```text
core hooks and operations  →  compound UI families  →  templates
domain behavior               reusable structure        layout composition
```

- `features/editor/core/` contains document integration, operations, hooks, stores, renderer-host wiring, value resolution, fonts, and shared editor infrastructure.
- `features/editor/ui/` contains compound component families and property controls. See its [component reference](src/features/editor/ui/README.md).
- `features/editor/templates/` composes the compounds into an editor layout without introducing new domain behavior.

Core operations mirror the `WorkspaceActions` contract from `@repo/workspace/operations`. Public operation functions open labeled atomic actions; sibling composition uses their internal synchronous implementation where required.

## Directory map

```text
src/
├── app/                    application entry, router, providers, global styles
├── features/
│   ├── editor/
│   │   ├── core/
│   │   │   ├── engine/    render-core host selection and application adapters
│   │   │   ├── fonts/     font discovery/loading integration
│   │   │   ├── hooks/     domain-facing React hooks
│   │   │   ├── operations/ workspace operations and interactive adapters
│   │   │   ├── preview/   presence/LocalScene preview consumer
│   │   │   ├── storage/   editor-owned persistence adapters
│   │   │   ├── stores/    transient per-user Zustand state
│   │   │   ├── text/      text-domain application integration
│   │   │   ├── values/    value sources, resolution, autocomplete, hooks
│   │   │   └── workspace/ WorkspaceDoc and canvas lifecycle
│   │   ├── devtools/      render metrics and diagnostics UI
│   │   ├── spike/         retained render-core harnesses
│   │   ├── templates/     editor layout compositions
│   │   └── ui/            compound UI families
│   ├── figma-import/       Figma import application flow
│   ├── plugin-host/        installed-plugin UI and host ports
│   ├── text-editor/        ProseMirror input/IME overlay
│   ├── variables/          variable browser and manager
│   ├── web-import/         server capture orchestration and layer conversion
│   ├── workspace-picker/   workspace listing and creation
│   └── workspace-surface/  host-neutral workspace surface adapter
└── shared/
    ├── api/                typed oRPC client and query integration
    ├── host/               browser/Tauri capability detection
    ├── overlays/           app-wide overlay positioning helpers
    ├── stores/             cross-feature session state
    └── components, types, utils
```

## Text editing and fonts

`features/text-editor/` mounts a transparent ProseMirror `EditorView` for keyboard input, IME, native selection, and Yjs synchronization. Visible text, carets, selections, and hit-testing use the deterministic layout geometry in `@repo/renderer`, while render-core rasterizes glyphs.

Font loading is asynchronous. Loaded font bytes and layout sources are registered through renderer channels; font-ready events wake the render loop so measurements and glyph output converge on the selected face.

## Plugin host

`features/plugin-host/` is the application adapter around `@glaze/plugin-runtime`:

- `storage/IndexedDbPluginArtifactStore.ts` stores browser-installed artifacts;
- `core/pluginBackend.ts` selects browser or native capabilities;
- `QuickJsWorkerVm` executes plugin main code in the browser worker sandbox;
- `core/rpcDispatcher.ts` authorizes and dispatches host operations;
- `core/ports/` implements client storage, export, font, image, notification, and viewport capabilities;
- `ui/PluginIframe.tsx` hosts plugin UI behind a postMessage bridge.

In Tauri, installation persistence, sandboxed execution, and network requests are delegated to native commands. Permission checks and explicit host ports remain the authority boundary; plugin code never receives direct application stores or filesystem access.

## Backend client

`shared/api/` builds one typed oRPC client from `@repo/api-contracts` and connects it to TanStack Query.

- Use generated `orpc.<feature>.<procedure>.queryOptions()` or `.mutationOptions()` for a one-to-one procedure call inside React.
- Use ordinary TanStack Query options for multi-step application flows.
- Use the promise-based client directly from non-React services and tests.

Static assets and third-party HTTP endpoints are not backend procedures and use an explicit `fetch`/Axios boundary.

## Testing

Vitest separates node tests from `*.dom.test.tsx` jsdom tests. `__tests__/_test-utils.tsx` provides `renderWithDoc()`, which opens an in-memory `WorkspaceDoc`, installs providers, and returns a configured `userEvent` instance.

Prefer assertions against document and session state over callback-only assertions. Type-surface tests pin contracts between app adapters and package APIs. Browser-level gates use Playwright.

## Development

From the repository root:

```bash
pnpm web:dev          # web + server
pnpm web:dev:only     # Vite only
pnpm web:test
pnpm web:test:watch
pnpm web:check-types
pnpm --filter web lint
pnpm --filter web build
pnpm --filter web test:e2e
```

The `predev`, `prebuild`, `pretest`, and `precheck-types` hooks run `scripts/ensure-links.sh` so private-workspace links are valid before Vite or TypeScript resolves the graph.

## House rules

- Components consume core hooks; they do not import editor stores directly.
- Undoable writes use a labeled `doc.atomic` action.
- Gesture frames update presence/`LocalScene`; pointer-up commits once.
- Keep concrete WASM, Tauri, and transport wiring under `core/engine/` or the owning feature adapter.
- Compound namespaces (`Editor.*`, `Toolbar.*`, `Panel.*`) are the UI import surface.
- Keep templates declarative and free of domain behavior.
- Import types and functions from their owning package; do not create re-export bridges.
- Use React 19 conventions: `use()` for context, refs as ordinary props, and no `forwardRef`.
