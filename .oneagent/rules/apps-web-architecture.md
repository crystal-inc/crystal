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
│   │   │   │   ├── editing.ts      — text editing caret + selection range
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
│   │   │   │   ├── variables/             — bind/unbind, apply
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
│   │   │   └── properties/         — Properties.Section, Grid, Stack, Row + sections/ + color/ + fonts/ + inputs/
│   │   │
│   │   └── templates/              — layout compositions (one per UI style)
│   │       └── primary/            — Layout + Toolbar + LayersPanel + PropertiesPanel (default)
│   │
│   ├── variables/                  — variables UI (cross-links into features/editor/)
│   │   ├── manager/                — Variable Manager dialog (list + inspect + json tabs)
│   │   ├── picker/                 — variable binding popover
│   │   ├── modes/                  — mode management modal
│   │   ├── mode-switcher/          — persistent bar above canvas
│   │   └── shared/                 — hooks, components, domain helpers, operations used by all of the above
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
│   └── workspace-picker/           — multi-workspace landing UI (WorkspaceIndex)
│
└── shared/                         — cross-feature utilities
    ├── stores/theme.ts             — light/dark theme (persisted)
    ├── components/                 — reusable shared-scope components
    ├── hooks/                      — shared hooks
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

**`features/variables/`** is organized like a mini-app. `shared/` holds cross-cutting code used by manager + picker + modes + mode-switcher. Operations that mutate only the `VariableStore` (import/export) live in `shared/operations/`. Operations that mutate node bindings live in `editor/core/operations/variables/`.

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

Figma import: `'SECTION'` maps to internal `'section'`. A section nested in a non-section Figma parent is promoted to the document root with absolute coordinates preserved. A section nested inside another section stays nested. `'SECTION_OVERLAY'` (undocumented Figma internal type) maps to `'frame'`.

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

## NODE_TYPE_ICONS — single source of truth

`ui/shared/nodeTypeIcons.ts` exports `NODE_TYPE_ICONS: Record<NodeType, LucideIcon>`. All toolbar tool buttons, the layers panel row icons, and the property panel type indicator read from this map. Add the icon for a new node type here; it propagates everywhere automatically.

## Variables UI

`features/variables/` is split by surface:

- **manager/** — dialog with list + inspect + json tabs, per-type value editors (color + color modifier, number, boolean, text, select, typography, box-shadow, border). Composition and gradient are not first-class types — DTCG `composition` migrates to typography/border/boxShadow on import; gradient/transition/duration/cubicBezier are reported as skipped in the post-import dialog.
- **picker/** — popover to bind a variable to a property. Left-click fans the variable out to **all default targets** for the slot (e.g. binding a `sizing` token from the W field also writes the H slot; binding a `borderWidth` from the stroke side writes every stroke). Right-click reveals the per-target submenu (`@repo/ui-kit/overlays` `ContextMenu.Sub`) for explicit selection.
- **modes/** — create/edit modes + collections.
- **mode-switcher/** — persistent bar above the canvas, switches active mode per collection.
- **shared/** — hooks (`useVariables`, `useNodeVariableBindings`, `useDetachOnEdit`, `useModeOverrides`, `useApplyVariable`, `useStableTargetKey`, `useVariablePicker`), components, domain helpers, operations. Variable values store source strings (engine: `AnyVariableValue` / `PrimitiveVariableValue<T>`), so editors send raw strings — `parseSource` dispatches at resolve time and `narrowDimension` handles `rem`/`em`/`%` unit conversion downstream.

All variable writes route through `await doc.atomic(...)` so rename/bind/unbind become single undo steps. The `rename-with-consumers` operation (`shared/operations/renameConsumers.ts`) rewrites every `{ref}` and `$ref` reference in other variables AND every node binding inside one atomic action (delegates to engine's `rewriteRefsInVariableValue`).

Type vocabulary in the picker is grouped: **Color**, **Dimension** (sizing / spacing / borderRadius / borderWidth / dimension), **Typography** (fontSize / lineHeight / letterSpacing / paragraphSpacing / paragraphIndent / fontFamily / fontWeight / textCase / textDecoration), **Composite** (typography / boxShadow / border), **Other** (string / number / boolean / opacity / asset). Scope picker is per-type — only scopes the engine recognises for the type appear, with `NONE` (no restriction) and `ALL_SCOPES` (every applicable slot) leading the list.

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
