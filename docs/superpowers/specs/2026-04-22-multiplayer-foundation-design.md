# Multiplayer-Ready Data Model Foundation — Design

> **Scope:** Replace the in-memory scene graph and variable store with Yjs-backed CRDT primitives. Single-user only — no server, no network, no sync. The end state is "app works the same but every mutation produces a CRDT op."
> **Baseline:** Architecture after variables refactor (commit `7ab4c83`).

---

## 0. Ground rules

**The app is not in production.** No users, no stored data we care about, no shipped versions. Consequences:

- **We change anything.** If a class, hook, test, or file needs to go, it goes. We do not preserve deprecated APIs, parallel code paths, or compatibility shims.
- **Old IndexedDB documents are abandoned.** Fresh start. Nothing in the codebase reads the old storage format after this refactor.
- **Public API of `SceneGraph` / `VariableStore` / `Workspace` stays the same** only because that minimizes pointless churn in `apps/web` and `@repo/renderer` — not because we owe backward compatibility to anyone.
- **If something should be deleted, delete it.** If something should be renamed, rename it. Don't leave dead code around "just in case."

The only contract: **after the refactor, the app runs, all current features work, and tests pass against the new implementation.** Anything else is negotiable.

## 0.1 Why Yjs

After evaluating Yjs v13, Yjs v14-rc, Loro, and Automerge: Yjs v13 wins on ecosystem maturity (`y-indexeddb`, `y-websocket`, `y-protocols/awareness` all stable), production adoption, and built-in `Y.UndoManager` with multiplayer-aware semantics. Move-operation gap solved via fractional indexing (Figma's approach).

## 0.2 Why flat registry

BlockSuite, Figma, and tldraw converge on the same structure: flat Y.Map of records keyed by id, parent-link + fractional-index ordering, shallow per-node Y.Map with prefixed field keys. We follow BlockSuite's pattern (`sys:*`, `<component>:*` prefixes) because it's the most mature Yjs-native reference.

## 0.3 What this spec deliberately does NOT change

Scope lines that would be tempting to bundle in but stay out:

- `NodeType` keeps its current values. No `'page'` added — pages remain a distinct `WorkspacePage` concept (one `SceneGraph` per page, same as today).
- Images keep `image:src` inline on the node. No `assets` decoupling.
- `fontWeight`, `ArrowheadComponent`, `CornerSmoothingComponent` keep their current shapes.
- `setStatuses` stays workspace-global (today's behavior). No per-user overlay.
- No history UI panel.

Adding any of these later is a separate spec.

## 1. Goal

Replace the mutable in‑memory scene graph and variable store with Yjs‑backed primitives so every mutation produces deterministic CRDT operations. Keep the public API of `SceneGraph`, `VariableStore`, and `Workspace` identical from the consumer's viewpoint — `apps/web`, `@repo/renderer`, operations, and tests see no visible difference beyond "Cmd+Z goes through `Y.UndoManager` now."

## 2. Package structure

```
packages/
├── engine/          — PURE domain types and pure functions. Zero stateful classes, zero Yjs.
├── doc/             — NEW. Yjs-backed SceneGraph, VariableStore, Workspace, UndoManager,
│                       y-indexeddb persistence, fractional indexing, BindingIndex, ComponentRegistry.
├── renderer/        — Unchanged. Reads via CanvasStateProvider.
├── paint/, ui-kit/, shared/  — unchanged.

apps/
├── web/, desktop/   — unchanged external APIs; hooks re-wired internally.
```

No `@repo/sync` or `apps/server` — not in scope.

### 2.1 `@repo/engine` after refactor

Stays pure. Keeps:
- Types: `BaseNode`, `NodeComponents`, `Variable`, `VariableSet`, `TypedValue`, `BindingTarget`, …
- Pure functions: `hitTest`, `canAcceptChild`, `computeResize`, `resolveValue`, geometry, migrations.
- Guards: `hasComponent`, `isInertContainer`.
- Serialization format definitions (for import/export tokens).
- `NodeLifecycleHooks` **interface** (type declaration stays — it's pure typing).

Loses (move to `@repo/doc`):
- `SceneGraph` class
- `VariableStore` class
- `Workspace` class + `WorkspacePage`
- `ComponentRegistry` class
- `VariableBindingIndex` class

### 2.2 `@repo/doc` internal layout

Flat, BlockSuite‑style:

```
packages/doc/src/
├── index.ts                    — public barrel
├── WorkspaceDoc.ts             — owns Y.Doc, composes SceneGraph + VariableStore + Undo + Persistence
├── WorkspacePage.ts            — per-page scene wrapper, owns a SceneGraph bound to a Y.Map subtree
├── SceneGraph.ts               — public scene API
├── VariableStore.ts            — public variables API
├── BindingIndex.ts             — moved from engine, now Y-observer-driven
├── ComponentRegistry.ts        — moved from engine, now Y-observer-driven
├── Undo.ts                     — Y.UndoManager wrapper with metadata labels
├── Persistence.ts              — y-indexeddb bootstrap
├── FractionalIndex.ts          — wrapper around `fractional-indexing`
├── origins.ts                  — transaction origin constants (internal)
├── transact.ts                 — ergonomic ydoc.transact helper (internal)
├── sceneKeys.ts                — type-safe key builders (internal)
├── sceneShadow.ts              — POJO rebuild logic (internal)
├── variableKeys.ts             — internal
├── variableShadow.ts           — internal
└── __tests__/
```

`index.ts` exports only `WorkspaceDoc`, `SceneGraph`, `VariableStore`, `WorkspacePage`, `ComponentRegistry`, `VariableBindingIndex`. Everything else is package‑private.

## 3. Y.Doc schema

### 3.1 Top-level Y.Maps

```ts
ydoc.getMap('meta')        — workspace-global settings (shared)
ydoc.getMap('pages')       — page-id → Y.Map { sys:id, sys:name, sys:index, nodes: Y.Map }
ydoc.getMap('sets')        — variable sets
ydoc.getMap('modes')       — variable modes
ydoc.getMap('collections') — variable collections
```

Single `Y.Doc` per workspace. No subdocuments.

Pages are their own Y.Map records (not nodes). Each page holds its own `nodes: Y.Map<nodeId, Y.Map>` — this preserves the existing "one SceneGraph per page" model and avoids the scope creep of unifying page+node types.

### 3.2 `meta` map — workspace‑global shared

```ts
workspaceId:   string
workspaceName: string
createdAt:     number   // ms since epoch
updatedAt:     number
canvasBg:      { pattern, color, ... }   // plain JSON value
baseFontSize:  number
storeVersion:  number    // for store-level migrations (top-level map changes)
pageOrder:     Y.Array<string>   // page IDs in tab order (shared)
```

**Not in `meta`** (local to each user — lives in Zustand):
- `activePageId` — each user sees their own active page
- viewport (already Zustand), selection, hover, active tool, theme, frame locks

### 3.3 `pages` map

```ts
ydoc.getMap('pages'): Y.Map<pageId, Y.Map {
  'sys:id':      string,
  'sys:name':    string,
  'sys:version': number,   // per-page schema version
  'nodes':       Y.Map<nodeId, Y.Map>,   // the page's scene graph
}>
```

Page ordering is in `meta.pageOrder` (Y.Array<string>). Page rename = set `sys:name` on the page Y.Map. Page delete = `pages.delete(pageId)` + remove from `pageOrder`.

### 3.4 Node record (inside a page's `nodes` map)

Each node is a shallow Y.Map with prefixed keys. Collapsed view of all possible keys (any given node has only the subset matching its type):

**Identity + hierarchy** (§3.4.1):
```
'sys:id':       string      — stable UUID (matches BaseNode.id)
'sys:type':     NodeType    — 'frame' | 'rect' | 'ellipse' | 'text' | 'line' | 'arrow' | 'image' | 'path'
'sys:name':     string
'sys:parentId': string | null   — null = root node of the page
'sys:index':    string          — fractional index for sibling order
'sys:version':  number           — per-node schema version (start: 1)
'ext':          object           — plugin escape hatch (plain JSON). Renamed from 'meta' to avoid collision with top-level meta.
```

**Transform (required on non-page nodes):**
```
'transform:x':        number
'transform:y':        number
'transform:width':    number
'transform:height':   number
'transform:rotation': number
```

**Appearance (required):**
```
'appearance:opacity':   number
'appearance:visible':   boolean
'appearance:locked':    boolean
'appearance:blendMode': string
```

**Optional components — key presence = component exists:**
```
'cornerRadius':                       number | [number, number, number, number]   // matches current CornerRadiusComponent
'cornerSmoothing:cornerSmoothing':    number                                       // CornerSmoothingComponent shape 1:1
'children:clip':                      boolean     — frames only. childrenIds derived from parent-link + index.
```

**Text (`text` component):**
```
'text:content':       Y.Text     — ONLY nested Y-type. See §3.5 for rationale.
'text:fontSize':      number
'text:fontFamily':    string
'text:fontWeight':    (existing type — not broadened)
'text:align':         string
'text:case':          string
'text:decoration':    string
'text:lineHeight':    number
'text:letterSpacing': number
```

**Image:**
```
'image:src': string      — stays inline (assets decoupling deferred)
'image:fit': string
```

**Components / variants / instances:**
```
'component:isComponent':         boolean
'componentSet:defaultVariantId': string
'instance:mainComponentId':      string
'instance:activeVariantId':      string
```

**Line / arrow:**
```
'points':           Y.Array<Y.Map>   — see §3.5
'arrowheads':       object           — ArrowheadComponent shape 1:1 as JSON object value
```

**Path:**
```
'path': Y.Map {                   — structural CRDT for subpaths (reorder-concurrent-safe)
  fillRule: 'nonzero' | 'evenodd',
  subPaths: Y.Array<Y.Map {
    id:       string,
    index:    string,              — fractional for subpath reorder
    closed:   boolean,
    vertices: [{ x, y, handleInX?, handleInY?, handleOutX?, handleOutY? }]  — plain JSON array
  }>
}
```

**Collections — fills / strokes / effects:**
```
'fills':   Y.Array<Y.Map>
'strokes': Y.Array<Y.Map>
'effects': Y.Array<Y.Map>
```

Each entry is a shallow Y.Map with stable `id` + fractional `index` — see §3.5.

**Variable bindings:**
```
'bindings':      Y.Map<targetKey, { variablePath, subField? }>   — values are plain JSON
'modeOverrides': Y.Map<collectionId, modeId>                     — values are plain JSON strings
```

Binding type name: preserves existing `VariableBinding` from `@repo/engine/nodes`. Field name: `variablePath` (matches existing).

### 3.5 Collection entries — fills / strokes / effects / points

Each entry is a shallow Y.Map inside a Y.Array. **Order comes from the `index` field**, not from Y.Array position. The Y.Array is just the storage container — reorder = set new `index` string on the target entry.

```ts
// Fill entry
Y.Map {
  id:         string,      — stable UUID (matches current Fill.id)
  index:      string,      — fractional (sort key)
  visible:    boolean,
  opacity:    number,
  blendMode:  string,
  paint:      {            — single JSON value, written atomically (§3.6)
    type:   'solid' | 'linear-gradient' | 'radial-gradient' | 'angular-gradient' | 'diamond-gradient',
    color?: { r, g, b, a },
    stops?: [{ offset, r, g, b, a }],
    angle?: number, center?: { x, y }, radiusX?: number, radiusY?: number,
  },
  styleId?:   string,
}
```

Stroke: fill entry + `width: number`, `position: string`.
Effect: `{ id, index, kind, visible, blendMode, offset, radius, spread, color }` — effect payload as plain JSON object value.
Point: `{ id, index, x, y }` — plain JSON values.

**Why Y.Array<Y.Map> and not Y.Map<id, Y.Map>:** Y.Map keyed by id has more tombstone churn when fills are added/removed; Y.Array is leaner for small growing collections (per `dmonad` guidance). We ignore Y.Array position for semantic order — the `index` field is authoritative.

### 3.6 Rationale: where Y.Text, where plain JSON

- **Y.Text** — only for `text:content` on `TextNode`. This enables character-level CRDT merging when we add multiplayer text editing.
- **Plain JSON values** — everywhere else. Colors (`{ r, g, b, a }`), gradient stops, vertices, effect config. Concurrent granular edits to individual numeric fields inside a color are not a real user concern.

### 3.7 Variable sets / modes / collections

Flat top-level maps.

```ts
ydoc.getMap('sets'): Y.Map<setId, Y.Map {
  'sys:id':      string,
  'sys:name':    string,
  'sys:version': number,
  'sys:index':   string,                                   — set order (fractional; replaces setOrder array)
  'sys:status':  'enabled' | 'source' | 'disabled',        — DOCUMENT DEFAULT status. Single source of truth. See §5.
  'variables':   Y.Map<dotPath, Y.Map {
    'sys:version': number,
    type:          VariableType,
    description?:  string,
    scopes?:       string[],
    value:         object,   — TypedValue as plain JSON (raw / reference / expression / modifier)
  }>,
}>
```

`sys:status` is the only location status lives (matches today's behavior — set status is workspace-global, not per-user). No Zustand overlay.

```ts
ydoc.getMap('modes'): Y.Map<modeId, Y.Map {
  'sys:id':      string,
  'sys:name':    string,
  'sys:version': number,
  group:         string,
  selectedSets:  Array<{ setId, status }>,   — plain JSON array
}>
```

```ts
ydoc.getMap('collections'): Y.Map<collectionId, Y.Map {
  'sys:id':      string,
  'sys:name':    string,
  'sys:version': number,
  modeIds:       string[],
}>
```

Active variable modes (per collection) are **per-user** and live in Zustand — preserves the "each user sees their own theme" instinct already agreed in brainstorm.

### 3.8 Key/prefix convention — consolidated rules

| Pattern | Meaning | Examples |
|---------|---------|----------|
| `sys:*` | Engine-required identity/versioning/ordering | `sys:id`, `sys:type`, `sys:parentId`, `sys:index`, `sys:version`, `sys:name` |
| `<component>:<field>` | ECS component data | `transform:x`, `appearance:opacity`, `text:fontSize` |
| bare name | Collections and Y-sub-types | `fills`, `bindings`, `modeOverrides`, `path` |
| `ext` (node-level) | Plugin escape hatch | `ext` is a plain JSON object on each node |

Separator rule: `:` only between prefix and field. Never use `.` inside a Y.Map key. Nested dots appear only inside string values (e.g. variable paths like `color.primary.500`).

### 3.9 Schema versioning

- Per‑record `sys:version` on every node, set, mode, collection. Starts at **1**.
- `meta.storeVersion` for store-level migrations (adding top-level maps, renaming keys across all records). Starts at **1**.
- On document load, a migration runner walks each record and applies pending up‑migrations based on its `sys:version`. Migrations registered per record type in `@repo/doc/migrations/` (empty folder for now).

No migrations exist yet — everything is at version 1 from the start.

## 4. SceneGraph adapter

### 4.1 External API — identical to today

```ts
class SceneGraph {
  // Reads (identical signatures)
  getNode(id: string): BaseNode | undefined
  getAllNodes(): ReadonlyMap<string, BaseNode>
  getRootIds(): readonly string[]         // root-level nodes of THIS PAGE (parentId === null)
  getChildren(parentId: string): BaseNode[]
  getParent(id: string): BaseNode | null
  getAncestors(id: string): BaseNode[]
  getDescendants(id: string): BaseNode[]

  // Writes (identical signatures; implementation goes through ydoc.transact)
  addNode(node: BaseNode, parentId?: string, index?: number): void
  removeNode(id: string): void
  moveNode(id: string, newParentId: string, index?: number): void
  reorderChildren(parentId: string, newOrder: string[]): void
  updateNode(id: string, partial: Partial<BaseNode>): void
  updateComponent<K>(id: string, key: K, partial: ...): void
  removeComponent(id: string, key: keyof NodeComponents): void

  // Version counters — PRESERVED for DirtyTracker (§6.5)
  getVersion(): number              // any-mutation counter; bumped by observer on any local or remote change
  getStructuralVersion(): number    // bumped when node added/removed/reparented/reordered

  // Subscription API — granular (new)
  subscribeNode(nodeId: string, cb: () => void): () => void
  subscribeChildren(parentId: string | null, cb: () => void): () => void   // fires on add/remove/reorder of direct children
  subscribeAll(cb: () => void): () => void                                  // fires on any change anywhere
}
```

**`getVersion()` / `getStructuralVersion()` contract:**
- Adapter maintains two private counters.
- `getVersion()` increments once per observer batch (a `ydoc.transact` commit fires observers once; we dedupe and bump).
- `getStructuralVersion()` increments only when the observer batch includes any `sys:parentId`, `sys:index`, or node add/remove.
- Renderer's `DirtyTracker` continues to poll these — no behavior change on the renderer side.

**Dropped (snapshot/restore):** `snapshot()` and `restore(snap)` go away. Undo/redo goes through `Y.UndoManager`. Callers that used snapshot/restore (tests, history bridge) are rewritten.

**`setHooks(hooks: NodeLifecycleHooks)` — preserved** so `BindingIndex` and `ComponentRegistry` can continue to receive `onNodeAdded`, `onNodeRemoved`, `onNodeReparented`, `onComponentChanged` events. Internally these hooks fire from the adapter's observer pipeline (§4.5).

### 4.2 Internal structure

```
SceneGraph
├── ydoc: Y.Doc                         (injected from WorkspaceDoc)
├── yNodes: Y.Map<Y.Map>                (this page's nodes Y.Map)
├── shadow: Map<string, BaseNode>       (POJO cache keyed by nodeId)
├── indexes:
│     └── byParent: Map<string | null, Set<string>>   (parent-link index)
├── hooks: NodeLifecycleHooks           (from setHooks)
├── listeners: {
│     byNode: Map<nodeId, Set<cb>>,
│     byChildrenOf: Map<parentId | null, Set<cb>>,
│     all: Set<cb>,
│   }
├── versionCounter, structuralCounter: number
└── observer bound to yNodes (observeDeep)
```

### 4.3 Read path — hits shadow (O(1))

```ts
getNode(id) → shadow.get(id)          // frozen POJO
getChildren(parentId) → [...indexes.byParent.get(parentId)]
                          .map(id => shadow.get(id)!)
                          .sort by sys:index
```

### 4.4 Write path — via `transact` helper

```ts
updateComponent(id, key, partial) {
  transact(this.ydoc, LOCAL_ORIGIN, () => {
    const yNode = this.yNodes.get(id);
    if (!yNode) return;
    for (const [field, value] of Object.entries(partial)) {
      yNode.set(`${key}:${field}`, value);
    }
  });
}
```

The `transact` helper in `transact.ts` detects nested calls (Yjs doesn't support nested transactions within the same origin) and flattens them.

### 4.5 Observer — shadow rebuild + listener fan-out + lifecycle hooks

```ts
yNodes.observeDeep((events, transaction) => {
  const dirtyNodes = new Set<string>();
  const dirtyParents = new Set<string | null>();
  let anyStructural = false;

  for (const event of events) {
    const nodeId = pickNodeIdFromPath(event.path);
    if (!nodeId) continue;
    const before = this.shadow.get(nodeId);
    const after = this.rebuildShadow(nodeId);
    dirtyNodes.add(nodeId);
    if (before?.parentId !== after?.parentId) {
      dirtyParents.add(before?.parentId ?? null);
      dirtyParents.add(after?.parentId ?? null);
      anyStructural = true;
    }
    if (!before && after) { anyStructural = true; this.hooks.onNodeAdded?.(nodeId); }
    if (before && !after) { anyStructural = true; this.hooks.onNodeRemoved?.(before); }
    // onComponentChanged fan-out using key diff
  }

  this.versionCounter++;
  if (anyStructural) this.structuralCounter++;

  for (const id of dirtyNodes) this.notifyNode(id);
  for (const pid of dirtyParents) this.notifyChildrenOf(pid);
  this.notifyAll();
});
```

`rebuildShadow` builds a fresh POJO for that node from its Y.Map contents. Atomic replacement in `shadow` — never mutate existing POJO in place.

### 4.6 Transaction origin semantics

| Constant | Meaning | Tracked by UndoManager? |
|----------|---------|-------------------------|
| `LOCAL_ORIGIN` | User‑initiated local mutation | Yes |
| `UNDO_ORIGIN` (Y.UndoManager's internal) | Applied by undo/redo | No (handled by UM) |

`REMOTE_ORIGIN` and `MIGRATION_ORIGIN` are not introduced here. Add them when network sync or the first migration lands — not before.

## 5. VariableStore adapter

Mirror of §4 but over the `sets`, `modes`, `collections` top-level maps. Same pattern: shadow cache, observer, origin-tagged transactions, external API identical.

### 5.1 Differences from SceneGraph

- No parent-link index (sets/modes/collections are flat id → record).
- `setStatuses` stays on each set's `sys:status` field in Y.Doc (document-global, per §0.1 decision). Matches today's behavior.
- Active modes (`activeModes`) live in Zustand per-user, not in Y.Doc.
- `VariableBindingIndex` lives in `@repo/doc` now; it subscribes to `WorkspaceDoc` lifecycle hooks (§4.1) to stay in sync with node additions / removals.

### 5.2 API preserved

- `getSets()`, `getSet(id)`, `addSet(...)`, `updateSet(id, partial)`, `removeSet(id)`, `reorderSets(newOrder)`, `setSetStatus(id, status)`, `setVariable`, `removeVariable`, `renameVariable`, `getSetOrder()`, `getSetStatus(id)`, etc. — all identical signatures, identical semantics.

## 6. `apps/web` hooks + Zustand refactor

### 6.1 Deleted files

- `apps/web/src/shared/history/HistoryManager.ts`
- `apps/web/src/shared/history/useHistory.ts`
- `apps/web/src/features/editor/core/storage/IndexedDBAdapter.ts`
- `apps/web/src/features/editor/core/stores/scene.ts` (Zustand scene store — replaced by subscription hooks over `SceneGraph`)

### 6.2 Modified stores

`apps/web/src/features/editor/core/stores/workspace.ts` trims:
- Loses `wsVersion` counter (adapter emits events directly)
- Loses the `mutateVariables` wrapper (22 variable actions go away — callers invoke `variableStore.*` methods directly)
- Keeps: workspace lifecycle (`loadWorkspace`, `createWorkspace`, `closeWorkspace`), `workspace` ref (now returning `WorkspaceDoc`), active page state (`activePageId` — per-user, stays local), page ops (thin wrappers around `WorkspaceDoc.addPage/removePage/...`)

New Zustand store `apps/web/src/features/editor/core/stores/variableUI.ts`:
- Holds per-user `activeModes: Map<collectionId, modeId>`

Unchanged: `selection`, `tools`, `viewport`, `theme`, `editing`, `frameLock`.

### 6.3 Hooks rewritten internally (public API unchanged)

`useSceneActions`, `useSelection`, `useTool`, `useFill`, `useTransform`, `useAppearance`, `useEffects`, `useText`, `useCornerRadius`, `useArrowheads`, `useImage`, `useComponentSection`, `useStroke`, `useVariableSet`, `useVariableSets`, `useVariableActions`, `useVariableVersion`, `useVariableCollections`, `useVariableModes`, `useActiveVariableModes`, `useBindingUnresolved`, `useBaseFontSize`, `useSetOrder`, `useSetStatuses`, `useOrderedSets`, `useVariableBindingTrigger`, `useResolvedValue` — **all keep identical external API**. Internals switch to `useSyncExternalStore` over the `SceneGraph` / `VariableStore` subscribe API.

Example rewrite:
```ts
// Before
export function useTransform(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));
  const transform = useMemo(() => useSceneStore.getState().graph.getNode(nodeId)?.components.transform, [nodeId, nodeVersion]);
  // ...
}

// After
export function useTransform(nodeId: string) {
  const graph = useSceneGraph();   // from Editor.Provider context
  const node = useSyncExternalStore(
    (cb) => graph.subscribeNode(nodeId, cb),
    () => graph.getNode(nodeId),
  );
  const transform = node?.components.transform;
  // ...
  setX: (v) => graph.updateComponent(nodeId, 'transform', { x: v }),
}
```

### 6.4 Renderer

`@repo/renderer` unchanged. Reads via `CanvasStateProvider` interface. The `apps/web` adapter (`stateProvider.ts`) swaps to consuming `WorkspaceDoc.activePage.sceneGraph`.

`DirtyTracker.markNode(id)` still polls `graph.getVersion()` / `getStructuralVersion()` — these continue to be supplied by the new adapter (§4.1).

## 7. Undo/redo — `Y.UndoManager`

### 7.1 Setup

```ts
// WorkspaceDoc constructor
this.undoManager = new Y.UndoManager(
  [
    ...pages.map(p => p.yNodes),    // each page's nodes map
    this.ydoc.getMap('sets'),
    this.ydoc.getMap('modes'),
    this.ydoc.getMap('collections'),
    this.ydoc.getMap('meta'),
  ],
  {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
    captureTimeout: 500,
  },
);
```

When a page is added/removed, the UndoManager scope is updated: `this.undoManager.addToScope(newPage.yNodes)` / remove.

### 7.2 Metadata labels

```ts
// WorkspaceDoc API
doc.beginLabeled('Bind variable');
doc.endLabeled();
// OR shortcut:
doc.labeled('Bind variable', () => {
  graph.updateComponent(id, 'transform', { x: 100 });
});
```

Internally:
```ts
this.undoManager.on('stack-item-added', (event) => {
  event.stackItem.meta.set('label', this.pendingLabel ?? 'Edit');
});
```

Race guard: if a label is set but a capture has already flushed (coalesce window), the label applies to the next transaction. Documented, accepted behavior.

### 7.3 Bulk op coalescence

Everything in one `ydoc.transact` = one undo step, guaranteed. No `captureTimeout` dependency for explicit batches.

Scrub input / rapid color picker: use default `captureTimeout: 500`.

Explicit boundary between two user activities in the same 500ms: `undoManager.stopCapturing()` — called from `apps/web` at gesture-end hooks (drag release, picker close, etc.).

### 7.4 Keyboard

```ts
// apps/web/src/features/editor/hooks/useUndoKeyboard.ts
useKeyDown((e) => {
  if (matchesShortcut(e, REDO)) { e.preventDefault(); doc.undoManager.redo(); }
  else if (matchesShortcut(e, UNDO)) { e.preventDefault(); doc.undoManager.undo(); }
});
```

### 7.5 `Y.Doc` gc setting

`new Y.Doc({ gc: true })` — gc enabled (default). `Y.UndoManager` uses `trackedOrigins` which is compatible with gc enabled. Preservation of deleted items is NOT needed (we don't time-travel past the undo stack).

## 8. Persistence — `y-indexeddb`

### 8.1 Bootstrap

```ts
// WorkspaceDoc.loadFromIndexedDB(workspaceId)
this.persistence = new IndexeddbPersistence(`workspace:${workspaceId}`, this.ydoc);
await this.persistence.whenSynced;
```

One IndexedDB database name per workspace. Loaded on workspace open, persists on every write (automatic, incremental).

### 8.2 Teardown

`WorkspaceDoc.destroy()` calls `persistence.destroy()` then `ydoc.destroy()` in that order to flush pending writes. Called from `closeWorkspace` Zustand action.

### 8.3 Old data

Fresh start. Old `IndexedDBAdapter` schema is abandoned. Per §0.1, app is not in production.

### 8.4 Workspace list

A separate plain IndexedDB table (NOT a Y.Doc) stores the workspace index — `{ id, name, thumbnail, lastOpened }`. Used to populate the workspace switcher UI. This data is browser-local and intentionally not multiplayer-synced.

**Concurrency guard:** writes to the workspace-list table use `idb` with a single-writer pattern (`version` stamp on every row; compare-and-swap). Two tabs creating workspaces concurrently can each add a new entry, but can't corrupt an existing one.

## 9. Fractional indexing

Uses `fractional-indexing` npm package. Wrapper in `@repo/doc/FractionalIndex.ts`:

```ts
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

export function indexAfter(prev: string | null): string { return generateKeyBetween(prev, null); }
export function indexBefore(next: string | null): string { return generateKeyBetween(null, next); }
export function indexBetween(prev: string | null, next: string | null): string {
  return generateKeyBetween(prev, next);
}
export function indicesBetween(prev: string | null, next: string | null, count: number): string[] {
  return generateNKeysBetween(prev, next, count);
}
```

**Sort order at read side — stable tie-break:** when two peers concurrently insert at the same position and generate the same fractional key, tie-break by `sys:id` lexicographically. Consumer code sorts by `(sys:index, sys:id)` tuple. Documented at `FractionalIndex.ts` and enforced by the `SceneGraph.getChildren` implementation.

Used wherever ordering matters: node siblings (`sys:index`), page tab order (`meta.pageOrder`), fills/strokes/effects/points/subPaths/sets (`index` field).

## 10. ESLint boundaries

```js
// eslint.config.js
{
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [
        { group: ['yjs', 'yjs/*', 'y-indexeddb', 'fractional-indexing'],
          message: 'Yjs and CRDT libraries may only be imported in @repo/doc.' },
      ],
    }],
  },
},
{
  files: ['packages/doc/**'],
  rules: { 'no-restricted-imports': 'off' },
},
```

Build fails on attempted imports from `apps/web`, `apps/desktop`, `@repo/renderer`, `@repo/engine`, etc.

Additional CI check: `tsc --strict` in `@repo/doc` + `eslint --rule @typescript-eslint/no-explicit-any` in the `@repo/doc` package specifically. Enforces the "no `any` leaks" DoD requirement.

## 11. Testing strategy

### 11.1 Unit tests (`@repo/doc/__tests__/`)

- `sceneShadow.test.ts` — rebuild logic given a Y.Map state.
- `sceneKeys.test.ts` — key builders produce expected strings.
- `FractionalIndex.test.ts` — helpers + collision (equal key + id tie-break).
- `Undo.test.ts` — metadata attachment, coalesce window, multi-scope.
- `Persistence.test.ts` — bootstrap, save round-trip (using `fake-indexeddb` library).
- `SceneGraph.test.ts` — ported from `@repo/engine/__tests__/scene/`. Previously existing tests are rewritten against new class location. Tests that inspect `snapshot()/restore()` and `setHooks` internal behavior are rewritten to inspect new equivalents.
- `VariableStore.test.ts` — same, ported.
- `BindingIndex.test.ts` — ported.

### 11.2 Integration: two-peer CRDT convergence

New test file `__tests__/CrdtConvergence.test.ts`. Creates two `WorkspaceDoc` instances sharing updates via in-memory broadcast. Assertions:

1. Concurrent `addNode` to the same parent → both nodes appear; `getChildren(parentId)` ordering deterministic across peers.
2. Concurrent `moveNode` to different parents → LWW on `sys:parentId`; no orphans.
3. Concurrent variable property edit (A: description; B: value) → both survive.
4. Concurrent same-property edit → LWW deterministic.
5. Delete parent + concurrent `addNode` as child → orphan resolves via `resolveValidParent` (walks up to nearest valid ancestor).
6. Concurrent fractional-index inserts between same neighbors → both entries present, tie-break by id.

**Acceptance target:** all 6 pass.

### 11.3 Manual smoke test (documented checklist)

1. Open app, create a new workspace, add nodes.
2. Open the same workspace in a second browser tab.
3. Edit a property in tab A; confirm tab B reflects it within ~1s (via `y-indexeddb` cross-tab broadcast).
4. Undo in tab A; confirm only A's edit reverts (B's concurrent edits preserved).
5. Reload tab A; confirm persisted state loads.

Checklist is stored at `docs/smoke-tests/multiplayer-foundation.md`.

### 11.4 Performance regression

`SceneGraph.perf.test.ts` ported to `@repo/doc`. Existing baseline: snapshot <5ms for 200 nodes. **New baseline to pin after refactor:** initial `rebuildShadow` cycle + full traversal rebuild time. CI fails if new value exceeds old by >2x.

## 12. Rollout plan

### 12.1 Single branch, single PR

App is not in production. No feature flag, no parallel code paths. Branch `feat/multiplayer-foundation` → one PR when ready.

### 12.2 Implementation sequence (for the writing-plans agent)

Numbered stages with dependencies. Each stage has an acceptance gate.

**Step A — `@repo/doc` skeleton** (blocks everything else)
- Create package, tsconfig, package.json, vitest config.
- Empty class stubs: `WorkspaceDoc`, `WorkspacePage`, `SceneGraph`, `VariableStore`, `BindingIndex`, `ComponentRegistry`.
- Install deps: `yjs`, `y-indexeddb`, `fractional-indexing`, `fake-indexeddb` (dev).
- Acceptance: `pnpm --filter=@repo/doc build` succeeds.

**Step B — Yjs primitives** (parallelizable with C)
- `origins.ts`, `transact.ts`, `sceneKeys.ts`, `variableKeys.ts`, `FractionalIndex.ts`.
- Acceptance: unit tests for each pass.

**Step C — `SceneGraph` adapter** (depends on B)
- Shadow cache, observer, indexes, public API impl.
- Ported `SceneGraph.test.ts` passes against new implementation in `@repo/doc`.
- Acceptance: all SceneGraph unit tests (ported from engine) pass.

**Step D — `VariableStore` adapter** (depends on B, parallel with C)
- Same pattern as C.
- Acceptance: all VariableStore tests pass.

**Step E — `BindingIndex` + `ComponentRegistry`** (depends on C and D)
- Ported from engine. Subscribe to lifecycle hooks from `WorkspaceDoc`.
- Acceptance: `BindingIndex.test.ts` passes.

**Step F — `WorkspaceDoc`** (depends on C, D, E)
- Composes SceneGraph per page + VariableStore + UndoManager + Persistence.
- `addPage`, `removePage`, `switchActivePage` (active page is per-user, lives in Zustand — Workspace just tells SceneGraph instances to exist).
- Acceptance: `WorkspaceDoc` basic test passes (add page, add node, undo, reload).

**Step G — `apps/web` rewrites** (depends on F)
- Rewrite all 23 hooks (§6.3) against new `SceneGraph`/`VariableStore` APIs using `useSyncExternalStore`.
- Rewrite `workspace.ts` Zustand store (strip `wsVersion`, `mutateVariables`, scene actions).
- New `variableUI.ts` store for active modes.
- Delete `scene.ts` Zustand store.
- `stateProvider.ts` adapter updated to consume `WorkspaceDoc.activePage.sceneGraph`.
- Acceptance: `pnpm --filter=web test` passes.

**Step H — Undo + persistence wiring** (depends on F, G)
- `useUndoKeyboard.ts` hook replaces `useHistoryKeyboard`.
- Delete `HistoryManager.ts`, `useHistory.ts`, `IndexedDBAdapter.ts`.
- Acceptance: undo/redo works, documents persist.

**Step I — Engine cleanup** (depends on G, H)
- Delete moved classes from `@repo/engine/src/scene/SceneGraph.ts`, `@repo/engine/src/variables/VariableStore.ts`, `@repo/engine/src/workspace/Workspace.ts`, `@repo/engine/src/workspace/components/`, `@repo/engine/src/workspace/hooks.ts`.
- Keep `NodeLifecycleHooks` type declaration.
- Remove unused exports from engine's `index.ts`.
- Acceptance: `pnpm build` succeeds across all packages.

**Step J — ESLint rule + CRDT integration tests**
- Add `no-restricted-imports` rule.
- Write `CrdtConvergence.test.ts`.
- Acceptance: ESLint clean, all 6 convergence tests pass.

**Step K — Perf + smoke test**
- Pin new perf baseline in `SceneGraph.perf.test.ts`.
- Execute manual smoke checklist.
- Acceptance: perf target met, smoke test signed off.

**Steps B+C+D+E in parallel is OK** once A is done. Steps F+G+H+I must be sequential.

### 12.3 Rollback

If a post-merge bug is discovered: `git revert` the merge commit. Since there's no feature flag, this restores the pre-refactor state atomically. Acceptable for a non-production app.

## 13. Open questions & risks

### 13.1 Y.Map tombstone growth in long-lived documents
Set/clear nodes accumulate tombstones. Accepted — document isn't long-lived enough to matter. Revisit when/if we see memory growth.

### 13.2 Observer fan-out for large mutations
A `selectAll + move` batch mutates all nodes in one transact. Observer sees all events at once; adapter dedupes via `dirtyNodes` set. Budget: O(n) shadow rebuilds per operation. Mitigated by single-transact batching.

### 13.3 Shadow rebuild cost
Per node rebuild is O(keys in Y.Map). For a node with 30 keys (typical), ~30 reads + 1 allocation. Measured in perf test. Path nodes with 100 vertices + 20 fills are worst case — each vertex or fill change still only rebuilds the owning node's POJO (other nodes untouched).

### 13.4 Y.Text keystroke coalescence
`Y.Text` operations inside `captureTimeout: 500ms` window merge into one undo step. This matches a desirable UX (typing a word = one undo). If the user pauses >500ms, typing starts a new undo step. Trade-off accepted.

**Explicit break:** `WorkspaceDoc.undoManager.stopCapturing()` called at gesture-end hooks (drag release, picker close, focus blur) to prevent two unrelated activities from merging.

### 13.5 Workspace-list concurrency across tabs
Two tabs creating a new workspace simultaneously each write a new row — no collision if ids are unique. Two tabs updating the same row's `lastOpened` timestamp: last-writer-wins, acceptable. Documented in `Persistence.ts`.

### 13.6 `y-indexeddb` write amplification with Y.Text
Every `Y.Text` character insert produces a Yjs update and an IndexedDB write. `y-indexeddb` coalesces writes within a frame. Monitor in perf test; if typing becomes laggy, revisit.

### 13.7 Observer mid-batch read visibility
When the observer is fanning listeners, callback A might call `sceneGraph.getNode(B)` where B is also in the same dirty batch but not yet rebuilt. **Contract:** `rebuildShadow` runs for every dirty node BEFORE any listener fires. Listeners receive consistent state.

### 13.8 Fractional-index precision degradation
Repeated inserts between the same pair grow the string monotonically (~1KB after 1000 inserts). Accepted. If this ever hurts we add a "rebalance" operation that reassigns uniformly spaced indices.

## 14. Definition of done

Each item is objectively checkable by CI or a named test.

1. **Build clean** — `pnpm build` succeeds; all packages compile.
2. **Typecheck strict** — `pnpm --filter=@repo/doc exec tsc --noEmit` emits zero errors; no `any` leaks from `@repo/doc` public API (eslint rule enforced).
3. **ESLint boundary active** — `import from 'yjs'` in any file outside `packages/doc/**` produces a build-blocking lint error.
4. **Unit tests pass** — `pnpm --filter=@repo/doc test -- --run` passes with ≥ the test count of `@repo/engine/__tests__/scene/` + `__tests__/variables/` + added convergence tests (≥ 400 tests).
5. **Web tests pass** — `pnpm --filter=web test -- --run` passes all tests. Tests coupled to removed APIs (`HistoryManager`, `snapshot`/`restore`, `useSceneStore`) are rewritten against equivalents.
6. **CRDT convergence tests pass** — all 6 scenarios in §11.2 pass.
7. **Undo coalescence verified** — integration test confirms each of these produces exactly 1 undo step: bulk rename, group rename, import, apply-to-selection, one drag gesture, one typing gesture (500ms continuous).
8. **Perf baseline met** — `SceneGraph.perf.test.ts` passes; new baseline recorded in the test file as a constant; CI fails on >2x regression.
9. **Persistence verified** — reload test: create nodes, reload browser, nodes still present.
10. **Smoke test signed off** — manual checklist at `docs/smoke-tests/multiplayer-foundation.md` executed and initialed.
11. **Deleted files** — `HistoryManager.ts`, `useHistory.ts`, `IndexedDBAdapter.ts`, engine's `SceneGraph.ts`/`VariableStore.ts`/`Workspace.ts`/`components/BindingIndex.ts`/`components/ComponentRegistry.ts`, `apps/web/src/features/editor/core/stores/scene.ts` — all removed from git.
12. **Keyboard** — Cmd+Z / Cmd+Shift+Z invoke `Y.UndoManager.undo/redo`; the old `useHistoryKeyboard` is gone.
