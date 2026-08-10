---
name: "@repo/workspace architecture"
description: "Architecture and API docs for @repo/workspace"
globs: "packages/workspace/**"
applyTo: "packages/workspace/**"
---

# @repo/workspace

Orchestration layer around `@repo/engine`. Composes the domain model into a concrete, openable workspace: a Y.Doc with pages, variables, undo history, IndexedDB persistence, cross-page indexes, and the workspace-picker's index of all workspaces.

**Dependencies:** `@repo/engine` (SceneGraph, VariableStore, CRDT plumbing), `@repo/shared` (ref-counted pool), `yjs`, `y-indexeddb`.

## What lives here vs. in engine

- **Engine** owns the Yjs-backed `SceneGraph` and `VariableStore`, the observer pipeline, the `transact()` helper, and the node/variable/geometry/layout types.
- **Workspace** stitches those classes onto a concrete Y.Doc, adds IndexedDB persistence + StrictMode safety, wires labeled undo, keeps cross-page indexes in sync via hooks, and publishes a cross-workspace listing.

Put differently: engine is a set of reusable document-model primitives. Workspace is a specific product-shaped document built from them.

## Folder layout

```
src/
├── index.ts                  — public barrel
├── testing.ts                — @repo/workspace/testing subpath export
├── types.ts                  — UserId
│
├── doc/                      — top-level composition (3 classes)
│   ├── WorkspaceDoc.ts       — one open workspace (owns Y.Doc + everything below)
│   ├── WorkspacePage.ts      — per-page wrapper (owns one SceneGraph)
│   └── WorkspaceIndex.ts     — separate Y.Doc listing all workspaces
│
├── indexes/                  — cross-page lookup indexes, kept in sync via NodeLifecycleHooks
│   ├── ValueSourceIndex.ts   — referenced source path → BoundNodeRef[]
│   └── ComponentRegistry.ts  — componentSet ids per page
│
├── surface/                  — @repo/workspace/surface subpath export — types-only surface contract consumed by @repo/ai (WorkspaceSurface, events, reads, awareness, actions, plus event/snapshot/view shapes)
│   ├── index.ts              — barrel of surface types
│   └── types.ts              — WorkspaceSurface, WorkspaceEvents/Reads/Awareness/Actions, all *Event / *View / SceneSnapshot / PageMeta / WorkspaceMeta
│
├── operations/               — @repo/workspace/operations subpath export — typed operation specs, LocalScene preview interpreter, committed-doc mutation helpers
│   ├── index.ts              — barrel
│   ├── types.ts              — Operation discriminated union, OperationResult<T>, 16 *Input shapes (InsertNodeInput, MoveNodeInput, WrapInContainerInput, …)
│   ├── applyOpToLocalScene.ts — preview interpreter (Operation → LocalScene ghosts), consumed by apps/web preview consumer
│   ├── insertNodeForest.ts   — insertNodeForest(doc, pageId, nodes, { label, parentId? }): one doc.atomic → batchUpdate → parents-first addNode → maybeCleanupNode sweep = a forest of pre-built nodes inserted as ONE undo. The shared "bulk import" insert step; both importers (web-import + .fig) route through it (callers sort to parents-first first).
│   └── createImportedWorkspace.ts — createImportedWorkspace({ workspaceName }, populate): the shared "import → NEW workspace" orchestration. Owns the parts every bulk importer repeats — id generation, the pooled WorkspaceDoc.open, and the handle LIFECYCLE — and takes a `populate(doc)` callback for the feature-specific insert (web: one page; .fig: many pages, one outer atomic). Returns just `{ workspaceId }`. After populate it RELEASES the import's pool handle fire-and-forget (`void doc.destroy()`), so the editor's navigation re-open coalesces onto the warm instance (or reloads from IDB) instead of the import pinning the doc + its IDB provider for the session — NOT awaited, since awaiting would block on the teardown-defer and tear the doc down before the re-open could coalesce.
│   └── candidate/            — the candidate-operation contract: a validated, replayable
│                                batch a generator may apply to a page
│       ├── candidateOperation.ts — the 17-member `CandidateOperation` union +
│                                   `parseCandidateOperations` (a trust boundary: exact keys,
│                                   byte/depth budgets, deep freeze; component payloads are
│                                   validated by the engine snapshot codec, not re-implemented)
│       ├── applyCandidateOperations.ts — validate → isolated dry run → re-validate →
│                                   atomic execution through `WorkspaceActionRunner` as ONE
│                                   labeled undo step; frozen resources are re-hashed before use
│       ├── createCandidateInstance.ts / nodeForestToCandidateOperations.ts — producers
│       ├── postInsertEditContract.ts / postInsertEditPrivacyProjection.ts — strict bounded,
│                                   content-free edit-batch wire contract and privacy projection
│       ├── postInsertEditCapture.ts — consented local tracked transaction attribution,
│                                   deterministic batching, retry, and lifecycle cleanup
│       └── index.ts
│
├── snapshots/                — canonical native scene data ⇄ a workspace
│   ├── createWorkspaceFromNativeSnapshot.ts — decode-before-write hydration into a fresh
│                                ephemeral doc + `validateNativeSnapshotResourceClosure`
│   └── variableSetResourceShape.ts — the ONE mapping between a portable, path-keyed variable
│                                set (what a resource bundle hashes) and the store's
│                                identity-keyed one
│
├── undo/Undo.ts              — Y.UndoManager wrapper with labeled stack items
└── persistence/Persistence.ts — y-indexeddb wrapper with StrictMode safety
```

The CRDT primitives (`SceneGraph`, `VariableStore`, `transact`, `FractionalIndex`, observer helpers, `NodeLifecycleHooks`) live in `@repo/engine` and are used directly.

## Public API

Canonical production entry point is the async factory:

```ts
import { WorkspaceDoc } from '@repo/workspace';

const doc = await WorkspaceDoc.open({
  workspaceId: 'w1',
  workspaceName: 'My workspace',
});
// → y-indexeddb attached, initial sync awaited, default page + default
//   `global` variable set seeded if empty
```

The sequencing guarantee is critical: **construct → attach → await sync → seed only if empty**. Never call `new WorkspaceDoc(...)` directly — the constructor is private. Seeding in the constructor would collide with persistence loading previously-saved state and cause duplicate-page accumulation on every re-entry (amplified 2× under React StrictMode). A concurrent-open coalescer ensures parallel `open()` calls on the same `workspaceId` share the same in-flight boot.

A cold doc gets a default `Page 1` plus a default lowercase `global` variable set so the variable manager has somewhere to write tokens without forcing the user to create a set first. Each guard checks `size === 0` so the hot-start path (same `bootstrapIfEmpty` runs again post-sync) doesn't double-seed when state already exists.

Barrel exports from `./src/index.ts`:

| Export | Purpose |
|--------|---------|
| `WorkspaceDoc`, `WorkspaceDocOptions` | top-level composition |
| `workspaceDbName(id)` | canonical IDB database name — `designer-workspace-${id}` |
| `WorkspacePage` | per-page wrapper |
| `ValueSourceIndex`, `BoundNodeRef` | reverse index: referenced source path → nodes |
| `ComponentRegistry` | componentSet nodes per page |
| `Undo`, `UNDO_STACK_LIMIT`, `UndoEvent`, `UndoEventHandler`, `UndoEventType`, `UndoStackItem` | undo manager |
| `AtomicError` | thrown by `doc.atomic` on rollback |
| `atomicWithStackItemMeta(doc, label, patchMeta, fn)` | atomic + caller-controlled stack-item meta patch (see Undo §) |
| `Persistence` | y-indexeddb wrapper |
| `createWorkspaceIndex`, `WorkspaceIndex`, `WorkspaceIndexEntry` | cross-workspace listing |
| `createWorkspaceFromNativeSnapshot`, `identityKeyedVariableSet`, `resourceShapeFromSet` | native snapshot hydration + the portable ⇄ canonical variable-set mapping |
| `parseCandidateOperations`, `applyCandidateOperations`, `createCandidateImmutableResourceContext`, `createCandidateInstance`, `nodeForestToCandidateOperations` | the candidate-operation contract |
| `parseCandidatePlacementAuthorization`, `parseCandidatePlacementBinding`, `parseCandidatePlacementGuard`, `parseCandidateOperationsArtifact`, `parseDesignProgramSourceMap`, `CandidatePlacementContractError` | strict placement trust-boundary parsers and their public `invalid-placement-contract` classification |
| `createCandidatePlacementAuthorization`, `deriveCandidatePlacementOperations`, `bindCandidatePlacement` | host-authored placement authorization, read-only deterministic derivation, and isolated cumulative replay proof |
| `hashCandidateOperations`, `hashCandidatePlacementOperations` | canonical hashes for the complete strictly parsed operation sequence and the placement-only suffix, respectively; the complete hasher captures one descriptor-safe snapshot under the 8 MiB / 10,000-entry limits before parsing |
| `createPostInsertEditCaptureSession`, `parsePostInsertEditBatch`, `POST_INSERT_EDIT_BATCH_CONTRACT_HASH` | consented, receipt-bound observation of local tracked edits beneath committed candidate roots; emits deterministic bounded category/count summaries and privacy-projection hashes only |

`candidate-place` is the only authority mode that can execute the
`placeCandidateRoot` operation. Placement is not a parallel mutation path: it
stays inside the shared candidate executor's **validate → isolated dry run →
re-validate → atomic execute** invariant. `candidate-create` and
`candidate-patch` reject every placement operation, and placement cannot widen
ordinary candidate operations to mutate an existing parent or sibling.
`assertAndApplyCandidateRootPlacement` is deliberately internal: the public
barrel exposes read-only target validation/derivation, while every public
placement mutation route funnels through `applyCandidateOperations`.

A successful `bindCandidatePlacement` handoff returns both the frozen cumulative
artifact and `cumulativeOperationsHash`. That hash covers the complete creation
and placement operation sequence and is equal across repeated independent binds.
Its parser, deep-freeze, and hash all consume the same bounded canonical
descriptor snapshot; no live proxy value is reread after validation.
It is distinct from `placementBinding.placementOperationHash` (the placement
suffix only), from the artifact's source/snapshot references, and from the
placement-binding hash.

`SceneGraph`, `VariableStore`, `transact`, `NodeLifecycleHooks`, and the subscription listener types come from `@repo/engine/scene` / `@repo/engine/variables` directly — consumers import them from there, not from this barrel. The barrel currently also re-exports `SceneGraph` + `transact` + listener types for transitional compatibility; new code should import from engine.

### Post-insert edit observation

Post-insert capture is an observational workspace boundary, not a mutation or
selection authority. A session starts only after independently re-hashing the
current page snapshot against an exact `CandidateCommitReceiptV1`, confirming
every unique created root, and receiving explicit telemetry consent. It listens
at the Yjs transaction boundary and includes only local tracked direct, undo,
and redo changes attributable to those roots. Remote, ephemeral, bootstrap,
selection/viewport, and outside-subtree writes are excluded.

Serialized batches contain closed category/source/node counts, elapsed counts,
and hashes of a projection limited to node identity/type/parent relation,
component-key presence, finite geometry, and text-length buckets. Raw text,
names, paint/material/resource/variable/plugin values, snapshots, node payloads,
prompts, presentation order, and pick labels are never serialized or hashed.
Delivery runs after the editor transaction and cannot roll back or block it;
failed bounded batches remain retryable, while close, abort, destroy, root
deletion, and exact limits detach observation idempotently.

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
│           └── nodes  Y.Map<nodeId, Y.Map>    — managed by engine's SceneGraph
├── sets               Y.Map<setId, Y.Map>     — variable sets
├── modes              Y.Map<modeId, Y.Map>    — variable modes
├── collections        Y.Map<collectionId, Y.Map>
├── activeModes        Y.Map<collectionId, modeId>   — shared theme context
├── setStatuses        Y.Map<setId, 'enabled' | 'source' | 'disabled'>
└── editingSessions    Y.Map<clientId, nodeId | null>  — per-client text-editing target
```

The per-client `editingSessions` slot is what gives entering/exiting text-editing mode an undo entry. Local writes go through `doc.atomic('Enter editing' / 'Exit editing', () => doc.setLocalEditingNodeId(...))`; the matching stack item's selection-sidecar meta is overridden with the PRE-write snapshot (via `atomicWithPreSelectionSnapshot` in `apps/web`) so undo lands back in "no editing" rather than restoring the post-write state. Multiplayer-ready: foreign client slots stay in the map, future awareness UI can read them.

Each page gets its own `SceneGraph` instance scoped to `page.nodes`. The variable store reads the five top-level Y.Maps (`sets` / `modes` / `collections` / `activeModes` / `setStatuses`).

Node layout inside `yNodes.get(nodeId)` is documented in `@repo/engine/scene/keys.ts` — `sys:*` for identity + ordering, per-component prefixes (`transform:`, `appearance:`, `text:`, …) for scalars, bare keys (`fills`, `strokes`, `effects`, `points`, `path`, `bindings`, `variableModeOverrides`) for nested Y types.

## Writes

All mutations route through `transact(ydoc, origin, fn)` from `@repo/engine/scene`. Two
wrappers stamp the right origin:

- **`doc.atomic(label, fn)`** — user-visible action. `fn` can be sync or async (any number
  of `await`s inside). The method always returns `Promise<T>`. Every Y.Doc write inside
  becomes:
  - one entry on the undo stack, labeled
  - one outbound update bundle for collaboration peers
  - one IndexedDB flush
  - one selection sidecar snapshot

  Reentrant: nested `atomic(...)` calls from within an outer atomic's `fn` are no-ops —
  writes flow into the outer atom under the outer's label. Top-level `atomic` calls
  serialize through a per-doc `ActionQueue` so concurrent callers (e.g. `Promise.all`)
  never overlap. `open()` and `commit()` both call `Undo.stopCapturing()` so an
  atomic's stack item never coalesces with a sibling write that lands within
  `Y.UndoManager`'s 500ms `captureTimeout` — necessary because the manager merges
  same-window writes across origins (so e.g. a `ySyncPlugin` typing burst that
  fires right after `'Enter editing'` would otherwise be undone together with it).

  > **Note:** `doc.undo.undo` / `doc.undo.redo` are NOT currently queue-protected — a
  > user `Cmd+Z` fires immediately even if an atomic is mid-flight. The wrapping was
  > reverted because `AtomicContext.rollback` calls `doc.undo.undo()` synchronously in
  > a loop (`while undoStackLength > baseline`) and the async queue wrapper broke that
  > invariant. See `TODO(queue-protect-undo)` in `src/atomic/attachAtomic.ts` for the
  > fix direction. Rare in practice today (no AI UI integration).

  On error: writes are reverted via UndoManager, network/persistence buffers are dropped,
  and an `AtomicError` is thrown to the caller (with `rolledBack: true` signaling
  document state is restored).

```ts
// User-visible gesture — one labeled undo stack entry.
await doc.atomic('Move', () => {
  for (const id of selectedIds) {
    page.sceneGraph.updateComponent(id, 'transform', { x: newX, y: newY });
  }
});
```

- **`doc.ephemeralLive(fn)`** — drag-tick presence writes during a gesture. NOT
  tracked by undo. Bypasses the action queue. Paired with one `doc.atomic` on pointerup
  to land the whole gesture as a single labeled undo step.

```ts
// Live-preview gesture (pointermove). NOT tracked by undo. Paired with a
// single doc.atomic on pointerup.
doc.ephemeralLive(() => {
  page.sceneGraph.updateComponent(id, 'transform', { x, y });
});
```

`doc.atomic` forces a step boundary via `stopCapturing()` so adjacent atomic calls don't coalesce into a single undo entry.

## Undo

Wraps `Y.UndoManager` with a stack cap (`UNDO_STACK_LIMIT = 100`) and a labeled-origin protocol. `peekUndoLabel()` / `peekRedoLabel()` return the top stack item's label for UI display. `on('stack-item-added' | 'stack-item-popped', cb)` for external subscribers.

Per-user state like selection and editing caret is NOT in the Y.Doc. The web app attaches a sidecar in `useUndoSelectionSidecar` that snapshots `selectedIds` + `editingPathId` + caret into `stackItem.meta` on every add and restores on every pop — a workaround for `yjs#611` where meta isn't auto-carried when an item moves between stacks.

Bootstrap writes (first-page seed) use a dedicated `{ kind: 'bootstrap' }` origin that the UndoManager is configured to ignore, so the initial page can't be reverted by the user's first Cmd+Z.

### `atomicWithStackItemMeta(doc, label, patchMeta, fn)`

Generic helper for "open a labelled atomic AND stamp custom meta onto the resulting stack item before the global sidecar runs". The default flow is the global subscriber (e.g. `useUndoSelectionSidecar` in apps/web) writing a POST-write snapshot on every `stack-item-added`. For atomics where the post-write state isn't what should be restored on undo (the wrapper / unwrap / delete-selection / create-via-tool family — anything that mutates `selectedIds` as part of the same action), this helper lets the caller stamp PRE-write meta + raise an opt-out flag the global subscriber respects.

```ts
await atomicWithStackItemMeta(
  doc,
  'Wrap in frame',
  (meta) => {
    meta.set(SKIP_GLOBAL_SELECTION_KEY, true);    // tell the sidecar to skip
    meta.set(SELECTION_KEY, preWrapSelection);    // pre-write snapshot
  },
  () => sceneGraph.wrapInContainer(ids, 'frame'),
);
```

Contract:
- `patchMeta` fires synchronously while the stack item is on top of the undo stack. It can `meta.set(...)` any keys.
- If the atomic body produces NO tracked Yjs writes, no stack item is created — `patchMeta` is never invoked. The internal one-shot listener self-unsubscribes; a `finally { off() }` safety belt cleans up regardless so stale listeners never stamp the NEXT atomic.
- Data-driven, not order-dependent. Whether the global subscriber's listener fires before or after this helper's, the final stack-item meta is consistent because callers stamp explicit opt-out flags (e.g. `SKIP_GLOBAL_SELECTION_KEY`) instead of racing to write the same key last.

Apps/web's `atomicWithPreSelectionSnapshot` is a thin specialization of this — bakes in the SKIP flag + selection-snapshot key so callers only pass the snapshot itself.

## Cross-page indexes

Kept in sync via per-page `NodeLifecycleHooks` (hook contract defined in `@repo/engine/scene`):

- **`ValueSourceIndex`** — `referenced source path → BoundNodeRef[]`. A node's `valueSources` entries each hold a source string; the index keys off every path the source references (`findReferences`), so an expression like `{a} * {b}` registers under both. Used by `propagateValueSources` and rename-with-consumers. Maintains a reverse index `pageId:nodeId → Set<path>` so `onNodeRemoved` is O(k) instead of O(all paths).
- **`ComponentRegistry`** — `pageId → Set<componentSetId>`. Used by renderer
  scene-geometry projection and component operations.

Both are wired in `WorkspaceDoc.bootstrapPage`: each page gets merged hooks from both indexes, attached via `SceneGraph.setHooks`. On page removal, both indexes drop the page's entries.

## Persistence

`Persistence` wraps `y-indexeddb` with two pieces of glue:

- **StrictMode safety** — `destroy()` awaits the provider's in-flight `whenSynced` before tearing down so React 19's double-mount-then-unmount (yjs/y-indexeddb#20) doesn't truncate the IDB write.
- **Canonical DB name** — `workspaceDbName(id)` derives the IndexedDB database name from the workspace id, so distinct workspaces get isolated stores.

The `WorkspaceDoc.open()` factory constructs `Persistence` and awaits `whenSynced()` before handing the doc out — hooks and seeding run on a hydrated document, never a half-loaded one.

## Ephemeral documents and the resource registries

`WorkspaceDoc.createEphemeral(opts)` is the production factory for an isolated document with **no persistence and no pool membership**: two calls for the same `workspaceId` yield two independent instances, and `destroy()` tears the instance down immediately rather than handing it to the pool's deferred release. Candidate execution runs its dry run on one of these, and native-snapshot hydration builds one — neither may contend with the user's real document, and neither may attach IndexedDB. The caller owns the lifecycle.

`doc.addImage(hash, bytes)` / `getImage(hash)` and `doc.addFont(id, bytes)` / `getFont(id)` are the two document resource registries. Both copy on write and on read — Yjs hands back the stored reference, so without the copy a caller could mutate the document's bytes behind the CRDT's back. Both roots stay **outside** the UndoManager scope: bytes are keyed by an immutable id, so undoing the fill (or text run) that referenced them leaves a harmless dedup-forever orphan instead of dropping bytes another node may still reference.

## Editing sessions

`doc.setLocalEditingNodeId(nodeId | null)` writes the local client's slot of `editingSessions` under the WorkspaceDoc-as-tracked-origin, so it lands on the undo stack when wrapped in `doc.atomic(...)`. `doc.setLocalEditingNodeIdSilently(nodeId | null)` writes the same slot through `ephemeralLive` (untracked), used by system-driven exits — page switch, selection pruning on external node removal — where layering an "Exit editing" undo entry on top of the source action would create noise. `doc.getLocalEditingNodeId()` reads the local slot; `doc.subscribeEditingSessions(cb)` fans Y.Map changes out for consumers (the apps/web editing-store bridge plus future multiplayer awareness UI).

## House rules

- **Every mutation goes through `transact(...)`** (or `await doc.atomic(...)` / `doc.ephemeralLive`). Use `doc.atomic` for user-visible actions so the undo label is set.
- **Never attach `observeDeep` on an ancestor of `yNodes`** — use shallow `observe` + per-entity observers. (See the engine README's observer pipeline notes for why.)
- **Hooks must not mutate synchronously**. Defer with `queueMicrotask()` if you must.
- **Respect the constructor's privacy** — go through `WorkspaceDoc.open()` (production) or `WorkspaceTesting.open()` (tests).
- **Shadow cache is reference-stable across unchanged slots** (managed by engine). When writing consumers, lean on `Object.is` comparisons.
- **`Y.Array` entries inside fills/strokes/effects carry `sys:index`**. Use `sortedArrayEntriesBySysIndex` from `@repo/engine/scene` to read them in order.

## Testing

```bash
pnpm workspace:test
pnpm workspace:test:watch
pnpm workspace:check-types
```

Tests use `WorkspaceTesting.open(...)` for ephemeral in-memory docs; the one persistence-regression test uses a UUID-prefixed `workspaceId` to isolate its IDB scope.
