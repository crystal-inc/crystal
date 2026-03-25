# apps/web

Vite + React single-page editor application. Orchestrates `@repo/engine` (domain model) and `@repo/canvas-renderer` (PixiJS rendering) through Zustand state stores.

**Dependencies:** `@repo/engine`, `@repo/canvas-renderer`, `@repo/ui-kit`, React 19, Zustand, PixiJS, Tailwind CSS

## Architecture

### State Management — Zustand Multi-Store

Six independent Zustand stores, no Redux/Context. Canvas-renderer reads/writes through `CanvasStateProvider` adapter — never imports stores directly.

```
store/
├── scene.ts        — SceneGraph wrapper (nodes, CRUD, snapshot/undo)
├── selection.ts    — selected/hovered node IDs
├── tools.ts        — active tool + sub-tool
├── viewport.ts     — pan/zoom state (persisted)
├── theme.ts        — light/dark + bg pattern (persisted)
└── frameLock.ts    — escape/enter lock constraints
```

**Persistence:** Only `viewport` and `theme` stores use Zustand `persist` middleware.

### Canvas ↔ Store Bridge

```
Zustand stores
    └── stateProvider.ts  ← implements CanvasStateProvider
            └── @repo/canvas-renderer  ← reads/writes via interface
                    └── @repo/engine   ← domain model
```

Key files:
- `features/editor/canvas/utils/stateProvider.ts` — adapter bridging 6 stores to `CanvasStateProvider`
- `features/editor/canvas/utils/setupEngine.ts` — factory assembling `CanvasEngine` with all plugins
- `features/editor/canvas/CanvasRoot.tsx` — React container managing engine lifecycle

### Data Flow

1. Canvas engine polls stores via `CanvasStateProvider` each frame
2. Interactions mutate stores through the provider
3. React components subscribe to store changes via Zustand selectors
4. Property panel edits → store updates → engine picks up on next frame

## Layout

Single-page editor with 4-panel grid layout (`App.tsx`):

```
┌──────────────────────────────────────────┐
│           Mac title bar (8px)            │
├────────┬─────────────────────┬───────────┤
│ Layers │                     │Properties │
│ Panel  │      Canvas         │  Panel    │
│        │                     │           │
├────────┴─────────────────────┴───────────┤
│              Toolbar                     │
└──────────────────────────────────────────┘
```

No router — all navigation is tool/selection-based.

## Features

### Canvas (`features/editor/canvas/`)

Engine lifecycle management + overlay components (DropOverlay, ImagePlacer).

### Toolbar (`features/editor/toolbar/`)

Bottom-center tool selection. Tools defined in `constants/tools.ts`, shortcuts in `constants/shortcuts.ts`.

### Layers Panel (`features/editor/layers/`)

Hierarchical tree view with drag-and-drop reordering. `LayerDragController` computes drop intent (before/after/into) using `elementFromPoint`.

### Properties Panel (`features/editor/properties/`)

Dynamic section rendering based on selected node type. `config.ts` maps `NodeType` → array of visible sections (Transform, Fill, Stroke, CornerRadius, Effects, Appearance, Text, Arrowheads, Image).

### Hierarchy (`features/editor/hierarchy/`)

Node tree manipulation: `moveNode` (world-position-preserving reparent), `insertNode`, `findDropTargetFrame` (with lock integration).

### Locks (`features/editor/locks/`)

Frame lock system preventing unwanted reparenting during drag:
- **Escape lock:** node dragged OUT of frame via layers → canvas drag won't re-absorb
- **Enter lock:** node dragged INTO frame via layers → canvas drag won't pull out

## Entry Point

```
index.html → main.tsx → App.tsx
```

`main.tsx` sets up nanoid ID generator for `@repo/engine` via `setIdGenerator()`.

## Development

```bash
pnpm dev       # Vite dev server
pnpm build     # TypeScript check + Vite build
pnpm lint      # ESLint
```
