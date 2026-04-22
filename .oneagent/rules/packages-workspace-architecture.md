---
name: "@repo/workspace architecture"
description: "Architecture and API docs for @repo/workspace"
globs: "packages/workspace/**"
applyTo: "packages/workspace/**"
---

# @repo/workspace

Yjs-backed CRDT foundation for the design tool. Owns persistence, observer reactivity, undo/redo, variables, and cross-page indexes.

**Dependencies:** `@repo/engine` (node type definitions, variable types), `@repo/paint` (color types), `yjs`, `y-indexeddb`

## Architecture

### Composition

```
WorkspaceDoc  — owns the single Y.Doc; composes everything below
├── WorkspacePage[]   — per-page (owns its SceneGraph)
│     └── SceneGraph  — Y.Map<Y.Map<unknown>> of nodes + POJO shadow cache
├── VariableStore     — sets / modes / collections (Yjs-backed)
├── VariableBindingIndex  — variablePath → {pageId, nodeId}[] (auto-maintained)
├── ComponentRegistry — componentSet node index per page (auto-maintained)
├── Undo              — Y.UndoManager wrapper (stack-cap 100, labels, scope)
└── Persistence       — optional y-indexeddb binding
```

The `WorkspaceDoc` instance itself is passed as the transaction `origin`, so `Y.UndoManager` (with `trackedOrigins: new Set([this])`) tracks only local user writes. Bootstrap / seed writes use a dedicated `BOOTSTRAP_ORIGIN` string so the first undo never reverts seeding.

### Storage shape

Flat per-node `Y.Map` with prefixed keys (BlockSuite-style):

- `sys:id`, `sys:type`, `sys:name`, `sys:parentId`, `sys:index`, `sys:version` — identity / hierarchy
- `transform:x`, `appearance:opacity`, … — ECS component fields
- `cornerRadius`, `points`, `path`, `fills`, `strokes`, `effects`, `bindings`, `modeOverrides` — nested values or arrays
- `sys:index` is a fractional index (jittered-fractional-indexing) so inserts never need to rewrite siblings

Child lists are derived from `sys:parentId` — no authoritative `childrenIds` stored. `SceneGraph` keeps a `byParent: Map<parentId | null, Set<nodeId>>` index and a sorted-children cache keyed on parent id, both invalidated by the observer pipeline.

### Shadow cache

Every node has a POJO mirror in `SceneGraph.shadow: Map<id, BaseNode>`. Reads never hit Y.Map on the hot path. Writes go through `transact()` → Yjs observer → phased rebuild.

Structural sharing: when a `touched` op only changes a single component slot, `rebuildShadow(yNode, prev, prefixes)` reuses unchanged component objects by reference. Consumers comparing slots with `Object.is` avoid unnecessary re-renders.

### Observer pipeline (§4.5)

Single `observeDeep` on the nodes Y.Map. Each batch runs four phases:

1. **`scanEvents`** — classify events into a `nodeOps: Map<id, 'added'|'removed'|'recreated'|'touched'>` plus `touched: Map<id, Set<component>>`, `parentChanges`, `parentsWithReorder`, `parentsAffected`. No mutations — pure compute from pre-batch shadow + raw Y state.
2. **`applyShadowChanges`** — rebuild shadow entries and `byParent` index per op. Preserves `removedShadows` for Phase 2.
3. **`invalidateCaches`** — bump `versionCounter` / `structuralCounter`, drop `allNodesCache`, evict affected entries from the sorted-children cache.
4. **`fireHooks`** — fire `onNodeRemoved` (for removed + recreated), then `onNodeAdded` (for added + recreated), then `onComponentChanged` (for touched only). **Order matters for index-maintaining hooks**: if add fired first for a recreated node, index hooks that untrack-in-remove would leave the fresh node net-untracked.
5. **`fanOut`** — emit to node listeners, children listeners, structure listeners, and the all-listener with dirty ids.

Re-entrant writes from hooks are guarded by `isNotifying` + `assertNotNotifying` — hooks must not synchronously mutate the graph (deferred via `queueMicrotask`).

### Transactions (`transact.ts`)

All writes route through `transact(ydoc, origin, fn)`. The helper no-ops re-entrant calls so compound operations can nest without breaking undo batching. `origin` is always the `WorkspaceDoc` instance (tracked) or `BOOTSTRAP_ORIGIN` (explicitly skipped by undo).

### Lifecycle hooks

`NodeLifecycleHooks` is owned by this package (not `@repo/engine`). `WorkspaceDoc` merges per-page hooks from `VariableBindingIndex.createHooksForPage` + `ComponentRegistry.createHooksForPage` and feeds them to each `SceneGraph.setHooks()`.

Hooks diff-update rather than wipe-and-rebuild:
- `BindingIndex.onComponentChanged` computes `(oldPaths, newPaths)` from its reverse map + the fresh node and applies only the delta.
- `ComponentRegistry.onComponentChanged` adds or removes a single entry depending on `hasComponent(node, 'componentSet')`.

### Undo

`Undo` wraps `Y.UndoManager`:
- Stack capped at `UNDO_STACK_LIMIT = 100` (splice trim in `stack-item-added`)
- `pushLabel(label)` forces a step boundary via `stopCapturing` so labeled mutations don't coalesce with prior writes; the label is attached to the next captured entry
- `addToScope(yType)` exposed so newly-added pages can be undone atomically
- `captureTimeout = 500ms`

## Entry Points

```
@repo/workspace
├── WorkspaceDoc         — top-level owner (ctor seeds meta + first page)
├── WorkspacePage        — per-page wrapper (owns SceneGraph)
├── SceneGraph           — main API surface for node CRUD + subscriptions
├── VariableStore        — variable sets, modes, collections
├── VariableBindingIndex — reverse index for variable → nodes
├── ComponentRegistry    — componentSet index per page
├── Undo / UNDO_STACK_LIMIT
├── Persistence          — y-indexeddb binding
├── createWorkspaceIndex — workspace-list indexing
└── NodeLifecycleHooks (type)
```

## React integration

The web app exposes a React context + hooks (`WorkspaceDocContext`, `useWorkspaceDoc`, `useSceneGraph(pageId)`, `useNode`, `useChildren`, `useVariableStore`) that subscribe via `SceneGraph.subscribeNode / subscribeChildren / subscribeAll` and `useSyncExternalStore`. These live in `apps/web` — not in this package.

## Tests

```bash
pnpm --filter=@repo/workspace test
pnpm --filter=@repo/workspace test:watch
pnpm --filter=@repo/workspace check-types
```
