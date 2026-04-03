---
name: "@repo/engine architecture"
description: "Architecture and API docs for @repo/engine"
globs: "packages/engine/**"
applyTo: "packages/engine/**"
---

# @repo/engine

Pure TypeScript domain model for a design tool. Zero framework dependencies.

## Architecture

**ECS-inspired component model.** Each node has a `components` bag with required components (`transform`, `appearance`) and optional type-specific components (`fills`, `strokes`, `cornerRadius`, `children`, `text`, `points`, `arrowheads`, `image`, `effects`).

**SceneGraph** is the single stateful class — all CRUD, hierarchy, and snapshot/restore logic lives here. Everything else (geometry, traversal, hierarchy) is pure stateless functions that accept a SceneGraph as parameter.

**Version tracking** — SceneGraph increments a version counter on every mutation. This drives reactivity in consuming layers (e.g., Zustand selectors read `version` to trigger re-renders).

## Entry Points

```
@repo/engine/geometry  — Point, Bounds, ViewportState, transforms, coordinates
@repo/engine/nodes     — BaseNode, components, aliases, guards, factory, presets
@repo/engine/scene     — SceneGraph, traversal (hitTest), hierarchy
```

## Node Component Model

```ts
interface BaseNode {
  id: string;
  type: NodeType;          // 'frame' | 'rect' | 'ellipse' | 'text' | 'line' | 'arrow' | 'image'
  name: string;
  parentId: string | null;
  components: NodeComponents;
}

interface NodeComponents {
  transform: TransformComponent;       // x, y, width, height, rotation (always present)
  appearance: AppearanceComponent;     // opacity, visible, locked, blendMode (always present)
  fills?: FillComponent;               // fills[]
  strokes?: StrokeComponent;           // strokes[]
  cornerRadius?: CornerRadiusComponent; // number | [tl, tr, br, bl]
  children?: ChildrenComponent;        // childrenIds[], clipContent (frames only)
  text?: TextComponent;                // content, fontSize, fontFamily, etc.
  points?: PointsComponent;            // [x,y][] for lines/arrows
  arrowheads?: ArrowheadComponent;     // start/end arrowhead style
  image?: ImageComponent;              // src, fit mode
  effects?: EffectsComponent;          // dropShadow, innerShadow, blur, backgroundBlur
}
```

### Type-narrowed aliases

`FrameNode`, `RectNode`, `EllipseNode`, `TextNode`, `LineNode`, `ArrowNode`, `ImageNode` — each narrows `BaseNode` with required components for that type.

### Guard function

```ts
hasComponent(node, 'fills')  // type-narrows to { components: { fills: FillComponent } }
```

### Factory

```ts
createNode('rect', { x: 10, y: 20, width: 100, height: 50 })  // returns BaseNode with defaults
createImageNode(src, naturalWidth, naturalHeight, worldX, worldY, maxSize)
```

## SceneGraph API

```ts
const graph = new SceneGraph();

// CRUD
graph.addNode(node, parentId?, index?)
graph.removeNode(id)               // recursive — removes descendants
graph.moveNode(id, newParentId, index?)
graph.reorderChildren(parentId, newOrder)
graph.updateNode(id, { name })
graph.updateComponent(id, 'transform', { x: 50 })

// Reads
graph.getNode(id)                  // BaseNode | undefined
graph.getParent(id)                // BaseNode | null
graph.getChildren(id)              // BaseNode[]
graph.getAncestors(id)             // BaseNode[] (up to root)
graph.getDescendants(id)           // BaseNode[] (recursive)
graph.getRootIds()                 // readonly string[]
graph.getAllNodes()                 // ReadonlyMap<string, BaseNode>
graph.getVersion()                 // number (increments on mutations)

// Snapshot
const snap = graph.snapshot()      // deep clone
graph.restore(snap)                // restore from snapshot
```

## Geometry Functions

| Function | Purpose |
|----------|---------|
| `screenToWorld(clientX, clientY, viewport)` | Screen to world coordinates |
| `getWorldTransform(graph, id)` | Accumulated world position + rotation |
| `getNodeWorldBounds(graph, id)` | World-space AABB |
| `overlapsFrame(item, frame, threshold)` | Overlap ratio check for reparenting |
| `computeResize(startNodes, startBounds, handle, delta, modifiers)` | Multi-node resize with shift/alt |
| `computeRotate(startNodes, center, startAngle, cursor, shift)` | Multi-node rotation with 15deg snap |
| `computeScale(startNodes, center, handle, delta, bounds, descendants)` | Uniform scale from handle |
| `computeCombinedBounds(graph, ids)` | AABB of multiple rotated nodes |
| `hitTest(graph, worldPoint, getWorldBounds)` | Depth-first hit testing |
| `findFrameAtPoint(graph, worldX, worldY)` | Find deepest frame at point |
| `findDropTargetFrame(graph, bounds, excludeIds, threshold)` | Find frame for drop reparenting |

## Tests

52 tests covering: node guards, factory, SceneGraph CRUD + snapshot, traversal (hitTest), hierarchy, world transforms, bounds, coordinates, resize/rotate/scale.

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```
