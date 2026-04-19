---
name: "web architecture"
description: "Architecture and API docs for web"
globs: "apps/web/**"
applyTo: "apps/web/**"
---

# apps/web

Vite + React single-page editor application. Orchestrates `@repo/engine` (domain model), `@repo/renderer` (PixiJS rendering), and `@repo/paint` (color/style types) through Zustand state stores.

**Dependencies:** `@repo/engine`, `@repo/renderer`, `@repo/paint`, `@repo/ui-kit`, React 19, Zustand, Tailwind CSS

## Architecture

### Directory Structure

```
features/editor/
  core/                    — ALL shared logic, state, and infrastructure
    hooks/                 — React hooks wrapping stores (useTool, useSelection, etc.)
    stores/                — ALL Zustand stores (scene, selection, tools, viewport, theme, frameLock)
    constants/             — shared constants (tools, shortcuts, elementSections, blendOptions)
    operations/            — imperative scene operations (insertNode, moveNode, locks)
    engine/                — PixiJS bridge (setupEngine, stateProvider)
    utils/                 — shared utilities (imagePicker, image, createFrameFromPreset)
    types/                 — shared TypeScript types (tools, theme)

  ui/                      — compound component families (zero domain logic)
    editor/                — Editor.Provider, Shell, TopBar, Content, Canvas
      components/          — compound sub-components
      canvas/              — canvas UI (DropOverlay, ImagePlacer, CanvasContext)
    toolbar/               — Toolbar.Provider, Bar, Group, Button, Menu, Separator
      components/          — compound sub-components
      tools/               — shared tool buttons (MoveTool, PenTool, etc.)
      triggers/            — menu trigger icons (MoveMenuTrigger, etc.)
      hooks/               — toolbar-specific hooks
    panel/                 — Panel.Provider, Root, Header, Body, Tabs, Tab
    layers/                — Layers.Provider, Tree, Row, DragRow, Pages
    properties/            — Properties.Section, Grid, Stack, Row
      sections/            — shared property inputs (FillInputs, TransformInputs, etc.)
      hooks/               — property hooks (useFill, useTransform, etc.)
      color/               — domain color components (DocumentColors, ColorStylesPanel)

  templates/               — layout compositions (one per UI style)
    primary/               — default layout (PrimaryLayout)
```

### What goes where

**`core/`** is the single source of truth for all shared logic and state. Everything a UI component needs to function — stores, hooks, operations, constants, utilities, engine infrastructure — lives here. No UI code. No React components (except hooks). If it's logic, data, or infrastructure, it goes in `core/`.

- **`core/stores/`** — ALL Zustand stores. One file per store. This is the only place Zustand is imported as `create()`.
- **`core/hooks/`** — React hooks that wrap stores and provide clean interfaces. Components import hooks, not stores directly. Exception: property hooks in `ui/properties/hooks/` use granular store selectors for performance.
- **`core/operations/`** — Imperative functions that mutate stores outside React render cycle. Used by drag handlers, keyboard shortcuts, canvas interactions.
- **`core/engine/`** — PixiJS infrastructure. `setupEngine.ts` assembles the CanvasEngine with all plugins. `stateProvider.ts` bridges Zustand stores to the renderer's `CanvasStateProvider` interface. This is the only place that legitimately imports all stores at once.
- **`core/constants/`** — Shared config: tool definitions, keyboard shortcuts, node-type-to-section mappings, blend mode options.
- **`core/utils/`** — Pure utility functions. No store imports (or imperative `getState()` only).
- **`core/types/`** — Shared TypeScript type definitions.

**`ui/`** contains compound component families. Zero domain logic — purely structural UI containers with React Context. Each family has its own `context/`, `components/`, and optionally `hooks/` directories. Exported as namespace objects (`Editor`, `Toolbar`, `Panel`, `Layers`, `Properties`).

- **`ui/editor/`** — Shell layout for the viewport. `Editor.Canvas` is a fully composed compound that includes the PixiJS canvas, drop overlay, and image placer.
- **`ui/toolbar/`** — Tool buttons, menus with long-press dropdown, keyboard shortcut badges. `tools/` and `triggers/` are shared across all templates.
- **`ui/panel/`** — Generic collapsible/resizable panel container.
- **`ui/layers/`** — Hierarchical layer tree with drag-and-drop.
- **`ui/properties/`** — Property section layout primitives + shared input sections + property hooks. The `color/` subdirectory has domain components that import stores (DocumentColors, ColorStylesPanel).

**`templates/`** compose shared compounds into a specific layout. Switching UI style = swapping one template. Templates can contain light wiring logic (reading selection state to decide which sections to show) but never define new domain logic.

### Three-Layer UI Architecture

```
Layer 1: Core Hooks    — 100% shared, all domain logic (wraps Zustand stores)
Layer 2: Compounds     — shared UI structure API (zero domain logic, React Context)
Layer 3: Templates     — pure layout composition (one per design tool style)
```

### Compound Component Pattern

Each compound family follows the same pattern:

- Single context per family with `{ state, actions, meta }` shape (`null` default)
- Explicit `.Provider` component separate from root DOM component
- Guarded hook with descriptive error: `useXContext()` throws if used outside Provider
- React 19: `use()` instead of `useContext()`, ref as regular prop
- Namespace export: `export const Editor = { Provider, Shell, ... } as const`

### Scene Hooks (granular subscriptions)

```
useSceneActions()         — stable function refs, zero re-renders
useSceneWithStructure()   — actions + re-renders on add/remove/reparent
useSceneWithVersion()     — actions + re-renders on every change (use sparingly)
```

### Zustand Stores

All stores live in `core/stores/`. Six independent stores:

| Store | File | Hook | Purpose |
|-------|------|------|---------|
| Scene | `scene.ts` | `useSceneActions()` | SceneGraph wrapper, node CRUD, colorStyles |
| Selection | `selection.ts` | `useSelection()` | selectedIds, hoveredId, editingPathId |
| Tools | `tools.ts` | `useTool()` | activeTool, activeSubTools, pendingImage |
| Viewport | `viewport.ts` | `useViewport()` | pan/zoom (persisted to localStorage) |
| Theme | `theme.ts` | `useTheme()` | light/dark, background pattern/color (persisted) |
| Frame Lock | `frameLock.ts` | — | escape/enter lock constraints for drag |

### Canvas ↔ Store Bridge

```
core/stores/ (Zustand)
    └── core/engine/stateProvider.ts  ← implements CanvasStateProvider
            └── @repo/renderer  ← reads/writes via interface
                    └── @repo/engine   ← domain model
```

### Data Flow

1. Canvas engine polls stores via `CanvasStateProvider` each frame
2. Interactions mutate stores through the provider
3. React components subscribe to store changes via core hooks (Zustand selectors internally)
4. Property panel edits → hook setters → store updates → engine picks up on next frame

### Frame Locks (`core/operations/locks.ts`)

Prevents unwanted reparenting during drag:
- **Escape lock:** node dragged OUT of frame via layers → canvas drag won't re-absorb
- **Enter lock:** node dragged INTO frame via layers → canvas drag won't pull out
- **Release:** `tryReleaseLock` conditionally clears based on overlap

## Components & Variants

### Operations (`core/operations/component-nodes/`)

| Operation | Trigger | Behavior |
|-----------|---------|----------|
| `createComponent()` | `⌥⌘K` shortcut | **Frame/wrapper → in-place** (no new wrapper, frame becomes variant directly). **Primitive → wrapped** in transparent frame. **Multi-selection → always wrapped**. Result is always placed inside a ComponentSet. Blocked if selection is already a component or inside one. |
| `addVariant(setId)` | "Add Variant" button | Deep clones last variant, positions it next to the original. ComponentSetResizer auto-adjusts set size. |
| `createInstance(setId, position, variantId?)` | Alt+drag, copy-paste | Creates frame with `InstanceComponent`. Optional `variantId` sets active variant (defaults to `defaultVariantId`). Skips insertion inside any component. |
| `detachInstance(instanceId)` | "Detach Instance" button | Clones active variant's children into instance, removes `InstanceComponent`. Becomes regular frame. |

### Copy-paste & duplication behavior

| Source | ⌘C+⌘V / Alt+drag |
|--------|-------------------|
| Variant | Creates instance with that variant active |
| ComponentSet (from layers) | Deep clones entire set |
| Regular node | Deep clones |

### Selection behavior

- **Single click** on canvas → selects variant (not ComponentSet). `resolveComponentHitTarget` bubbles up to nearest variant.
- **Double click** → enters component, selects child directly.
- **ComponentSet** is only selectable via the layers panel.
- If ComponentSet is selected (from layers) and user clicks on a variant → drags the whole set (ancestor check in `NodeDragInteraction`).

### Properties panel

`useComponentSection` hook uses a Zustand selector that returns `componentType` string (`'none' | 'instance' | 'componentSet' | 'component'`). Re-renders only when the type changes — avoids `useSceneStore(s => s.version)` pattern which React can optimize away as unused.

Shows different UI per type:
- **Instance** → variant dropdown, "Detach Instance", "Go to Component"
- **ComponentSet** → variant list, "Add Variant"
- **Variant** → "Add Variant"

### Layers panel

- `buildFlatItems` uses `resolveChildrenIds` — instances show variant's children (read-only).
- Keys are prefixed with `instanceId:` (propagated through entire subtree) to avoid React key collisions with real variant nodes.
- Collapse state uses node ID (not prefixed key).
- Icons: `Component` (Lucide) for ComponentSet, `Diamond` (filled) for variant, `Diamond` (outline) for instance.

### Delete behavior

Deleting the last variant (or all selected variants) automatically removes the parent ComponentSet.

### CanvasStateProvider bridge

Added methods: `createComponentFromSelection()`, `createInstance(setId, position, variantId?)`, `removeComponent(nodeId, key)`.

## Variables Feature

Design tokens / variables UI inspired by [Tokens Studio](https://tokens.studio/), following the [W3C DTCG](https://www.designtokens.org/) spec. Organized as a standalone feature at `features/variables/` with cross-feature imports to `features/editor/`.

### Directory Structure

```
features/variables/
├── manager/              — Variable Manager dialog (CRUD, tabs, search)
│   ├── components/       — VariableManager, SetsSidebar, VariableList, InspectView, JsonView, SearchResults
│   │   └── value-inputs/ — Type-specific editors (Color, Number, Typography, BoxShadow, Border, Gradient, Composition)
│   └── hooks/            — useInspectBindings
├── picker/               — Variable binding popover (select variable for a property)
│   ├── components/       — VariablePicker, PickerVariableList, PickerVariableRow
│   └── hooks/            — usePickerFilter (uses canBindVariable for type+scope filtering)
├── shared/               — Cross-cutting code used by manager, picker, themes, and editor properties
│   ├── components/       — VariableBindTrigger, ValuePreview, ReferenceInput
│   ├── hooks/            — useVariables, useNodeBindings, useAutoDetach, useThemeOverrides
│   ├── operations/       — importExport (VariableStore-only mutations)
│   └── constants/        — type groups, labels, options
├── themes/               — Theme management modal (create/edit themes + groups)
└── theme-switcher/       — Persistent bar above canvas for quick theme switching
```

### Cross-Feature Dependencies

```
features/editor/ui/properties/       →  features/variables/shared/
features/editor/templates/primary/   →  features/variables/shared/
features/variables/*                 →  features/editor/core/ (stores)
```

### Variable Manager

Dialog with three tabs:
- **List** — browse/edit variables by set, global search across all sets, context menu (rename/duplicate/delete) on sets
- **Inspect** — shows all variable bindings on selected node, optional "deep" mode includes descendants, click-to-navigate to variable definition
- **JSON** — read-only DTCG JSON preview with copy-to-clipboard

Import/Export buttons in header: import accepts `.json`/`.tokens`/`.tokens.json`, export generates `.tokens.json`.

### Property Binding

Variables bind to node properties via `PropertyInput`/`ColorInput` with `nodeId` + `target` props. Supported in: fills, strokes, effects, transform, appearance, cornerRadius, text. Each input shows a `{x}` icon on hover → opens VariablePicker → bind/unbind.

Auto-detach: `useDetachOnEdit(nodeId)` returns a `detach(target)` function — called before manual property edits to remove the binding.

### Per-Node Theme Overrides

`ThemeOverrideSection` in properties panel (visible on frames when theme groups exist). Dropdown per theme group to override the active theme for that frame and descendants. Uses `useThemeOverrides(nodeId)` hook.

### Operations Split

| Location | Scope |
|----------|-------|
| `editor/core/operations/variables/` | Operations that mutate scene graph nodes (bind/unbind) |
| `variables/shared/operations/` | Operations that mutate only VariableStore (import/export) |

### Reactivity Pattern

- **Per-node version**: `useSceneStore((s) => s.getNodeVersion(nodeId))` for surgical re-renders in property hooks and binding hooks
- **Workspace version**: `useWorkspaceStore((s) => s.wsVersion)` for variable set/theme changes
- **React Compiler safe**: `useMemo` + `getState()` + `new Map()` snapshots to avoid stale mutable references

## Entry Point

```
index.html → main.tsx → App.tsx → PrimaryLayout (from templates/primary/)
```

## Development

```bash
pnpm dev        # Vite dev server
pnpm test       # run tests
pnpm test:watch # watch mode
```
