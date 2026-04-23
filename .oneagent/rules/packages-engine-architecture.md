---
name: "@repo/engine architecture"
description: "Architecture and API docs for @repo/engine"
globs: "packages/engine/**"
applyTo: "packages/engine/**"
---

# @repo/engine

Pure TypeScript domain model for the design tool. Zero framework dependencies. Every export is either a type, a pure function, or a small stateful class that takes its dependencies as arguments.

**Dependencies:** `@repo/paint` (colors, fills/strokes/effects), `@repo/shared` (id generation).

## Entry points (subpath exports)

```
@repo/engine/nodes       — BaseNode, components, guards, factory, clone, presets
@repo/engine/scene       — SceneGraph + traversal + hierarchy + serialization
@repo/engine/geometry    — Point, Bounds, transforms, coordinates, resize/rotate/scale
@repo/engine/paths       — bezier paths (boolean ops, smoothing, conversion)
@repo/engine/snapping    — snap targets + snap computation
@repo/engine/variables   — variable types + resolver + binding + migration
```

No top-level barrel (`@repo/engine`). Always import from a subpath.

## Node component model

Every shape is a `BaseNode` with a `components` bag. Two components are always present; others are attached as needed.

```ts
interface BaseNode {
  id: string;
  type: NodeType;         // 'frame' | 'rect' | 'ellipse' | 'text' | 'line' | 'arrow' | 'image'
  name: string;
  parentId: string | null;
  components: NodeComponents;
}

interface NodeComponents {
  // required
  transform: TransformComponent;       // x, y, width, height, rotation
  appearance: AppearanceComponent;     // opacity, visible, locked, blendMode

  // optional — attached per shape type
  fills?: FillComponent;
  strokes?: StrokeComponent;
  cornerRadius?: CornerRadiusComponent;      // number | [tl, tr, br, bl]
  cornerSmoothing?: CornerSmoothingComponent;
  children?: ChildrenComponent;              // frames only
  text?: TextComponent;
  points?: PointsComponent;                  // lines, arrows
  arrowheads?: ArrowheadComponent;
  image?: ImageComponent;
  effects?: EffectsComponent;
  path?: PathComponent;

  // figma-like components (flags on frames, not separate types)
  component?: ComponentComponent;             // { isComponent: true } — marks a variant
  componentSet?: ComponentSetComponent;       // { defaultVariantId } — marks a set
  instance?: InstanceComponent;               // { mainComponentId, activeVariantId }

  // variables
  variableBindings?: VariableBindingsComponent;
  variableModeOverrides?: VariableModeOverridesComponent;
}
```

Components and instances are flags on existing `frame` nodes, not distinct `type` values. Detection via `hasComponent`:

```ts
hasComponent(node, 'fills')          // type-narrows to node with fills
hasComponent(node, 'componentSet')   // node is a component set
hasComponent(node, 'component') && !hasComponent(node, 'componentSet')
                                     // node is a variant (inside a set)
hasComponent(node, 'instance')       // read-only instance of a component
```

Type-narrowed aliases in `nodes/aliases.ts`: `FrameNode`, `RectNode`, `EllipseNode`, `TextNode`, `LineNode`, `ArrowNode`, `ImageNode`.

Factory: `createNode(type, partial)` in `nodes/factory.ts` returns a `BaseNode` with sensible defaults for each type. `createImageNode(src, naturalW, naturalH, x, y, maxSize)` for async image creation.

## SceneGraph

The only stateful class in the package. All CRUD, hierarchy, and snapshot/restore logic lives here. Geometry, traversal, snapping are pure functions that take a `SceneGraph`.

```ts
const graph = new SceneGraph();

// CRUD
graph.addNode(node, parentId?, index?)
graph.removeNode(id)                         // recursive — descendants go too
graph.moveNode(id, newParentId, index?)
graph.reorderChildren(parentId, newOrder)
graph.updateNode(id, { name })
graph.updateComponent(id, 'transform', { x: 50 })
graph.removeComponent(id, key)               // only OptionalComponentKey

// Reads
graph.getNode(id)             // BaseNode | undefined
graph.getParent(id)           // BaseNode | null
graph.getChildren(id)         // BaseNode[]
graph.getAncestors(id)        // BaseNode[] (up to root)
graph.getDescendants(id)      // BaseNode[] (recursive)
graph.getRootIds()            // readonly string[]
graph.getAllNodes()           // ReadonlyMap<string, BaseNode>
graph.getVersion()            // number (increments on mutation)

// Snapshot
graph.snapshot()              // deep clone for tests / in-memory undo
graph.restore(snap)
```

`SceneGraphLike` is a structural interface (`scene/SceneGraphLike.ts`) — geometry/snapping functions accept any object with a matching shape so the Yjs-backed `SceneGraph` from `@repo/workspace` is a drop-in.

`version` increments on every mutation. Reactivity layers (Zustand selectors, `DirtyTracker`) read it as a cheap change signal.

## Hierarchy validation

`canAcceptChild(parent, child, getAncestors?, getDescendants?)` in `nodes/guards.ts` is the single source of truth for **where a node can be placed**. Rules live in a declarative `CHILD_RULES` array — new constraints go there, callers don't change.

Enforced inside `SceneGraph.addNode`, `SceneGraph.moveNode`, and `SceneGraph.resolveValidParent` (walks up to the nearest valid ancestor if the requested parent rejects the child). Also used by the renderer's `findDropTargetFrame`.

`isInertContainer(node)` — currently `componentSet`. Inert containers are skipped by hit testing, snap targeting, and drop-target resolution, but their children are still reachable.

## Geometry (`@repo/engine/geometry`)

Screen ↔ world coordinates, world transforms through nested frames, world-space AABB for rotated nodes, combined bounds for multi-selection, resize/rotate/scale with multi-node and modifier-key behavior (shift = proportional, alt = symmetric).

```ts
screenToWorld(clientX, clientY, viewport)
worldToScreen(worldPoint, viewport)
getWorldTransform(graph, nodeId)              // { x, y, rotation } accumulated through frames
getNodeWorldBounds(graph, nodeId)             // world-space AABB
computeCombinedBounds(graph, ids)             // AABB of a selection

computeResize(startNodes, startBounds, handle, delta, modifiers)
computeRotate(startNodes, center, startAngle, cursor, shift)
computeScale(startNodes, center, handle, delta, bounds, descendants)

overlapsFrame(item, frame, threshold)         // drop-target helper
```

`WorldTransformCache` memoizes world transforms per graph version — reset by the renderer between frames.

## Traversal (`@repo/engine/scene`)

```ts
hitTest(graph, worldPoint, getWorldBounds)    // depth-first; respects isInertContainer
findFrameAtPoint(graph, worldX, worldY)
findDropTargetFrame(graph, bounds, excludeIds, threshold)
```

## Paths (`@repo/engine/paths`)

Bezier paths with boolean operations (union, difference, intersect, exclude), curve smoothing, and conversion helpers between point arrays and SVG-like representations. Used by pen/pencil tools and any shape whose geometry needs direct bezier editing.

## Snapping (`@repo/engine/snapping`)

Pre-computed snap targets (frame edges, guide lines, other nodes) and a matcher that returns the closest snap for a moving bounding box.

```ts
getSnapTargets(graph, excludeIds)    // returns cached targets; skips inert containers
computeSnap(movingBounds, targets, threshold, modifiers)
```

## Variables (`@repo/engine/variables`)

Type system + resolver for design tokens. Owns:

- **Types** (`types.ts`) — `Variable`, `VariableSet`, `VariableMode`, `VariableCollection`, `TypedValue<T>` union (raw / reference / expression / modifier / composite), 12 atomic + 5 composite types.
- **Resolution** (`resolution/`) — `resolveFromContext`, `resolveValue`. Handles references (with cycle detection), math expressions (roundTo/min/max/+-*÷), modifiers (color operations), composite types.
- **Binding** (`binding/`) — `BindingTarget` type + `parseBindingTargetKey`, `writeResolvedValue`, `canBindVariable` (type + scope checks).
- **Migration** (`migration/`) — upgrades older stored variable shapes.

The CRDT-backed storage lives in `@repo/workspace/variables`. This package owns the value semantics.

## Design principles

- Zero framework dependencies. No React, no Zustand, no Yjs.
- `SceneGraph` is the only stateful class. Everything else is a function taking a graph as parameter.
- Guards + `hasComponent` narrow types instead of inheritance. No class-per-shape.
- Reactivity is opt-in — engine exposes `getVersion()`; consumers build their own subscription system (see `@repo/renderer` `DirtyTracker` and `@repo/workspace` `SceneGraph`).
- `deepCloneSubtree` returns clones with empty `childrenIds` — hierarchy is rebuilt from `parentId` on `addNode`. Avoids double-registration.
- Every insertion path routes through `canAcceptChild`. Don't reimplement the rules.

## Testing

```bash
pnpm engine:test
pnpm engine:test:watch
pnpm engine:check-types
```
