---
name: "web architecture"
description: "Architecture and API docs for web"
globs: "apps/web/**"
applyTo: "apps/web/**"
---

# apps/web

Vite + React 19 editor application. Composes `@repo/workspace` (document), `@repo/renderer` (PixiJS canvas), `@repo/engine` (domain types), `@repo/paint` (colors), and `@repo/ui-kit` (presentational components) into the user-facing editor.

## Three-layer UI architecture

```
Layer 1 — Core hooks        Domain logic + reactive bindings to the document / stores
Layer 2 — Compound UI       React component families with zero domain logic
Layer 3 — Templates         Layout compositions built from compounds
```

Swap the template, keep everything else, get a differently-styled editor. Core hooks never change with layout. Compounds don't know which template renders them. Templates contain only light wiring logic (which section shows when which node is selected) — never define new domain behavior.

## Directory layout

```
src/
├── app/                            — Vite entry, router, top-level providers
│   ├── main.tsx                    — root mount
│   ├── router.tsx                  — URL ↔ screen mapping
│   └── App.tsx
│
├── features/
│   ├── editor/
│   │   ├── core/                   — ALL shared logic, state, infrastructure (no UI)
│   │   │   ├── workspace/          — WorkspaceDoc integration + canvas-engine lifecycle
│   │   │   │   ├── WorkspaceDocContext.tsx   — React context + useWorkspaceDoc / useVariableStore (reactive node access goes through the scene-store shim's useSceneNode)
│   │   │   │   ├── useBootstrapWorkspace.ts  — WorkspaceDoc.open() + scene shim wiring
│   │   │   │   ├── useCanvasEngine.ts        — PixiJS engine init + preview consumer wiring + ResizeObserver viewport-size tracking; mount ONCE at canvas root
│   │   │   │   ├── useUndo.ts                — reactive undo state + selection sidecar
│   │   │   │   ├── useUndoKeyboard.ts        — Cmd+Z / Cmd+Shift+Z / Cmd+Y
│   │   │   │   └── useDuplicateKeyboard.ts   — Cmd+D
│   │   │   ├── preview/            — LocalScene overlay consumer
│   │   │   │   └── installPreviewConsumer.ts — generic preview subscriber (parameterized `keyPattern`); translates incoming `Operation`s into LocalScene ghosts via `applyOpToLocalScene`, soft-dismisses on selection change, cascades real-node removal
│   │   │   ├── stores/             — session-local Zustand stores (per-user, transient)
│   │   │   │   ├── scene.ts        — thin reactive shim over the active page's SceneGraph
│   │   │   │   ├── selection.ts    — selectedIds, hoveredId, editingPathId, dropTargetFrameId
│   │   │   │   ├── editing.ts      — text editing: nodeId + PM cursorPos + selection range (driven by EditorMount.dispatchTransaction)
│   │   │   │   ├── tools.ts        — activeTool, activeSubTools, pendingImage
│   │   │   │   ├── viewport.ts     — pan/zoom (persisted to localStorage)
│   │   │   │   ├── frameLock.ts    — escape/enter locks for drag reparenting
│   │   │   │   └── activePage.ts   — per-user active page id
│   │   │   ├── hooks/              — domain hooks (components never import stores directly)
│   │   │   │   ├── useSelection.ts, useTool.ts, useToolShortcuts.ts, useViewport.ts, useTheme.ts
│   │   │   │   ├── useScene.ts     — useSceneActions / useSceneWithStructure / useSceneWithVersion
│   │   │   │   ├── usePage.ts      — page CRUD via doc.atomic
│   │   │   │   ├── useEditing.ts   — text-editing state hooks
│   │   │   │   └── useWorkspace.ts — workspace + cross-workspace index
│   │   │   ├── values/             — value-editing subsystem (single source of truth, used by BOTH the property panel and the variables modal). Relocated out of features/variables/shared.
│   │   │   │   ├── resolve/         — resolveSourceForDisplay (live preview), format
│   │   │   │   ├── autocomplete/    — extractPartialRef, filterTokens ({-trigger token suggestions)
│   │   │   │   ├── sources/         — valueSources read helpers (getBindingForTarget over the node's valueSources component)
│   │   │   │   └── hooks/           — useResolvedValue, useSyncedText, useDetachOnEdit, useVariablePicker, useStableTargetKey, useNodeValueSources
│   │   │   ├── operations/         — pure surface ops (typed *Input + OperationResult envelope, no UI state reads)
│   │   │   │   ↳ canonical types (`Operation`, 16 `*Input`, `OperationResult`)
│   │   │   │     live in `@repo/workspace/operations` — these files implement
│   │   │   │     the `WorkspaceActions` interface 1:1 (a typecheck test in
│   │   │   │     __tests__/editor/core/operations/index.types.test.ts asserts
│   │   │   │     this barrel structurally matches the contract)
│   │   │   │   ├── insertNode.ts                — pure (parentId, node)
│   │   │   │   ├── insertNodeAtPoint.ts         — coord-based parent finder (drag-drop/paste/click)
│   │   │   │   ├── createPresetFrame.ts         — preset → frame at explicit position
│   │   │   │   ├── wrapInContainer.ts, unwrapContainer.ts (multi-target nodeIds[])
│   │   │   │   ├── applyAutoLayout.ts           — multi ADD: wrap primitives + write layout config; idempotent on already-layouted frames; NEVER removes
│   │   │   │   ├── removeAutoLayout.ts          — multi REMOVE: strips layout + layoutChild on every input frame that has layout
│   │   │   │   ├── toggleAutoLayout.ts          — thin dispatcher: per-node, hasLayout → removeAutoLayout, else → applyAutoLayout
│   │   │   │   ├── convertNodeType.ts (multi-target)
│   │   │   │   ├── duplicateNodes.ts            — index-aligned slot output (null for missing sources) wrapped in 'Duplicate' atomic
│   │   │   │   ├── moveSelection.ts, renameSelection.ts — anchored multi-selection ops (canonical surface entry)
│   │   │   │   ├── alignSelection.ts, distributeSelection.ts — geometric multi-arrange
│   │   │   │   ├── locks.ts
│   │   │   │   ├── component-nodes/       — createComponent, addVariant, createInstance, detachInstance
│   │   │   │   ├── values/                — value-source writes: setValueSource/clearValueSource (classify + write a literal/expression/ref source), setColorModifier, apply/bind/unbind, authoring, composite
│   │   │   │   └── interactive/           — THIN UI wrappers (read selection/viewport, delegate to surface op)
│   │   │   │       ├── createPresetFrameFromViewport.ts      — reads viewport, calls createPresetFrame
│   │   │   │       ├── createComponentFromSelection.ts       — ⌥⌘K
│   │   │   │       ├── wrapInContainerFromSelection.ts       — canvas menu "Wrap in frame/section"
│   │   │   │       ├── unwrapContainerFromSelection.ts       — Cmd+Backspace ungroup, canvas menu "Ungroup"
│   │   │   │       ├── convertNodeTypeFromSelection.ts       — canvas menu "Convert to frame/section"
│   │   │   │       └── toggleAutoLayoutFromSelection.ts      — Shift+A
│   │   │   ├── utils/              — pure utilities (imagePicker, LayerDragController)
│   │   │   ├── engine/             — PixiJS bridge
│   │   │   │   ├── setupEngine.ts  — assembles CanvasEngine with all plugins
│   │   │   │   ├── stateProvider.ts        — CanvasStateProvider impl
│   │   │   │   ├── presenceProvider.ts     — PresenceProvider impl (in-memory)
│   │   │   │   └── currentDoc.ts           — module-level WorkspaceDoc pointer for commit()
│   │   │   ├── constants/          — tool definitions, shortcuts, element sections, blend options
│   │   │   ├── types/              — shared TS types
│   │   │   └── fonts/              — font loading + caching
│   │   │
│   │   ├── ui/                     — compound component families (zero domain logic)
│   │   │   ├── editor/             — Editor.Provider, Shell, TopBar, Content, Canvas + canvas/canvas-context-menu/ (compound: Root, Trigger, Content, WrapInFrameItem, ConvertToSectionItem, ConvertToFrameItem, UngroupItem) + hooks/useImageDragDetection.ts (depth-counting drag-over state for image files)
│   │   │   ├── shared/             — nodeTypeIcons.ts (NODE_TYPE_ICONS — single source of truth for per-type Lucide icons)
│   │   │   ├── toolbar/            — Toolbar.Provider, Bar, Group, Button, Menu, Separator + tools/ + triggers/
│   │   │   ├── panel/              — Panel.Provider, Root, Header, Body, Tabs, Tab
│   │   │   ├── layers/             — Layers.Provider, Tree, Row, DragRow, Pages
│   │   │   ├── properties/         — Properties.Section, Grid, Stack, Row + sections/ (incl. sections/text/ — LineHeightInput, LetterSpacingInput) + color/ + fonts/ + inputs/ (PropertyInput delegates editing to ui/values/SourceablePropertyInput for sourceable targets)
│   │   │   └── values/             — editor-wide value-input family (consumed by property panel AND variables modal): ValueSourceInput (text + {-autocomplete + `= resolved` hint), SourceablePropertyInput (focus=source / blur=px, scrub-collapse, quiet `=` glyph), ReferenceInput, ValuePreview, binding/ (VariableBindingPill, VariableBindTrigger), color/ (ColorModifierEditor, BoundColorModifierControl)
│   │   │
│   │   └── templates/              — layout compositions (one per UI style)
│   │       └── primary/            — Layout + Toolbar + LayersPanel + PropertiesPanel + leftViews (LEFT_VIEWS registry) + shell/ (the collapsible left frame: PrimaryRail left icon nav, WorkspacePill/Identity/NameField, LeftGlassTray, PanelsCollapsed*, metrics + motion for the shared-element collapse transition) (default)
│   │
│   ├── variables/                  — variables UI (cross-links into features/editor/)
│   │   ├── panel/                  — VariablesView (+ views/ListView): the simple variables home, a first-class view in the LEFT icon rail (File/Assets/Variables). Shared VariableList grouped by GENERAL category + a Set selector; create/edit opens EditVariableModal beside the panel
│   │   ├── manager/                — VariableManager: advanced pop-out modal (sets sidebar + statuses + modes + json + import/export + bulk-remap)
│   │   ├── picker/                 — variable binding popover
│   │   ├── modes/                  — mode management modal
│   │   ├── mode-switcher/          — persistent bar above canvas
│   │   └── shared/                 — ONE shared core behind both panel + manager: components/ (VariableList, EditVariableModal, ValueInputSwitch, value-inputs/, VariableRow, VariableGroupHeader, FolderRenameInput, variablesTree), hooks/ (useVariableListActions, …), constants/ (scopes), domain helpers, VariableStore-only operations (the manager's `dimensions.ts` — `MANAGER_MODAL_W/H` — feeds the app-wide `shared/overlays/modalAnchor` clamp)
│   │
│   ├── text-editor/                — in-canvas ProseMirror editor + keymap + active-context singleton
│   │   ├── editMode.ts             — Zustand store: mount/unmount the PM editor, wire activeContext
│   │   ├── EditorMount.ts          — builds the EditorView, pushes PM cursor + selection into useEditingStore
│   │   ├── keymap.ts               — Cmd+B/I/U/Shift+X (bold/italic/underline/strike) + Cmd+L/E/R/Shift+J (left/center/right/justify) + list ops
│   │   ├── activeContext.ts        — module-level { view, fragment } singleton — non-serializable PM handles, off Zustand
│   │   ├── storedMarks.ts          — preset → initial PM storedMarks
│   │   ├── yUndoBridge.ts          — PM plugin: stamps relative cursor on doc.undo stack items
│   │   └── TextEditorOverlay.tsx   — host div under the canvas that PM mounts into
│   │
│   ├── workspace-surface/          — `WorkspaceSurface` runtime implementation
│   │   ├── surface.ts              — `createWorkspaceSurface(doc, presence, signal)` — composes events + reads + awareness + actions + controls + transact
│   │   ├── awareness.ts            — `PresenceProvider` → `WorkspaceAwareness`
│   │   ├── controls.ts             — `focusBounds` (viewport animateTo over world bounds)
│   │   ├── events/                 — per-domain AsyncIterable factories (scene, selection, viewport, tool, page, variables, awareness)
│   │   ├── reads/                  — per-domain async snapshot getters (scene, selection, viewport, tool, page, variables, workspace, theme)
│   │   └── internal/asyncStream.ts — shared `makeStream` helper that adapts callback-style subscriptions into AsyncIterables; used by every event factory
│   │
│   ├── figma-import/               — .fig file parser → WorkspaceDoc construction
│   ├── web-import/                 — URL → editable design (consumes the backend capture contract)
│   │   ├── convert/                — pure WebImportLayerTree → BaseNode[] converters (mirror figma-import)
│   │   ├── api/                    — thin capture wrapper over the shared unified client (apiClient.capture.renderWebLayers → /rpc/capture/renderWebLayers) + captureErrorMessage map
│   │   ├── core/                   — addWebImportToTarget (one-undo insert via insertNodeForest) + importWebPage orchestration
│   │   └── ui/                     — ImportFromWebButton (URL input + warnings summary, mounted in the workspace picker)
│   └── workspace-picker/           — multi-workspace landing UI (WorkspaceIndex)
│
└── shared/                         — cross-feature utilities
    ├── stores/theme.ts             — light/dark theme (persisted)
    ├── components/                 — reusable shared-scope components
    ├── hooks/                      — shared hooks
    ├── overlays/modalAnchor.ts     — app-wide modal geometry: anchor a modal beside a trigger's panel + clamp it fully on-screen (the non-Floating-UI, draggable-Dialog path)
    ├── utils/
    └── types/
```

## What goes where

**`core/`** owns ALL shared logic, state, and infrastructure. No UI. No React components (except hooks). Stores, hooks, operations, constants, engine infra all live here.

- **`core/workspace/`** — the `WorkspaceDoc` integration layer. React context, boot hook, undo + keyboard. Consumers should reach for these before reaching into stores.
- **`core/stores/`** — Zustand is imported as `create()` only in this folder. Stores are session-local (per-user). Document state does NOT live in Zustand — it lives in the `WorkspaceDoc`.
- **`core/hooks/`** — wraps stores and the doc for components. Components never import stores directly. Exception: property-panel hooks in `ui/properties/hooks/` use granular store selectors for re-render performance.
- **`core/operations/`** — imperative functions invoked by gestures, keyboard shortcuts, and canvas interactions. Not called from React render.
- **`core/engine/`** — the only place that legitimately imports "everything at once" to wire it into the PixiJS engine.

**`ui/`** contains compound families. Each has `context/`, `components/`, optionally `hooks/`. Exported as namespace objects (`Editor`, `Toolbar`, `Panel`, `Layers`, `Properties`). Zero domain logic — renders whatever hooks hand them.

**`templates/`** composes shared compounds into a specific layout. Switching template = swapping UI style. Templates can read selection state to decide which sections to show, but never define new domain behavior.

**`features/variables/`** is organized like a mini-app. `shared/` holds the registry-specific cross-cutting code used by panel + manager + picker + modes + mode-switcher — including the shared variable-list **core** (`shared/components/` + `shared/hooks/useVariableListActions` + `shared/constants/scopes`) that the simple `panel/` and the advanced `manager/` modal are both thin shells over (see Variables UI below). Operations that mutate only the `VariableStore` (import/export) live in `shared/operations/`. The shared **value-editing** subsystem (resolve/format/autocomplete logic, hooks, the `ValueSourceInput` family) was relocated OUT of here into `editor/core/values/` + `editor/ui/values/` so the property panel and the variables modal consume ONE source of truth. Operations that mutate node value sources (bind/unbind, `setValueSource`, color modifier, composite) live in `editor/core/operations/values/`.

## Compound component pattern

Each compound family follows the same shape:

- **Single context per family** with `{ state, actions, meta }` value (`null` default).
- **Explicit `.Provider`** component separate from the root DOM component.
- **Guarded hook** with a descriptive error: `useXContext()` throws if used outside `Provider`.
- **React 19 patterns**: `use()` instead of `useContext()`, ref as a regular prop, no `forwardRef`.
- **Namespace export**: `export const Editor = { Provider, Shell, ... } as const;`

Templates consume the namespace:

```tsx
<Editor.Provider>
  <Editor.Shell>
    <Editor.TopBar>...</Editor.TopBar>
    <Editor.Content>
      <Layers.Provider>...</Layers.Provider>
      <Editor.Canvas />
      <Properties.Section>...</Properties.Section>
    </Editor.Content>
  </Editor.Shell>
</Editor.Provider>
```

## State sources of truth

Two separate worlds:

1. **The document (`WorkspaceDoc`)** — scene graph, variables, undo history, canvas background, page list, workspace name. Shared across collaborators (when multiplayer ships). Persisted via y-indexeddb.
2. **Session-local Zustand stores** — per-user, transient: selection, hover, viewport pan/zoom, active tool, editing caret, theme, frame locks, active page id.

Rule of thumb: if another user should see your change, it goes in the document. If it's "what I'm currently doing in my tab," it goes in Zustand.

## Canvas integration

```
Zustand stores + WorkspaceDoc
            │
            ▼
   stateProvider.ts   ← CanvasStateProvider (core/engine/stateProvider.ts)
   presenceProvider   ← PresenceProvider    (core/engine/presenceProvider.ts)
            │
            ▼
    @repo/renderer  ──►  @repo/engine types
```

`stateProvider.getGraph()` returns the active page's SceneGraph (from the `core/stores/scene.ts` shim, which re-points on page switch). Writes flow back through `stateProvider.commit(label, fn)` which routes to `doc.atomic(...)` via `currentDoc.ts`. `core/engine/currentDoc.ts` is a module-level `WorkspaceDoc | null` set during bootstrap.

### Renderer backend resolution + fallback ladder

The same `stateProvider` / `presenceProvider` drive one of THREE swappable canvas backends. `core/engine/engineFlip.ts` resolves which one THIS load gets; `core/workspace/useCanvasEngine.ts` mounts it and owns the one-way fallback ladder.

- **`resolveCanvasBackend(): 'pixi' | 'render-core' | 'render-core-native'`** — precedence (first match wins): `?renderer=` URL param → sticky `localStorage['renderer']` → `VITE_RENDER_CORE === '0'` build opt-out (→ `pixi`) → the default `isTauri() ? 'render-core-native' : 'render-core'`. So a browser load defaults to the WASM render-core fork, a Tauri shell to the native Metal fork, and `?renderer=pixi` is the instant kill-switch back to legacy PixiJS (no rebuild).
- **Fallback ladder (`fallbackFrom`)** — strictly one-way, `render-core-native → render-core → pixi` (pixi is terminal). A backend that fails to load/init, loses a WebGL context it can't restore, or — for native — latches its host dead mid-session (`onHostDead`, an IPC hard-failure) descends exactly one rung. The document is untouched (every render-core backend is read-only over the scene), so the user keeps editing across the swap. A straggler `fallbackFrom` whose `from` no longer matches the mounted rung is ignored, so a failing backend can't flicker or climb back up.
- **`hosts/` folder** (`core/engine/hosts/`) — the native-backend transport glue: `isTauri.ts` (detects `window.__TAURI__` for the default resolution) and `tauriRenderCoreHost.ts` (`createTauriRenderCoreHost` — the IPC `RenderCoreHost` implementation: fire-and-forget void `invoke`s, a dead-host latch that drives `onHostDead`, and background-warmed read-back caches over the Tauri command boundary). The WASM fork instead injects the in-process handle from `spike/loadRenderCore.ts`. Both satisfy `@repo/renderer`'s `RenderCoreHost` interface, so `RenderCoreCanvasEngine` is transport-blind (see the renderer README's "Render-core host boundary").

## Undo with selection sidecar

Y.UndoManager tracks CRDT mutations on the document. Per-user state (selection, editing caret) is NOT in the document. `useUndoSelectionSidecar` (mounted once in the editor root) attaches:

- On `stack-item-added` → snapshot `{ selectedIds, hoveredId, editingPathId, editing: { nodeId, cursorPos, selectionStart, selectionEnd } }` into `stackItem.meta`.
- On `stack-item-popped` → restore from the popped item's meta.
- Re-snapshots on every add to work around `yjs#611` (meta isn't auto-carried when an item moves between stacks).

Viewport pan/zoom, active tool, theme, frame-locks are NOT in the sidecar — they're session-local, not history-worthy.

## Gestures commit once

Transform gestures (drag, resize, rotate, corner-radius) write to `presenceProvider` every frame during the drag. The scene graph is untouched. On `pointerup`:

```ts
ctx.state.commit('Move', () => {
  for (const id of selectedIds) {
    ctx.state.graph.updateComponent(id, 'transform', { x, y });
  }
});
ctx.presence.setLocalPresence(null);
```

Result: exactly one undo entry per gesture. Pointercancel clears presence without committing (gesture is abandoned, node snaps back to its pre-drag position).

## Components & variants

Component-system markers. Detection via `hasComponent` guards (`@repo/engine/nodes`):

- ComponentSet = frame with `componentSet` + `component` flags.
- Variant = frame inside a ComponentSet, with `component` but not `componentSet`.
- Instance = frame with `instance` flag, no `children` (rendered as a texture snapshot of the active variant).

Operations in `core/operations/component-nodes/`:

- `createComponent()` (⌥⌘K) — frame-or-wrapper → in-place, primitive → wrapped in a transparent frame, multi-selection → always wrapped.
- `addVariant(setId)` — deep-clones last variant, positioned next to it.
- `createInstance(setId, position, variantId?)` — creates instance frame.
- `detachInstance(instanceId)` — clones active variant's children into the instance, removes the `instance` component.

Copy-paste: variant → instance, ComponentSet → deep clone, regular node → deep clone. Selection: single click selects variant (bubbles up via `resolveComponentHitTarget`); double click enters the component.

## Section tool

`Shift+S` activates the section tool (`ui/toolbar/tools/SectionTool.tsx`). Sections are non-clipping group containers: they never clip content, do not scale descendants on resize, and automatically absorb overlapping siblings on any placement (`absorbsSiblingsOnPlace`). This fires on creation (draw, paste, duplicate, programmatic insert) and on move (canvas drag-end, layer-panel reparent) — a newly drawn or pasted section sweeps up whatever it overlaps immediately. Sections may be nested inside other sections but not inside frames.

Right-clicking a single section opens the canvas context menu with **Wrap in frame**, **Convert to frame**, and **Ungroup** actions (see Canvas context menu below).

Property panel sections for a selected section: `transform`, `fill`, `appearance` (defined in `core/constants/elementSections.ts`).

.fig import: `'SECTION'` maps to internal `'section'`. A section nested in a non-section parent is promoted to the document root with absolute coordinates preserved. A section nested inside another section stays nested. `'SECTION_OVERLAY'` (undocumented source-format internal type) maps to `'frame'`.

## Slice tool

The frame tool has a `slice` sub-tool (`S` shortcut) that draws a marker-only node — a screen-stable dashed outline used for designating export regions. Slice is `rootOnly` in the engine's `NODE_TYPE_CONFIG`, so the layers-panel drag controller, `CreationHandler`, and figma-import all refuse to parent it under anything other than the document root. Its interior is click-transparent (engine `getHitTestConfig` → `outlineOnly`), so a click inside the slice falls through to the node underneath — unless the slice is already selected, in which case the full bounds become hittable so the user can drag the slice from its interior.

## Preview overlay (LocalScene consumer)

`core/preview/installPreviewConsumer.ts` is the apps/web subscriber that turns presence-keyed `Operation` payloads into `LocalScene` ghosts on the canvas. The hook chain that wires it:

1. `useCanvasEngine(containerRef)` (in `core/workspace/`) mounts the PixiJS engine, then on every active-page change calls `installPreviewConsumer({ presence, sceneGraph, localScene, signal, keyPattern })`.
2. `keyPattern` is supplied by the caller (`'ai/preview/*'` today — the only producer is `@repo/ai/bridge`); the consumer itself is producer-agnostic.
3. For each valid payload, the consumer re-enables `LocalScene`, clears prior ghosts, and dispatches every `Operation` through `applyOpToLocalScene` (from `@repo/workspace/operations`). Malformed payloads (`null`, missing `ops`, non-array) are dropped BEFORE touching `LocalScene` so a stray status push never nukes a live preview.
4. Selection change → `localScene.setEnabled(false)` (Copilot-style soft dismiss; state preserved, renderer ignores overlay until a new payload re-enables).
5. `subscribeStructure(({ removed }))` → `localScene.handleRealNodeRemoved(id)` per removed real id (cleanup cascade).

Producers (today AI bridge; future drag previews, color hovers, wrap-this-selection overlays) write keyed presence payloads of shape `{ experimentId?: string; ops: Operation[] }`; the consumer + renderer handle everything else.

## Canvas context menu

`ui/editor/canvas/canvas-context-menu/` is a compound component (`CanvasContextMenu.Root`, `.Trigger`, `.Content`, plus per-action items) wired by `ui/editor/components/Canvas.tsx`. The provider derives `state`, `actions`, and `meta` from the current selection — each action item self-gates on its eligibility flag in `meta`. Every action operates on the full multi-selection (not just a single node), and shows when every selected node satisfies its predicate:

- **Wrap in frame** — no `rootOnly` nodes in the selection (slice excluded). Calls `wrapInContainer(graph, [...selectedIds], 'frame')` inside `await doc.atomic(...)`.
- **Convert to section** — every selected node is a frame AND every conversion is parent-legal (section's `allowedParentTypes: ['section']`). Flips `type: 'frame' → 'section'` in place via `convertNodeType` — all components (fills, strokes, transform, …) are preserved.
- **Convert to frame** — every selected node is a section. Inverse of the above.
- **Ungroup** — every selected node is `unwrappable` (frame or section). Delegates to `unwrapContainerFromSelection()` in `core/operations/interactive/`, which calls the canonical `unwrapContainer({ nodeIds })` surface op (multi-target: loops engine primitive + filters by `unwrappable`) inside `await doc.atomic('Ungroup', …)`. Empty containers unwrap to nothing — they just disappear.

When no action is eligible, the right-click is intercepted in the capture phase (`Trigger`'s `onContextMenuCapture`) so the empty menu never opens.

**Keyboard:** `Cmd/Ctrl+Backspace` triggers `unwrapContainerFromSelection()` — the same wrapper the context menu calls. Same multi-selection semantics.

## Text editing

`features/text-editor/` owns the in-canvas ProseMirror integration. Double-clicking a text node calls `useTextEditMode.mount(...)`, which builds a hidden contenteditable `EditorView` over the canvas and wires it to the node's `Y.XmlFragment` via `ySyncPlugin`. PixiJS paints the visible glyphs from `TextShape`; the PM DOM stays transparent and only handles IME, native selection, and keyboard events.

**Unified undo stack.** Text editing AND scene-level actions share one `doc.undo`. cmd+z while typing reverts characters; the next cmd+z reverts entering editing mode; the next reverts the action that created the node. Three pieces wire this up:

- **`ySyncPluginKey` in `trackedOrigins`** — `setCurrentDoc` toggles it on/off as the active doc swaps. Every `ySyncPlugin` write (PM transaction → `Y.transact(..., ySyncPluginKey)`) lands on `doc.undo` automatically. Without this addition, typing was silently unundoable.
- **`yUndoBridge` PM plugin** (`text-editor/yUndoBridge.ts`) — forked-down version of `y-prosemirror`'s `yUndoPlugin` that stamps the PRE-transaction PM selection (as a Yjs `RelativePosition`) onto each new stack item's meta, then restores it on `stack-item-popped`. Why fork: the upstream plugin's `view.destroy` unconditionally calls `undoManager.destroy()` — fine for the editor-owned manager it normally creates, catastrophic for our shared `doc.undo.manager`. The fork is ~80 lines and only unsubscribes its own listeners on destroy.
- **`captureTimeout` boundary in atomic commit** — `Y.UndoManager` merges writes within a 500ms window regardless of origin. `AtomicContext.commit()` now calls `stopCapturing()` on both sides of every atomic so a labelled action (e.g. "Enter editing") never coalesces with the typing burst that follows it. Typing-with-typing still merges into one stack item (the captureTimeout is what makes a typing burst feel like one undo).

**Editing mode itself is also undoable.** Entering and exiting text editing produce labelled stack items — cmd+z after double-clicking exits editing; cmd+z after click-away-that-deleted-an-empty-text restores the node AND re-enters editing on it (Figma-style). Mechanics:

- The doc carries a per-client `yEditingSessions: Y.Map<clientId, nodeId | null>` (in `@repo/workspace`). `setLocalEditingNodeId` writes it under the WorkspaceDoc-as-tracked-origin so Y.UndoManager picks it up.
- `useEditingStore.enterEditing(nodeId)` is a sync Zustand flip (drives the React PM-mount effect) + a fire-and-forget `doc.atomic('Enter editing', () => doc.setLocalEditingNodeId(N))`. Selectors call `select([N])` BEFORE entering editing, so pre and post `selectedIds` are identical — no pre-state override needed for this atomic.
- `useEditingStore.exitEditing()` flips Zustand sync (so PM unmounts before fragment writes), then microtasks one combined atomic that clears the slot AND runs `maybeCleanupNode` — single undo step. Wrapped in `atomicWithPreSelectionSnapshot` because the caller (SelectionHandler) updates `selectedIds` AFTER calling exitEditing, so the global sidecar's POST-write capture would otherwise restore the wrong selection on undo.
- `attachEditingSessionsBridge` (wired by `setCurrentDoc`) subscribes to the Y.Map and fans changes into `useEditingStore._setNodeIdFromYjs`. That's how undo / redo / future remote multiplayer writes flow into the live store without re-entering the atomic-wrapping enter/exit paths.
- Silent variants for system-driven exits: `usePageChangeExitEditing` and `selectionPruning` both call `exitEditingSilently`, which uses `setLocalEditingNodeIdSilently` (ephemeral origin, untracked) — page navigation owns its own UX; external node-removal already owns the undo entry.

**Selection sidecar is narrow.** `SelectionSnapshot` carries only canvas selection (`selectedIds`, `hovered`, `editingPathId`). PM cursor / selection range live in PM and are restored via `yUndoBridge`'s separate meta key. `editing.nodeId` lives in `yEditingSessions` and is restored via the bridge.

**PM cursor wiring.** `EditorMount.dispatchTransaction` pushes `from` (cursor) + `selectionStart` / `selectionEnd` (range, or `null` for collapsed) into `useEditingStore` on every PM transaction. The renderer's `TextEditOverlayRenderer` reads these to draw the caret + selection. `cursorVisible` is NOT in the store — the blink lives in the renderer, driven by the new `tick(deltaMs)` plugin hook.

**`activeContext.ts`.** Module-level `{ view, fragment } | null` singleton, populated by `editMode.mount` after the editor is constructed and cleared by `editMode.unmount`. It's deliberately off Zustand because `EditorView` and `Y.XmlFragment` are non-serializable handles that should never drive React re-renders. The property-panel alignment button calls `getActiveTextEditingContext()` and routes through the engine's `setTextAlign` primitive — the exact same code path the PM keymap uses.

**Style shortcuts.** All bindings live in `text-editor/keymap.ts` and delegate to commands re-exported from `@repo/engine/nodes` (text subsystem):

- `Cmd+B` / `Cmd+I` / `Cmd+U` — bold / italic / underline (`toggleBold`, `toggleItalic`, `toggleUnderline`).
- `Cmd+Shift+X` — strikethrough (`toggleStrike`).
- `Cmd+L` / `Cmd+E` / `Cmd+R` / `Cmd+Shift+J` — paragraph alignment left / center / right / justify (`setTextAlign`).
- `Tab` / `Shift+Tab` / `Enter` / `Cmd+Shift+7` / `Cmd+Shift+8` — list ops (sink, lift, split, ordered, bullet).

The keymap and the property-panel buttons converge on these engine commands — no parallel implementations, no per-surface drift.

## Text property panel

`ui/properties/sections/TextInputs.tsx` renders the Text section for both single- and multi-text selections — the panel is gated only on `getMultiSelectionSections` reporting `text`, not on the legacy `singleNode` constraint.

**Two-level MIXED reduction (`hooks/useText.ts`).** `useText(ids: readonly string[])` walks each selected node's PM doc, reduces per-run / per-paragraph marks to `WithMixed<T>`, then reduces those per-node values across the selection — same primitive (`reduceToMixed(values, fallback, eq?)`) on both passes. Within-node MIXED propagates naturally because `Object.is(MIXED, T) === false`, so a selection containing one node with mixed inline marks plus another node with a uniform value resolves to MIXED without special-casing.

**PM-selection-scoped reads + writes.** When the user is actively editing one of the selected text nodes AND the PM selection covers a range, the read narrows to that range via `nodesBetween(from, to)` and the matching write fires with the same range. Selecting "hello" inside `**hello** world` reads `fontWeight = 700` (not MIXED) and clicking the weight input writes only to those characters. Reads and writes are symmetric — what the panel shows is what the panel writes to. Collapsed cursor or no active editor → whole-doc reduction + whole-fragment fan-out across the selection. PM caret / selection moves come from `useEditingStore` (`{ nodeId, cursorPos, selectionStart, selectionEnd }`) which the editor's `dispatchTransaction` keeps in sync.

**Text writes follow the `_op/op` convention** (`core/operations/text/`):
- `applyTextMark({ nodeIds, markName, value, variableRef?, range? })` — applies an inline mark across the listed nodes; range narrows the write inside each node's fragment.
- `applyParagraphAttr({ nodeIds, attrName, value, range? })` — same for paragraph attrs (textAlign, paragraphSpacing).
- Both wrap in `doc.atomic(editLabelFor(name), …)` so per-property undo labels match the rest of the property panel.

**Interactive wrapper for textAlign** (`core/operations/interactive/setTextAlignFromActiveContext.ts`) routes through the engine's `setTextAlign` PM command when the live editor is mounted (selection-scoped on the active node), and falls back to `applyParagraphAttr` against every selected text node otherwise. The property-panel alignment buttons and the PM keymap (`Mod-l/e/r/Shift-j`) converge on this wrapper.

**`MixedNumberInput` is gone.** Numeric fields use the canonical `PropertyInput mixed={isMixed(field)} value={valueOrFallback(field, fallback)}` pattern shared with `TransformInputs` / `AppearanceInputs`. `FontPicker` accepts a `mixed` prop and renders a "Mixed" placeholder. Select-backed fields (fontWeight, textDecoration, textCase, autoResize) inject a `MIXED_OPTION` at the top when the field is MIXED. Variable binding triggers + detach target the first selected id (matches the existing convention across Transform / Appearance panels).

## NODE_TYPE_ICONS — single source of truth

`ui/shared/nodeTypeIcons.ts` exports `NODE_TYPE_ICONS: Record<NodeType, LucideIcon>`. All toolbar tool buttons, the layers panel row icons, and the property panel type indicator read from this map. Add the icon for a new node type here; it propagates everywhere automatically.

## Variables UI

Variables 2.0 has a SINGLE home — the simple panel, mounted inline in the LEFT panel's **Assets** tab. The advanced manager is its pop-out. `features/variables/` is split by surface:

- **panel/** — the simple variables home: `VariablesView` (+ `views/ListView`), a first-class view in the LEFT icon rail (File / Assets / **Variables**, driven by `templates/primary/leftViews.tsx`'s `LEFT_VIEWS` registry — one entry, no three-site drift). A flat mini-header (title + `⤢` pop-out + ✕) over the SHARED `VariableList`, rendered with `groupBy="general"` so tokens group by their broad create-funnel category (Color / Number / …) — simpler for the panel than the manager's per-concrete-type grouping (the `VariableList` default; storage is unchanged either way). Above the list: a "New variable" button and, only when the workspace has >1 set, a `Set:` selector — the custom `@repo/ui-kit/inputs/Select`, whose nested-group support renders `/`-named sets as a tree (`buildSetSelectTree`). Create/edit opens the SHARED `EditVariableModal` BESIDE the panel (a portaled dialog; it re-targets on `editPath`/`defaultType` prop change via `useVariableDraft`'s `reset`, no remount). Defaults to the first set (seeded `global`); mode switching lives in the canvas-top `ModeSwitcher`. The `⤢` pop-out opens the advanced `VariableManager`.
- **manager/** — `VariableManager`: the advanced pop-out modal (the same shared `VariableList` core PLUS the sets sidebar, Active/Library/Off set statuses, modes, JSON tab, import/export, bulk-remap). Opened via the panel's pop-out; its open anchor is placed BESIDE the panel (not over it) and clamped fully on-screen (the app-wide `@/shared/overlays/modalAnchor`'s `anchorBesideTriggerFullyOnScreen`, fed the manager's `MANAGER_MODAL_W/H` from `manager/dimensions`, via `useVariableManagerVisibility`). Per-type value editors: color + color modifier, number, boolean, text, select, typography, box-shadow, border. Composition and gradient are not first-class types — DTCG `composition` migrates to typography/border/boxShadow on import; gradient/transition/duration/cubicBezier are reported as skipped in the post-import dialog.
- **picker/** — the per-property binding popover on a selected node (`VariableBindTrigger` / `VariablePicker`), unchanged. Left-click fans the variable out to **all default targets** for the slot (e.g. binding a `sizing` token from the W field also writes the H slot; binding a `borderWidth` from the stroke side writes every stroke). Right-click reveals the per-target submenu (`@repo/ui-kit/overlays` `ContextMenu.Sub`) for explicit selection.
- **modes/** — create/edit modes + collections.
- **mode-switcher/** — persistent bar above the canvas, switches active mode per collection.
- **shared/** — the ONE shared core behind panel + manager: `components/` (`VariableList`, `EditVariableModal`, `ValueInputSwitch`, `value-inputs/`, `VariableRow`, `VariableGroupHeader`, `FolderRenameInput`, `variablesTree` — all relocated here from `manager/components/`), `hooks/` (`useVariableListActions` extracted from the manager's orchestrator, plus `useApplyVariable`, `useModeOverrides`, `useUsageIndex`/`useUsageCount`), `constants/scopes.ts` (`SCOPES_BY_TYPE` / `SCOPE_LABELS`), domain helpers, and `VariableStore`-only operations. Variable values store source strings (engine: `AnyVariableValue` / `PrimitiveVariableValue<T>`), so editors send raw strings — `parseSource` dispatches at resolve time and `narrowDimension` handles `rem`/`em`/`%` unit conversion downstream.

All variable writes route through `await doc.atomic(...)` so rename/bind/unbind become single undo steps. The `rename-with-consumers` operation (`shared/operations/renameConsumers.ts`) rewrites every `{ref}` and `$ref` reference in other variables AND every node binding inside one atomic action (delegates to engine's `rewriteRefsInVariableValue`).

### Type model — general → specialize

Creation is driven by the engine's `GENERAL_TYPE_OPTIONS` (`@repo/engine/variables`, in `typeHierarchy.ts`): the designer first picks a GENERAL type, then optionally / mandatorily SPECIALIZES to a concrete stored type. All 22 concrete `VariableType`s are kept — this only reorganizes them for the create flow. Three kinds of general option:

- **`leaf`** — selectable, no specialize step (**Color**, **Boolean**, **Asset**, **String**); `defaultType` is the stored type.
- **`umbrella`** — may stay general OR specialize (**Number** → Sizing / Spacing / Border radius / Border width / Font size / Line height / Letter spacing / Paragraph spacing / Paragraph indent / Opacity). Unspecialized stores `number`; specialized stores the chosen child type (e.g. Number → Spacing stores `type: 'spacing'`, displays as spacing).
- **`grouping`** — no generic value of its own; a child is REQUIRED before Save (**Combination** → Typography / Box shadow / Border; **Option** → Text case / Text decoration / Font family / Font weight).

### Hierarchy-aware binding

The engine's `canBindVariable` (`variables/binding/scoping.ts`) is hierarchy-aware: it accepts a binding when `variable.type === expected OR isGeneralAncestorOf(variable.type, expected)`. So a general `number` binds to ANY numeric slot (width, gap, corner radius, stroke width, font size, …), while a specific type (sizing / spacing / borderRadius / …) stays exact-match. **Type and scope remain SEPARATE axes** — the per-type scope chips shown in create/edit (`SCOPES_BY_TYPE`, each list led by `NONE` = no restriction and `ALL_SCOPES` = every applicable slot) are cosmetic today and are NOT enforced by the picker.

## Web import

`features/web-import/` turns a live URL into an editable design — the client half of web→design import. The backend `capture` service renders the URL and returns a normalized `WebImportLayerTree` over the `@repo/api-contracts` contract. Engine and server stay decoupled: `@repo/engine` never depends on the contract; the converter consumes `@repo/api-contracts` here in the web app (the contract's legitimate client), **mirroring** `figma-import` rather than reusing it — the input vocabularies differ (`mapKind` over `WebImportLayerNode['kind']` vs the .fig `mapNodeType` over Figma types).

- **convert/** — `convertWebLayers(tree) → Promise<{ nodes, rootIds, warnings }>`: `WebImportLayerTree → BaseNode[]` (frame/rect/ellipse/text/image). Carries the captured visual style onto each node: solid fills, **borders → engine strokes** (`convertStrokes`, inside-aligned), **box-shadow → engine effects** (`convertEffects`, drop/inner shadow), **per-corner radius** (single value or `[tl,tr,br,bl]` tuple, straight through to the engine corner component), and full text typography (`convertText` emits lineHeight / letterSpacing / textDecoration / textCase marks + paragraph alignment alongside fontSize / fontFamily / color). **SVG → editable vectors**: an inline `<svg>` (`kind: 'svg'`, markup on the layer) AND an SVG used as an image (`<img src="*.svg">` / CSS `background:url(*.svg)`, markup decoded from the asset data URL) both decode through the engine's `parseSvg` importer — the SAME decoder behind drag-drop + clipboard, so there is ONE SVG decoder in the repo (`convert/convertSvg.ts` is the shared graft helper; async because of the decode). The parsed vector subtree is placed at the captured rect via a `parseSvg` size override; anything the importer can't represent (embedded text, masks, filters) is surfaced as a warning. A node with a CSS `background-image` fill is promoted to an engine `image` node (an image node, not an `ImagePaint` fill) — EXCEPT frames (demoting would drop their children) and text (would drop the content AND produce a malformed image+text node): both keep their type and warn that the background image was dropped. An ellipse promoted to an image warns that its elliptical shape was flattened to a rectangle. `warnings` collects every client-side fidelity loss.
- **api/captureClient.ts** — thin capture wrapper over the shared UNIFIED client: `renderWebLayers(url)` calls `apiClient.capture.renderWebLayers` (one typed client off the full `apiContract` → `POST /rpc/capture/renderWebLayers`). Uses the plain client (NOT the `orpc` TanStack-Query utils) because the caller is the non-React `importWebPage` orchestration. `captureErrorMessage` maps stable oRPC codes to user copy via the shared `@/shared/api/orpcError` `resolveOrpcErrorMessage` (the code→message map is the only capture-specific part). See **Backend API client** below.
- **core/** — `addWebImportToTarget` inserts the converted forest into a target page as ONE undo via `@repo/workspace`'s `insertNodeForest` (target-decoupled — reused by a future "import into the current page" flow). `importWebPage` orchestrates capture → convert → new workspace → insert through `@repo/workspace`'s shared `createImportedWorkspace` (the SAME helper the `.fig` importer uses — it owns id generation + the pooled `WorkspaceDoc.open` + releasing the import's doc handle so it never leaks), and returns `{ workspaceId, warnings }` (server + client warnings merged). The editor opens the workspace from persistence on navigation. Fonts are NOT loaded here: the workspace-open boot (`bootstrapDocumentFonts`) scans the document and loads every referenced family on open, so both importers stay font-agnostic.
- **ui/ImportFromWebButton.tsx** — URL input mounted in the workspace picker; clean imports navigate immediately, imperfect ones show an amber `role="status"` warnings summary gated behind an **Open workspace** button.

v1 = one new workspace per import (mirrors `.fig` import). Known gaps (always surfaced as warnings, never silent): SVG features the engine importer doesn't model yet (embedded text, masks, filters) are skipped per-element; a background image on a frame-with-children is dropped.

## Backend API client (`shared/api/`)

The web app talks to the backend (the oRPC server) through ONE shared layer — never ad-hoc per feature:

- **`rpcLink.ts`** — the single `RPCLink` (fetch transport) to `${VITE_API_URL}/rpc`.
- **`client.ts`** — `apiClient`, ONE typed client off the FULL `apiContract`. Calls are namespaced by feature: `apiClient.capture.renderWebLayers`, future `apiClient.ai.*`, `apiClient.documents.*` (the server mounts each feature namespaced, so paths are `/rpc/<feature>/<proc>`). Zero codegen — a contract change surfaces at compile time across every caller.
- **`orpc.ts`** — `orpc = createTanstackQueryUtils(apiClient)`: per-proc `.queryOptions()` / `.mutationOptions()` / `.infiniteOptions()` / `.key()` for TanStack Query.
- **`queryClient.ts` + `ApiProvider.tsx`** — the app-wide `QueryClient` (local-first defaults: slow `staleTime`, no focus-refetch, mutations don't retry) + `QueryClientProvider` (+ devtools outside prod), mounted once in `app/main.tsx`.
- **`orpcError.ts`** — `resolveOrpcErrorMessage(err, map, fallback)`: the shared detect-code + fallback; each feature supplies only its `code → message` map.

**Which API tool to reach for:**

| Calling… | Use | Why |
|---|---|---|
| a backend proc **1:1**, inside a React component | `orpc.<feature>.<proc>.queryOptions()` / `.mutationOptions()` + `useQuery` / `useMutation` | typed input/output + typed query keys → caching, loading/error state, invalidation for free |
| an **orchestration / multi-step** flow, inside a React component (e.g. `importWebPage` = capture→convert→insert) | `useMutation({ mutationFn })` / `useQuery({ queryFn, queryKey })` — plain `@tanstack/react-query` | it's not a single proc, so there's no `orpc.*` option; you still want the hook's state |
| a backend proc from **non-React** code (orchestration internals, services, tests) | the plain `apiClient.<feature>.<proc>(...)` promise | no React hook context — just the typed call |

`@tanstack/react-query` is the data-fetching library (the hooks, `QueryClient`, provider, devtools, `useQueryClient` / `invalidateQueries`); `@orpc/tanstack-query` is ONLY the adapter that turns an oRPC proc into the `options` object you feed those hooks. They're used together, never one instead of the other. External / static HTTP (font atlases, asset fetches) uses `axios` / `fetch` directly — that's not the backend, so it stays outside this layer.

## House rules

- Components never import from `core/stores/` directly — use a hook in `core/hooks/` (or the property hooks in `ui/properties/hooks/`).
- Writes that should be undoable go through `await doc.atomic('Action name', fn)`. Don't write directly to `sceneGraph.updateComponent` without a label — that produces unlabeled undo items.
- Gestures write to presence during drag, commit on pointerup via `state.commit(label, fn)`. Don't write to the graph per frame.
- No re-export bridges between packages. Import `BaseNode` from `@repo/engine/nodes`, `SceneGraph` from `@repo/engine/scene`, `RGBA` from `@repo/paint`.
- Compound namespaces are the import surface for UI code (`Editor.Shell`, `Toolbar.Button`) — avoid pulling internals (`editor/components/Shell.tsx`) directly.
- React 19 conventions: `use()` for context, ref as a regular prop, no `forwardRef`.
- **`_op` / `op` convention for canonical operations** — each surface op in `core/operations/` is split into two exports: `_op(input)` (pure internal logic, may be imported by sibling operation files for composition) and `op(input)` (public entry point, wraps `_op` in `await doc.atomic(...)`). Exception: `createInstance.ts` keeps `createInstanceSync` (public sync) + `createInstance` (public async) because the renderer adapter requires the synchronous form.

## Testing

Unit + invariant tests run under `node`; component DOM tests run under `jsdom`. Vitest's `projects` API splits the two by file glob (`*.dom.test.tsx` → jsdom). The DOM project uses `@testing-library/user-event` v14+, never `fireEvent` — happy-dom is unusable here because it drops keystrokes when combined with userEvent + React 19 controlled inputs.

`apps/web/__tests__/_test-utils.tsx` exports `renderWithDoc(ui, { setup })` — opens a fresh in-memory `WorkspaceDoc` via `WorkspaceTesting`, wraps the UI in `WorkspaceDocProvider`, returns the `doc` plus a pre-configured `userEvent` instance. Tests assert against `doc.variableStore` / `doc.scene...` rather than callback spies — the integration-style flow (Trophy, not Pyramid). See `.oneagent/rules/testing-conventions.md` for query priority and folder layout.

## Development

From the monorepo root:

```bash
pnpm web:dev            # Vite dev server
pnpm web:test           # vitest run
pnpm web:test:watch
pnpm web:check-types    # tsc -b --noEmit
```

Or from inside `apps/web/`: `pnpm dev`, `pnpm test`, `pnpm build`, `pnpm lint`.
