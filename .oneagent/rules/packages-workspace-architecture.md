---
name: "@repo/workspace architecture"
description: "Architecture and API docs for @repo/workspace"
globs: "packages/workspace/**"
applyTo: "packages/workspace/**"
---

# @repo/workspace

Yjs-backed document layer. Owns the runtime state of an open workspace: scene graphs, variables, undo history, IndexedDB persistence, and the canvas-background shared doc state.

**Dependencies:** `@repo/engine` (domain types), `@repo/paint`, `yjs`, `y-indexeddb`.

## Folder layout

```
src/
├── index.ts                 — public barrel
├── testing.ts               — @repo/workspace/testing subpath export
│
├── doc/                     — top-level composition (3 classes)
│   ├── WorkspaceDoc.ts      — one open workspace (owns Y.Doc + everything below)
│   ├── WorkspacePage.ts     — per-page wrapper (owns one SceneGraph)
│   └── WorkspaceIndex.ts    — separate Y.Doc listing all workspaces
│
├── scene/                   — CRDT scene graph adapter
│   ├── SceneGraph.ts        — CRUD + subscription API; mirrors @repo/engine's SceneGraph shape
│   ├── keys.ts              — Y.Map key constants (sys:*, transform:*, fills, bindings, ...)
│   └── shadow.ts            — POJO rebuild from Y.Map with structural sharing
│
├── variables/               — CRDT variable store
│   ├── VariableStore.ts     — sets, modes, collections, active modes, set statuses
│   ├── keys.ts
│   └── shadow.ts
│
├── indexes/                 — cross-page lookup indexes, kept in sync via hooks
│   ├── BindingIndex.ts      — variablePath → BoundNodeRef[]
│   └── ComponentRegistry.ts — componentSet ids per page
│
├── undo/Undo.ts             — Y.UndoManager wrapper with labeled stack items
├── persistence/Persistence.ts — y-indexeddb wrapper with StrictMode safety
├── transact/transact.ts     — transact() helper + LocalOrigin types
├── fractional/FractionalIndex.ts — jittered-fractional-indexing wrapper
├── hooks/NodeLifecycleHooks.ts — per-page hook interface
├── observer/observerDispatch.ts — safeCall + safeEmit helpers for fan-out
│
└── utils/                   — generic primitives (one concern per file)
    ├── env.ts               — IS_DEV flag
    ├── clone.ts             — deepClone (structuredClone-based)
    ├── equality.ts          — shallowEqual
    ├── assert.ts            — assertNever (exhaustiveness)
    └── collection.ts        — getOrCreateSet
```

## Public API

Canonical production entry point is the async factory:

```ts
import { WorkspaceDoc } from '@repo/workspace';

const doc = await WorkspaceDoc.open({
  workspaceId: 'w1',
  workspaceName?: 'My workspace',
});
// → y-indexeddb attached, initial sync awaited, default page seeded if empty
```

The sequencing guarantee is critical: **construct → attach → await sync → seed only if empty**. Never call `new WorkspaceDoc(...)` directly — the constructor is private. Seeding in the constructor would collide with persistence loading previously-saved state and cause duplicate-page accumulation on every re-entry (amplified 2× under React StrictMode).

Barrel exports from `./src/index.ts`:

| Export | Purpose |
|--------|---------|
| `WorkspaceDoc`, `WorkspaceDocOptions` | top-level composition |
| `workspaceDbName(id)` | canonical IDB database name — `designer-workspace-${id}` |
| `WorkspacePage` | per-page wrapper |
| `SceneGraph` | CRDT scene graph |
| `NodeListener`, `ChildrenListener`, `StructureListener`, `AllListener` | subscription callback types |
| `VariableStore` | variables + modes + collections + statuses |
| `VariableBindingIndex`, `BoundNodeRef` | reverse index: variablePath → nodes |
| `ComponentRegistry` | componentSet nodes per page |
| `Undo`, `UNDO_STACK_LIMIT`, `UndoEvent`, `UndoEventHandler`, `UndoEventType`, `UndoStackItem` | undo manager |
| `Persistence` | y-indexeddb wrapper |
| `createWorkspaceIndex`, `WorkspaceIndex`, `WorkspaceIndexEntry` | cross-workspace listing |
| `transact`, `LocalOrigin`, `LocalOriginKind` | transaction helper + structured origin |
| `NodeLifecycleHooks` (type) | cross-page hook contract |
| `CanvasBackground`, `CanvasBackgroundPattern` | shared canvas background state |

## Testing subpath

```ts
import { WorkspaceTesting } from '@repo/workspace/testing';

const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
// → in-memory, no persistence, seeded synchronously
```

Lives in `src/testing.ts` behind the `./testing` subpath export. Tests that need the persistence path use the regular `WorkspaceDoc.open()` with a unique `workspaceId` per test (IDB name is derived from the id, so distinct ids stay isolated).

Never import `@repo/workspace/testing` from production code.

## Data model

### Y.Doc layout

```
ydoc
├── meta               Y.Map<string, unknown>   — workspaceId, workspaceName, createdAt, updatedAt, storeVersion, baseFontSize
├── pages              Y.Map<pageId, Y.Map>
│     └── <pageId>     Y.Map                   — sys:id, sys:name, sys:index, sys:version, nodes
│           └── nodes  Y.Map<nodeId, Y.Map>
│                 └── <nodeId>  Y.Map          — sys:id, sys:type, sys:name, sys:parentId, sys:index, transform:x, transform:y, ..., fills (Y.Array), bindings (Y.Map), ...
├── sets               Y.Map<setId, Y.Map>     — variable sets
├── modes              Y.Map<modeId, Y.Map>    — variable modes
├── collections        Y.Map<collectionId, Y.Map>
├── activeModes        Y.Map<collectionId, modeId>   — shared theme context
├── setStatuses        Y.Map<setId, 'enabled' | 'source' | 'disabled'>
└── canvasBackground   Y.Map                   — { pattern, color }
```

### Node layout inside `yNodes.get(nodeId)`

Keys are prefixed. `sys:*` is identity + hierarchy + ordering. Per-component prefixes (`transform:`, `appearance:`, `text:`, …) carry scalar fields. Bare keys (`fills`, `strokes`, `effects`, `points`, `path`, `bindings`, `variableModeOverrides`) carry nested Y types.

Fills/strokes/effects are `Y.Array<Y.Map>` with each entry carrying its own `sys:index` for CRDT-friendly reordering. Bindings and mode overrides are `Y.Map<key, value>`.

See `src/scene/keys.ts` for the exact constants and `componentPrefixOf(key)` helper that maps a key back to its `NodeComponents` prefix.

## Observer pipeline

`SceneGraph` attaches ONE `observeDeep` on its `yNodes` map. Each batch goes through five named phases:

1. **scanEvents** — build an `ObserverBatch` with a unified `nodeOps: Map<id, NodeOp>` (`'added' | 'removed' | 'recreated' | 'touched'`), a per-node `touched: Set<componentKey>`, and `parentsAffected`/`parentsWithReorder` sets.
2. **applyShadowChanges** — rebuild POJO shadows. Structural sharing: unchanged component slots are reused by reference from the previous shadow, so `Object.is` comparisons stay cheap.
3. **invalidateCaches** — drop `getAllNodes()` cache + per-parent `sortedChildrenCache` entries.
4. **fireHooks** — run `onNodeRemoved` BEFORE `onNodeAdded` for `recreated` nodes so index-keeping hooks (BindingIndex) don't retrack-then-untrack the fresh bindings.
5. **fanOut** — notify node / children / structure / all subscribers. Each callback wrapped in `safeCall` so a throwing subscriber doesn't break the batch.

Re-entrance is asserted in dev via `assertNotNotifying` — hooks must not synchronously call `graph.updateComponent` and friends. `batchUpdate` also asserts to guard against nested write storms.

**Gotcha:** never attach `observeDeep` on `yPages` (or any ancestor of `yNodes`). It poisons SceneGraph's path semantics — Yjs delivers event paths relative to the outermost observed ancestor. Shallow `observe` on `yPages` + per-yPage `observe` for rename/reorder is the correct split.

## Writes

All writes go through `transact(ydoc, origin, fn)` from `src/transact/transact.ts`. Origin is how `Y.UndoManager` decides what to track. Three origin kinds:

- **WorkspaceDoc instance** (`this`) — tracked by undo. Default for all user-driven mutations.
- **`LocalOrigin` with `{ kind: 'local', label, host: this }`** — carries a label onto the stack item. Used by `doc.labeledTransact(label, fn)`. The `stack-item-added` handler reads `origin.label` and stamps `stackItem.meta.set('label', label)`.
- **`BOOTSTRAP_ORIGIN`** (`{ kind: 'bootstrap' }`) — NOT tracked by undo. Used by `bootstrapIfEmpty()` so the initial page seed can't be reverted by the user's first Cmd+Z.

```ts
// Single labeled gesture:
doc.labeledTransact('Move', () => {
  for (const id of selectedIds) {
    page.sceneGraph.updateComponent(id, 'transform', { x: newX, y: newY });
  }
});
// → one stack entry labeled "Move"
```

`doc.labeledTransact` forces a step boundary via `stopCapturing()` so adjacent labeled transactions don't coalesce.

## Undo

Wraps `Y.UndoManager` with a stack cap (`UNDO_STACK_LIMIT = 100`) and a labeled-origin protocol. `peekUndoLabel()` / `peekRedoLabel()` return the top stack item's label for UI display. `on('stack-item-added' | 'stack-item-popped', cb)` for external subscribers.

Per-user state like selection and editing caret is NOT in the Y.Doc. The web app attaches a sidecar in `useUndoSelectionSidecar` that snapshots `selectedIds` + `editingPathId` + caret into `stackItem.meta` on every add and restores on every pop — a workaround for `yjs#611` where meta isn't auto-carried when an item moves between stacks.

## Cross-page indexes

Kept in sync via per-page `NodeLifecycleHooks`:

- **`VariableBindingIndex`** — `variablePath → BoundNodeRef[]`. Used by variable propagation and rename-with-consumers. Maintains a reverse index `pageId:nodeId → Set<variablePath>` so `onNodeRemoved` is O(k) instead of O(all paths).
- **`ComponentRegistry`** — `pageId → Set<componentSetId>`. Used by the renderer's `ComponentSetResizer` system.

Both are wired in `WorkspaceDoc.bootstrapPage`: each page gets merged hooks from both indexes, attached via `SceneGraph.setHooks`. On page removal, both indexes drop the page's entries.

## Variable resolution

Three resolution paths:

1. `variableStore.getFlatContext()` — global context using active modes. Cached.
2. `variableStore.getContextWithOverrides(overrides)` — per-node context where a map of `collectionId → modeId` overrides the globals. Used by nodes with `variableModeOverrides` component. Not cached (per-node call site).
3. `variableStore.resolve(path)` — convenience for `resolveFromContext(path, getFlatContext())`.

The actual type-narrowing and expression evaluation lives in `@repo/engine/variables`. This package owns storage + indexing + propagation; engine owns the value types + resolver.

## House rules for contributors

- **Every mutation goes through `transact(...)`**. Use `doc.labeledTransact` for user-visible actions so the undo label is set.
- **Never attach `observeDeep` on an ancestor of `yNodes`** — use shallow `observe` + per-entity observers.
- **Hooks must not mutate synchronously**. Defer with `queueMicrotask()` if you must.
- **Respect the constructor's privacy** — go through `WorkspaceDoc.open()` (production) or `WorkspaceTesting.open()` (tests).
- **Shadow cache is reference-stable across unchanged slots**. When writing consumers, lean on `Object.is` comparisons.
- **Y.Map entries inside fills/strokes/effects carry `sys:index`**. Use `sortedEntriesBySysIndex` from `src/fractional/FractionalIndex.ts` to read them in order.

## Testing

```bash
pnpm workspace:test
pnpm workspace:test:watch
pnpm workspace:check-types
```

Tests use `WorkspaceTesting.open(...)` for ephemeral in-memory docs; the one persistence-regression test uses a UUID-prefixed `workspaceId` to isolate its IDB scope.
