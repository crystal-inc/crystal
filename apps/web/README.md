# apps/web

Vite + React single-page editor application. Orchestrates `@repo/engine` (domain model) and `@repo/renderer` (PixiJS rendering) through Zustand state stores.

**Dependencies:** `@repo/engine`, `@repo/renderer`, `@repo/ui-kit`, React 19, Zustand, PixiJS, Tailwind CSS

## Architecture

### Three-Layer UI Architecture

The editor UI is built on a compound component architecture with three layers:

```
Layer 1: Hooks         — 100% shared, all domain logic (wraps Zustand stores)
Layer 2: Compounds     — shared UI structure API (zero domain logic, React Context)
Layer 3: Templates     — pure layout composition (one per design tool style)
```

**Hooks** (`core/hooks/`) wrap Zustand stores and expose clean interfaces. Components never import stores directly.

**Compound components** (`ui/`) are structural containers managing layout concerns (collapse, resize, orientation). They use React Context internally and have zero domain logic. Each family follows the `{ state, actions, meta }` context pattern with guarded hooks.

**Templates** (`templates/`) compose shared compounds and tools into a specific layout. Switching UI style = swapping one template. Templates can contain light wiring logic (reading selection state to decide which sections to show) but never define new domain logic.

```
features/editor/
  core/              — shared hooks, constants, utilities
  ui/                — compound component families
    editor/          — Editor.Provider, Shell, TopBar, Content, Canvas
    toolbar/         — Toolbar.Provider, Bar, Group, Button, Menu, Separator
    panel/           — Panel.Provider, Root, Header, Body, Tabs, Tab
    layers/          — Layers.Provider, Tree, Row, DragRow, Pages
    properties/      — Properties.Section, Grid, Stack, Row + property hooks
  templates/
    primary/           — PrimaryLayout (current default)
  canvas/            — PixiJS engine lifecycle + overlays
  scene/             — scene stores + operations
  shared/            — Zustand stores + utilities
```

### Compound Component Pattern

Each compound family follows the same pattern:

- Single context per family with `{ state, actions, meta }` shape (`null` default)
- Explicit `.Provider` component separate from root DOM component
- Guarded hook with descriptive error: `useXContext()` throws if used outside Provider
- React 19: `use()` instead of `useContext()`, ref as regular prop
- Namespace export: `export const Editor = { Provider, Shell, ... } as const`

Example:
```tsx
<Editor.Provider>
  <Editor.Shell>
    <Editor.Content>
      <Panel.Provider side="left" defaultWidth={240}>
        <Panel.Root>
          <Layers.Provider>
            <Layers.Tree />
          </Layers.Provider>
        </Panel.Root>
      </Panel.Provider>
      <Editor.Canvas />
    </Editor.Content>
  </Editor.Shell>
</Editor.Provider>
```

### Toolbar.Menu Compound

`Toolbar.Menu` supports expandable dropdown menus via sub-compounds:

```tsx
<Toolbar.Menu active={activeTool === 'move'} onPrimaryClick={() => setTool('move')}>
  <Toolbar.Menu.Trigger><MoveMenuTrigger /></Toolbar.Menu.Trigger>
  <Toolbar.Menu.Items>
    <MoveTool />    {/* Toolbar.Button — renders as dropdown item inside Menu */}
    <HandTool />
  </Toolbar.Menu.Items>
</Toolbar.Menu>
```

`Toolbar.Button` detects if it's inside a `Menu.Items` via context and renders as a dropdown item row (with label + shortcut badge) instead of a standalone icon button.

### State Management — Zustand Multi-Store

Six independent Zustand stores, wrapped by core hooks. Renderer reads/writes through `CanvasStateProvider` adapter — never imports stores directly.

```
shared/stores/
├── tools.ts        — active tool + sub-tool        → useTool()
├── viewport.ts     — pan/zoom state (persisted)     → useViewport()
├── theme.ts        — light/dark + bg (persisted)    → useTheme()
scene/stores/
├── scene.ts        — SceneGraph wrapper (nodes, CRUD) → useScene()
├── selection.ts    — selected/hovered node IDs       → useSelection()
└── frameLock.ts    — escape/enter lock constraints
```

### Canvas ↔ Store Bridge

```
Zustand stores
    └── stateProvider.ts  ← implements CanvasStateProvider
            └── @repo/renderer  ← reads/writes via interface
                    └── @repo/engine   ← domain model
```

Key files:
- `features/editor/canvas/utils/stateProvider.ts` — adapter bridging 6 stores to `CanvasStateProvider`
- `features/editor/canvas/utils/setupEngine.ts` — factory assembling `CanvasEngine` with all plugins
- `features/editor/ui/editor/components/Canvas.tsx` — wraps `CanvasRoot` in the compound system

### Data Flow

1. Canvas engine polls stores via `CanvasStateProvider` each frame
2. Interactions mutate stores through the provider
3. React components subscribe to store changes via core hooks (Zustand selectors internally)
4. Property panel edits → hook setters → store updates → engine picks up on next frame

## Layout

Default layout (Primary template) — floating bottom-center toolbar:

```
┌──────────────────────────────────────────┐
│           Mac title bar (8px)            │
├────────┬─────────────────────┬───────────┤
│ Layers │                     │Properties │
│ Panel  │      Canvas         │  Panel    │
│        │                     │           │
├────────┴─────────────────────┴───────────┤
│              Toolbar (floating)          │
└──────────────────────────────────────────┘
```

No router — all navigation is tool/selection-based.

## Features

### Core Hooks (`core/hooks/`)

Wrap Zustand stores: `useTool`, `useSelection`, `useScene`, `useViewport`, `useTheme`, `useToolShortcuts`.

### Shared Tool Components (`ui/toolbar/tools/`)

Each tool = hook + compound. Reusable across all templates: `MoveTool`, `HandTool`, `FrameTool`, `SliceTool`, `RectangleTool`, `EllipseTool`, `LineTool`, `ArrowTool`, `ImageTool`, `PenTool`, `TextTool`, `CommentTool`, `ComponentsTool`.

### Shared Property Sections (`ui/properties/sections/`)

Each section = property hook + Properties compound layout: `TransformInputs`, `FillInputs`, `StrokeInputs`, `TextInputs`, `CornerRadiusInputs`, `EffectsInputs`, `AppearanceInputs`, `ArrowheadInputs`, `ImageInputs`, `BackgroundInputs`, `NodeNameInput`, `FramePresetsGrid`, `MultiSelectionInfo`.

### Canvas (`canvas/`)

Engine lifecycle management + overlay components (DropOverlay, ImagePlacer).

### Locks (`scene/operations/locks.ts`)

Frame lock system preventing unwanted reparenting during drag:
- **Escape lock:** node dragged OUT of frame via layers → canvas drag won't re-absorb
- **Enter lock:** node dragged INTO frame via layers → canvas drag won't pull out
- **Release:** `tryReleaseLock` conditionally clears based on overlap (escape: clears when no overlap, enter: clears when overlap)

## Entry Point

```
index.html → main.tsx → App.tsx → PrimaryLayout (from templates/primary/)
```

`main.tsx` sets up nanoid ID generator for `@repo/engine` via `setIdGenerator()`.

## Development

```bash
pnpm dev       # Vite dev server
pnpm build     # TypeScript check + Vite build
pnpm lint      # ESLint
```
