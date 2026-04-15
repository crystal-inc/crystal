---
name: "@repo/renderer architecture"
description: "Architecture and API docs for @repo/renderer"
globs: "packages/renderer/**"
applyTo: "packages/renderer/**"
---

# @repo/renderer

PixiJS-based canvas rendering engine for a design tool. Plugin-based architecture with dependency inversion — no direct state management imports.

**Dependencies:** `@repo/engine` (domain model), `pixi.js` (rendering)

## Architecture

### Dependency Inversion via CanvasStateProvider

The renderer never imports Zustand or any state management library. All reads and writes go through the `CanvasStateProvider` interface — the consuming app (e.g., `apps/web`) provides an adapter that bridges its state stores to this interface.

```
apps/web (Zustand stores)
    └── stateProvider.ts  ← implements CanvasStateProvider
            └── @repo/renderer  ← reads/writes via interface
                    └── @repo/engine   ← domain model
```

### Plugin-Based Three-Layer Architecture

All extensions implement `EnginePlugin` (name + init + destroy). The engine has three layers:

```
CanvasEngine
├── SystemLayer      — per-frame logic (viewport sync, cursor)
├── InteractionLayer — priority-based input routing (pointer, keyboard)
└── RenderingLayer   — conditional rendering based on DirtyFlags
```

### CanvasEngine Orchestrator

Thin orchestrator that:
1. Creates PixiJS Application with 3 Container layers (background, content, ui)
2. Initializes DirtyTracker + EngineContext
3. Calls `initAll()` on all three layers
4. Runs a manual rAF loop: `poll() → flush() → systems.update() → rendering.render(dirty)`
5. Routes pointer events to InteractionLayer

```ts
const engine = new CanvasEngine();
engine.systems.register(new ViewportManager());
engine.rendering.register(new NodeSyncRenderer(shapeFactory));
engine.interactions.register(new NavigationHandler());
await engine.init(containerDiv, stateProvider);
// ...
engine.destroy();
```

## EngineContext

Every plugin receives this on `init()`:

```ts
interface EngineContext {
  app: Application;              // PixiJS app
  canvas: HTMLCanvasElement;
  layers: {
    background: Container;       // dot grid, bg color
    content: Container;          // scene nodes (affected by viewport transform)
    ui: Container;               // selection handles, labels (screen-space)
  };
  state: CanvasStateProvider;    // all state reads/writes
  dirtyTracker: {
    flush(): DirtyFlags;
    markAll(): void;
    markNode(id: string): void;  // targeted re-render
  };
  getRenderer<T>(name: string): T | undefined;  // cross-plugin access
}
```

## DirtyTracker

Poll-based change detection. Compares SceneGraph version, viewport, selection, tool, and theme snapshots each frame.

```ts
interface DirtyFlags {
  isEmpty: boolean;
  nodes: Set<string>;    // dirty node IDs, '__all__' = full sync
  viewport: boolean;
  selection: boolean;
  background: boolean;
  cursor: boolean;
}
```

- `poll()` — diffs current state vs snapshot, sets flags
- `flush()` — returns flags and resets
- `markNode(id)` — targeted dirty marking from interactions
- `markAll()` — force full repaint

## Systems

Implement `EngineSystem` (EnginePlugin + `update()`). Called every frame.

| System | Responsibility |
|--------|---------------|
| `ViewportManager` | Syncs viewport state (x, y, scale) to content layer transform |
| `CursorManager` | Maps active tool to CSS cursor. Supports temporary cursor override |
| `ComponentSetResizer` | Auto-resizes ComponentSet to fit variant children + padding. Skips when graph version unchanged |

## Components & Instances (Rendering)

### InstanceRenderer

Separate rendering plugin (registered after `NodeSyncRenderer`). Instances have no children in the scene graph — `InstanceRenderer` mirrors variant content via texture snapshots:

1. After `NodeSyncRenderer` updates variant shapes, `InstanceRenderer` runs
2. For each instance: finds the active variant's shape, calls `renderer.generateTexture(container)` to create a GPU texture
3. Creates a `Sprite(texture)` in the instance's child container
4. Textures are **cached per variant** — multiple instances of the same variant share one texture
5. Regeneration only happens when the variant or its descendants are in `DirtyFlags`

### DashedBorder trait

Renders the ComponentSet outline as a dashed border. When >1 variant:

- Computes **rectilinear union** of variant rects (with padding) — produces an L/staircase shape
- Groups bands with similar edges (threshold-based) to avoid notches between aligned variants
- Draws dashed lines along straight segments, solid rounded arcs at corners
- When only 1 variant: no border shown

### ComponentSetResizer system

Runs every frame (when graph version changed). For each ComponentSet:
- Computes local bounding box of variant children + padding (`COMPONENT_SET_PADDING`)
- Adjusts ComponentSet position and size, shifts variant local coords to keep world positions stable

### Interaction helpers

| Helper | Purpose |
|--------|---------|
| `DuplicateOnDrag` | Alt+drag: variant → create instance, ComponentSet → deep clone, regular node → deep clone |
| `MultiSelectDrag` | Caches start positions of all selected nodes, moves them by same delta |
| `DragSnapHelper` | Computes snap on combined bounding box of all dragged nodes |

### Keyboard shortcuts (`shortcuts/`)

Declarative shortcut system. `shortcuts.ts` defines array of `{ key, modifiers, action }`. `KeyboardHandler` dispatches matches. Key matching uses `e.code` as fallback for `e.key` (macOS Alt changes key to special characters).

### isInertContainer

ComponentSets are invisible to snapping, drop targets, and hit testing (via `isInertContainer` guard in engine). `hitTest` skips them as targets but traverses their children. `getSnapTargets` excludes them from snap targets and parent snapping.

## Interactions

### InteractionLayer

Priority-based routing. On `pointerdown`, iterates handlers by priority (highest first), calls `canHandle()`, routes to the first match. Tracks active handler for `pointermove`/`pointerup`.

### Handlers vs Gestures

```
interactions/
├── InteractionLayer.ts       — routing + InputHandler interface
├── CanvasInteraction.ts      — gesture interface (world-space coords)
├── handlers/                 — top-level InputHandler implementations
│   ├── NavigationHandler     — pan/zoom (priority 100)
│   ├── CreationHandler       — draw new shapes (priority 75)
│   ├── SelectionHandler      — bridges to gesture chain (priority 50)
│   ├── KeyboardHandler       — delete/backspace (priority 0)
│   └── ClipboardHandler      — paste/drop images (priority 0)
├── gestures/                 — CanvasInteraction implementations
│   ├── CornerRadiusInteraction
│   ├── TransformInteraction  — resize/rotate/scale handles
│   ├── NodeDragInteraction/  — co-located folder: main file + its internal pieces
│   │   ├── _NodeDragInteraction  — the gesture (coordinator)
│   │   ├── MultiSelectDrag       — start positions + move others by delta
│   │   ├── DragSnapHelper        — snap on combined bounding box
│   │   ├── DropHighlight         — frame highlight during drag
│   │   ├── FrameEnterDwell       — dwell timer before reparent
│   │   ├── AltDragDuplicator     — deferred alt-drag duplication
│   │   └── DuplicateOnDrag       — clone / createInstance dispatch
│   └── MarqueeInteraction    — rubber-band selection
└── helpers/
    └── DragTracker           — generic pointer tracker (start + delta + threshold)
```

**Handlers** receive raw `(PointerEvent, HTMLCanvasElement)`.
**Gestures** receive `(PointerEvent, worldPoint: Point, canvasRect: DOMRect)`.
**SelectionHandler** bridges between them — converts screen coords to world coords via `screenToWorld()`, then chains gestures: CornerRadius → Transform → NodeDrag → Marquee.

## Rendering

### BaseRenderer

```ts
abstract class BaseRenderer implements EnginePlugin {
  abstract shouldUpdate(dirty: DirtyFlags): boolean;  // check if this renderer needs work
  abstract update(dirty: DirtyFlags): void;           // do the work
}
```

### Renderers

| Renderer | Layer | Triggers on |
|----------|-------|-------------|
| `BackgroundRenderer` | background | viewport, background |
| `NodeSyncRenderer` | content | nodes |
| `SelectionRenderer` | ui | selection, nodes, viewport |
| `MarqueeRenderer` | ui | imperative (setMarquee) |
| `CornerRadiusRenderer` | ui | selection, nodes, viewport |
| `CreationPreviewRenderer` | ui | imperative (setPreview) |
| `helpers/SizeLabel` | — | helper used by SelectionRenderer |

### NodeSyncRenderer

The core renderer. Maintains a `Map<string, BaseShape>` mirroring the SceneGraph:
- Creates shapes via `ShapeFactory` for new nodes
- Calls `shape.update(node)` for changed nodes
- Destroys shapes for removed nodes
- Traverses rootIds → children recursively, mounting shapes to correct parent containers
- FrameShape exposes `getChildContainer()` for nesting children under clip mask

## Shapes

### BaseShape (Template Method Pattern)

```ts
abstract class BaseShape {
  container: Container;       // root container for this shape

  init()                      // applyTransform → onCreate → applyEffects
  update(node)                // applyTransform → onUpdate → applyEffects
  destroy()                   // onDestroy → container.destroy

  protected redraw()          // graphics.clear → drawFills → drawStrokes
  protected drawFills()       // iterates fills[], calls drawShape(g) per fill
  protected drawStrokes()     // iterates strokes[], calls drawShape(g, inset) per stroke
  protected abstract drawShape(g: Graphics, inset?: number): void;  // geometry only
}
```

Subclasses implement **only** `drawShape()` with the geometry. BaseShape handles transforms, fills, strokes, and effects.

### Shape Classes

| Shape | Notes |
|-------|-------|
| `RectShape` | drawRoundedRect with corner radius + inset |
| `EllipseShape` | g.ellipse with inset-adjusted radii |
| `FrameShape` | ClipRegion trait for child clipping + Text label |
| `TextShape` | PixiJS Text child, drawShape is no-op |
| `LineShape` | Overrides redraw (strokes only, no fills) |
| `ArrowShape` | Custom drawArrow with arrowhead geometry |
| `ImageShape` | ImageLoader trait for async texture loading |

### ShapeFactory

Registry pattern. `apps/web` registers all shape constructors during engine setup:

```ts
const factory = new ShapeFactory();
factory.register('rect', RectShape);
factory.register('frame', FrameShape);
// ...
```

### Traits

- **ClipRegion** — manages child container + Graphics mask for `clipContent` frames
- **ImageLoader** — async texture loading, sprite creation, fit modes (fill/contain/cover)

## Config

All canvas constants live in `config.ts` — exported via `@repo/renderer/config`:

`DOT_SPACING`, `SELECTION_HANDLE_SIZE`, `CORNER_RADIUS_*`, `MIN_SCALE`, `MAX_SCALE`, `ZOOM_SENSITIVITY`, `MIN_DRAG_THRESHOLD`, `DROP_OVERLAP_THRESHOLD`, `FRAME_ENTER_DELAY`, `PANEL_WIDTH`, etc.

## Tests

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```
