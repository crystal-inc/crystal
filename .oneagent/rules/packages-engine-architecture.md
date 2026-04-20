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

## Components & Variants

Design components are implemented as **flags on existing nodes** — no new `NodeType` values. Three optional components in `NodeComponents`:

```ts
component?: ComponentComponent        // { isComponent: true }
componentSet?: ComponentSetComponent   // { defaultVariantId: string }
instance?: InstanceComponent           // { mainComponentId, activeVariantId }
```

### Data structure

Components don't introduce new `NodeType` values. They use the same `type: 'frame'` as regular frames. The difference is **which optional components** are present in the `components` bag. All nodes live in the same flat `Map<string, BaseNode>`:

**ComponentSet** — the outer container that groups variants:
```ts
{
  id: "set1", type: "frame", name: "MyButton", parentId: null,
  components: {
    transform: { x, y, width, height, rotation },
    appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    fills: { fills: [] },                                    // transparent
    children: { childrenIds: ["var1", "var2"], clipContent: false },  // no clipping
    componentSet: { defaultVariantId: "var1" },               // ← marks as set
    component: { isComponent: true },                         // ← also a component (for nesting detection)
  }
}
```

**Variant** — a frame inside the set, holds the actual design:
```ts
{
  id: "var1", type: "frame", name: "Default", parentId: "set1",
  components: {
    transform: { ... },
    appearance: { ... },
    fills: { fills: [] },                                    // transparent wrapper
    children: { childrenIds: ["rect1", "ellipse1"], clipContent: true },
    component: { isComponent: true },                         // ← marks as variant
    // NO componentSet — that's only on the outer set
    // NO instance — that's only on instances
  }
}
```

**Instance** — a read-only reference, has NO children in the graph:
```ts
{
  id: "inst1", type: "frame", name: "MyButton", parentId: null,
  components: {
    transform: { x: 500, y: 100, width: 200, height: 50, rotation: 0 },
    appearance: { ... },
    fills: { fills: [] },
    instance: {                                               // ← marks as instance
      mainComponentId: "set1",                                // points to ComponentSet
      activeVariantId: "var1",                                // which variant to display
    },
    // NO children — renderer handles display via texture snapshots
    // NO component, NO componentSet
  }
}
```

**Children inside a variant** — regular nodes, no special flags:
```ts
{
  id: "rect1", type: "rect", name: "rect", parentId: "var1",
  components: {
    transform: { ... },
    appearance: { ... },
    fills: { fills: [...] },
    strokes: { strokes: [] },
    // NO component, NO instance, NO componentSet — just a regular rect
  }
}
```

The key architectural principle: **the `type` field never changes**. A frame that becomes a component still has `type: "frame"`. Detection is always through `hasComponent(node, 'component')` / `hasComponent(node, 'componentSet')` / `hasComponent(node, 'instance')`.

### How to distinguish node roles

| Check | Meaning |
|-------|---------|
| `hasComponent(node, 'componentSet')` | This is a ComponentSet (outer container) |
| `hasComponent(node, 'component') && !hasComponent(node, 'componentSet')` | This is a variant |
| `hasComponent(node, 'component')` | This is either a variant OR a ComponentSet |
| `hasComponent(node, 'instance')` | This is a read-only instance |
| None of the above | Regular node |

### Creating a component

The conversion depends on what is selected:

- **Frame or wrapper** (node with `ChildrenComponent`) → converted **in-place**. The frame itself becomes the variant — `ComponentComponent` is added directly to it. No new wrapper is created.
- **Primitive** (rect, ellipse, text, etc.) → **wrapped** in a new transparent frame (`fills: []`) which becomes the variant. The primitive becomes a child of that frame.
- **Multiple elements** → always **wrapped** in a new transparent frame, regardless of types.

In all cases, the resulting variant is then wrapped in a ComponentSet.

### Guards

```ts
hasComponent(node, 'component')      // variant or componentSet
hasComponent(node, 'componentSet')   // container of variants
hasComponent(node, 'instance')       // read-only copy
isInertContainer(node)               // true for componentSet — invisible to snap/drop/hit
isInsideComponent(graph, nodeId)     // true if any ancestor has component flag
canAcceptChild(parent, child, getAncestors?, getDescendants?)  // hierarchy validation
```

### Hierarchy validation (`canAcceptChild`)

Single source of truth for **where a node can be placed**. Lives in `nodes/guards.ts` as a declarative `CHILD_RULES` array — to add a new constraint, add a rule to the array, callers don't change.

**When to use:** any code path that inserts or reparents a node. In practice you rarely call it directly — it's enforced inside `SceneGraph.addNode`, `SceneGraph.moveNode`, and `SceneGraph.resolveValidParent`. If a parent rejects the child, the SceneGraph walks up to the nearest valid ancestor (or root) instead of dropping the node.

Also used by `findDropTargetFrame` (hierarchy.ts) so the canvas drop highlight rejects invalid targets.

**Rule of thumb:** if you add a new insertion path (drag, paste, shortcut, programmatic), route it through `SceneGraph` methods — don't reimplement the rules.

### Important behaviors

- `deepCloneSubtree` returns clones with **empty `childrenIds`**. The hierarchy is preserved via `parentId` on each clone — `addNode(clone, clone.parentId)` rebuilds `childrenIds`. This avoids double-registration.
- `isInertContainer` defines nodes invisible to snapping, drop targets, and hit testing. Currently only `componentSet`. Add new inert types to the `INERT_COMPONENT_KEYS` array in `guards.ts`.
- `hitTest` skips inert containers but still traverses their children (so variants inside a ComponentSet are hittable).
- `findFrameAtPoint` and `findDropTargetFrame` skip inert containers for insertion, but `findDropTargetFrame` allows inert containers to accept their own children (variants stay inside their set).

## Variables System

Design tokens / variables system inspired by [Tokens Studio](https://tokens.studio/), following the [W3C Design Tokens Community Group](https://www.designtokens.org/) (DTCG) specification. Supports atomic and composite types, variable references, math expressions, multi-dimensional theming, and live binding to node properties.

### Entry Point

```
@repo/engine/variables  — VariableStore, types, binding, resolution, serialization
```

### Data Model

```ts
interface Variable {
  name: string;
  type: VariableType;              // 'color' | 'dimension' | 'number' | 'boolean' | 'string' | ...
  value: TypedValue<VariableType>; // raw | reference | expression
  description?: string;
  scopes?: string[];               // UI filtering tags (FONT_SIZE, ALL_FILLS, etc.)
}

interface VariableSet {
  id: string;
  name: string;
  variables: Record<string, Variable>; // dot-path → Variable
}
```

**TypedValue\<T\>** — every value knows its kind:
- `{ kind: 'raw', value: ... }` — concrete value (RGBA, number, string, etc.)
- `{ kind: 'reference', path: '...', expectedType: T }` — `{dot.path}` reference to another variable
- `{ kind: 'expression', expr: '...', expectedType: T }` — math expression with `{references}`

**Variable types:** 12 atomic (`color`, `dimension`, `number`, `boolean`, `string`, `opacity`, `fontFamily`, `fontWeight`, `textCase`, `textDecoration`, `duration`, `cubicBezier`) + 5 composite (`typography`, `boxShadow`, `border`, `gradient`, `composition`).

### Modes

Multi-dimensional theming — each collection switches independently:

```
Collection "Color Mode":  [Light*, Dark]       ← one active
Collection "Brand":       [Brand A*, Brand B]  ← one active
```

```ts
interface VariableMode {
  id: string;
  name: string;
  group: string;
  selectedSets: ModeSetConfig[];  // which sets are enabled/source/disabled
}

interface VariableCollection {
  id: string;
  name: string;
  modeIds: string[];
}
```

Modes select which sets are active. When a mode changes, `VariableStore` pre-computes a **flattened context** — O(1) lookup for resolution.

### Node Binding

Variables bind to node properties via `VariableBindingsComponent`:

```ts
variableBindings?: { bindings: Record<string, VariableBinding> }  // targetKey → binding
variableModeOverrides?: { overrides: Record<string, string> }    // collectionId → modeId (per-node)
```

`BindingTarget` defines what can be bound: transform fields, fill/stroke paint+opacity, effect properties, cornerRadius, text properties, appearance opacity.

### Resolution & Propagation

- `resolveValue()` handles raw, reference (with cycle detection), and expression (recursive descent parser with `+−×÷`, `round/ceil/floor`, `{references}`)
- `propagateVariableChange()` — on variable mutation, re-resolves all bound nodes
- `propagateVariableModeChange()` — on mode switch, rebuilds flat context and re-resolves ALL bindings
- Per-node overrides: `VariableModeOverridesComponent` on a frame overrides mode for that subtree

### Serialization (DTCG)

```ts
serializeVariableStore(store)    → SerializedVariableStore (DTCG JSON per set)
deserializeVariableStore(data)   → VariableStore
flattenDTCG(json)                → Record<string, Variable>  (parse DTCG → flat)
unflattenToJSON(variables)       → object                     (flat → nested DTCG)
```

Compatible with `.tokens.json` files ([Tokens Studio](https://tokens.studio/) / [W3C DTCG](https://www.designtokens.org/TR/drafts/format/) standard).

### Scoping

Variables can have scoping tags that restrict where they appear in the picker:
- `canBindVariable(variable, target)` — checks type + scope compatibility
- Dimension scopes: `FONT_SIZE`, `SPACING`, `BORDER_RADIUS`, `WIDTH_HEIGHT`, etc.
- Color scopes: `ALL_FILLS`, `STROKE_COLOR`, `EFFECT_COLOR`, etc.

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

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```
