# @repo/workspace

Yjs-backed CRDT foundation for the design tool. Owns persistence, observer reactivity, undo/redo, variables, and cross-page indexes.

## Key concepts

- **Y.Doc backing** — every mutation goes through `transact(ydoc, origin, fn)`; the `WorkspaceDoc` instance is the tracked origin for undo. Labeled writes use `workspaceDoc.labeledTransact(label, fn)` which carries a structured `LocalOrigin` (`{ kind, label, host }`); the `stack-item-added` handler reads the label off the origin and stamps it onto `stackItem.meta`.
- **Shadow cache** — each node has a POJO mirror in `SceneGraph.shadow`, kept in sync by a single `observeDeep` on the nodes map. Reads never hit Y.Map on the hot path.
- **Structural sharing** — when only one component slot changes, the rebuild re-uses unchanged slots by reference, so `Object.is` comparisons in consuming layers stay cheap.
- **Phased observer pipeline** — `scanEvents` → `applyShadowChanges` → `invalidateCaches` → `fireHooks` → `fanOut`. Hooks must not synchronously mutate the graph; re-entrancy is asserted in dev.
- **Auto-maintained indexes** — `VariableBindingIndex` (variablePath → nodes) and `ComponentRegistry` (componentSet nodes per page) stay in sync via per-page `NodeLifecycleHooks`.

## Public API

Exports from `./src/index.ts`:

- `WorkspaceDoc`, `WorkspaceDocOptions` — top-level composition owner
- `WorkspacePage` — per-page wrapper; owns one `SceneGraph`
- `SceneGraph` — node CRUD + subscription API; also exports `NodeListener`, `ChildrenListener`, `StructureListener`, `AllListener`
- `VariableStore` — variables, modes, collections
- `VariableBindingIndex`, `BoundNodeRef` — reverse index for variable → nodes
- `ComponentRegistry` — componentSet index per page
- `Undo`, `UNDO_STACK_LIMIT` — `Y.UndoManager` wrapper with stack cap + labels
- `Persistence` — optional y-indexeddb binding
- `createWorkspaceIndex`, `WorkspaceIndex`, `WorkspaceIndexEntry` — workspace listing
- `transact`, `LocalOrigin`, `LocalOriginKind` — transaction helper + structured origin types
- `NodeLifecycleHooks` (type)

## Bootstrap example

```ts
import { WorkspaceDoc } from '@repo/workspace';

const doc = new WorkspaceDoc({
  workspaceId: 'w1',
  workspaceName: 'My Workspace',
});

// Optional: attach IndexedDB cache.
await doc.attachPersistence('designer-w1');

const page = doc.getPages()[0]!;
doc.labeledTransact('Add rect', () => {
  page.sceneGraph.addNode({
    id: 'n1',
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  });
});

doc.undo.undo();  // reverts the addNode
console.log(doc.undo.peekRedoLabel()); // 'Add rect'

await doc.destroy();
```

Subscribe to changes:

```ts
const unsubscribe = page.sceneGraph.subscribeNode('n1', (node) => {
  // fires once per observer batch that touched n1
});
```

## Testing

```bash
pnpm --filter=@repo/workspace test
pnpm --filter=@repo/workspace test:watch
pnpm --filter=@repo/workspace check-types
```
