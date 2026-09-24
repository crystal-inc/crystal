---
name: "@repo/workspace architecture"
description: "Architecture and API docs for @repo/workspace"
globs: "packages/workspace/**"
applyTo: "packages/workspace/**"
---

# @repo/workspace

Orchestration layer around `@repo/engine`. Composes the domain model into concrete workspace documents and the product workspace catalog: Y.Docs with pages, Tokens, undo history, IndexedDB persistence, and cross-page indexes.

**Dependencies:** `@repo/engine` (SceneGraph, TokenStore, CRDT plumbing), `@repo/shared` (ref-counted pool), `yjs`, `y-indexeddb`.

## What lives here vs. in engine

- **Engine** owns the Yjs-backed `SceneGraph` and `TokenStore`, the observer pipeline, the `transact()` helper, and the node/Token/geometry/layout types.
- **Workspace** stitches those classes onto a concrete Y.Doc, adds IndexedDB persistence + StrictMode safety, wires labeled undo, keeps cross-page indexes in sync via hooks, and publishes a cross-workspace listing.

Put differently: engine is a set of reusable document-model primitives. Workspace is a specific product-shaped document built from them.

## Folder layout

```
src/
├── index.ts                  — public barrel
├── testing.ts                — @repo/workspace/testing subpath export
├── types.ts                  — UserId
│
├── doc/                      — top-level document composition
│   ├── WorkspaceDoc.ts       — one open workspace (owns Y.Doc + everything below)
│   └── WorkspacePage.ts      — per-page wrapper (owns one SceneGraph)
│
├── indexes/                  — cross-page lookup indexes, kept in sync via NodeLifecycleHooks
│   ├── ValueSourceIndex.ts   — referenced source path → exact ConsumerAddress[]
│   ├── PropertySourceDiagnostics.ts — runtime invalid-binding state by ConsumerAddress
│   └── ComponentRegistry.ts  — componentSet ids per page
│
├── surface/                  — @repo/workspace/surface subpath export — types-only surface contract for product integrations (WorkspaceSurface, events, reads, awareness, actions, plus event/snapshot/view shapes)
│   ├── index.ts              — barrel of surface types
│   └── types.ts              — WorkspaceSurface, WorkspaceEvents/Reads/Awareness/Actions, all *Event / *View / SceneSnapshot / PageMeta / WorkspaceMeta
│
├── operations/               — @repo/workspace/operations subpath export — typed operation specs, LocalScene preview interpreter, committed-doc mutation helpers
│   ├── index.ts              — barrel
│   ├── types.ts              — Operation discriminated union, OperationResult<T>, 16 *Input shapes (InsertNodeInput, MoveNodeInput, WrapInContainerInput, …)
│   ├── applyOpToLocalScene.ts — isolated preview interpreter (Operation → LocalScene ghosts)
│   ├── insertNodeForest.ts   — insertNodeForest(doc, pageId, nodes, { label, parentId? }): one doc.atomic → batchUpdate → parents-first addNode → maybeCleanupNode sweep = a forest of pre-built nodes inserted as ONE undo. The shared "bulk import" insert step; both importers (web-import + .fig) route through it (callers sort to parents-first first).
│   ├── createImportedWorkspace.ts — createImportedWorkspace({ workspaceId, workspaceName, register }, populate): the shared "import → NEW workspace" document orchestration. The product application supplies the canonical ID and metadata callback; this helper owns the pooled WorkspaceDoc open, populate-before-register transaction boundary, failure cleanup, and warm handoff lifecycle. Successful imports hold their document until editor bootstrap claims the handoff (or the safety net expires), so the pool refcount never drops to zero during navigation.
│   ├── values/                — direct atomic Property-source prepare+edit, indexed propagation, and consumer routing
│   └── candidate/            — validated, replayable candidate-operation batches
│       ├── candidateOperation.ts — trust-boundary parsing, budgets, exact keys, and deep freeze
│       ├── applyCandidateOperations.ts — validate → isolated dry run → re-validate →
│                                   atomic execution through `WorkspaceActionRunner` as one
│                                   labeled undo step; frozen resources are re-hashed before use
│       ├── createCandidateInstance.ts / nodeForestToCandidateOperations.ts — producers
│       ├── postInsertEditContract.ts / postInsertEditPrivacyProjection.ts — strict bounded,
│                                   content-free edit-batch wire contract and privacy projection
│       ├── postInsertEditCapture.ts — consented local tracked transaction attribution,
│                                   deterministic batching, retry, and lifecycle cleanup
│       └── index.ts
│
├── snapshots/                — canonical native scene data ⇄ a workspace
│   ├── createWorkspaceFromNativeSnapshot.ts — validated hydration into an ephemeral document
│   └── tokenSetResourceShape.ts — portable path-keyed ⇄ canonical identity-keyed mapping
│
├── undo/Undo.ts              — Y.UndoManager wrapper with labeled stack items
└── persistence/Persistence.ts — y-indexeddb wrapper with StrictMode safety
```

The CRDT primitives (`SceneGraph`, `TokenStore`, `transact`, `FractionalIndex`, observer helpers, `NodeLifecycleHooks`) live in `@repo/engine` and are used directly.

## Public API

Canonical production entry point is the async factory:

```ts
import { WorkspaceDoc } from '@repo/workspace';

const doc = await WorkspaceDoc.open({
  workspaceId: 'w1',
  workspaceName: 'My workspace',
});
// → y-indexeddb attached, initial sync awaited, default page seeded if empty
```

The sequencing guarantee is critical: **construct → attach → await sync → seed only if empty**. Never call `new WorkspaceDoc(...)` directly — the constructor is private. Seeding in the constructor would collide with persistence loading previously-saved state and cause duplicate-page accumulation on every re-entry (amplified 2× under React StrictMode). A concurrent-open coalescer ensures parallel `open()` calls on the same `workspaceId` share the same in-flight boot.

A server-backed document can defer that seed. With `onFreshDocument: async () => 'await-authority'`, an empty document binds no roots, writes nothing and starts no runtime; `isAwaitingAuthority()` is true and only `ydoc`, `id`, `captureSnapshot` and `destroy` are usable. The owner then calls `completeFreshHydration('seed')` when the server reports the document missing, or `completeFreshHydration('authoritative')` once the server's state has been applied to `ydoc` (an empty state rejects with `WorkspaceAuthoritativeStateEmptyError`, code `AUTHORITATIVE_STATE_EMPTY`). `whenHydrated()` resolves when initialization completes. The option is ignored for persisted documents, and without it every fresh document seeds as before. Because `open()` is pooled per id, the first opener's policy wins.

A cold doc gets a default `Page 1` and zero Token Sets. The first Token authored without a selected Set creates `Global` together with that Token in one workspace action, so undo removes both and redo restores both. Each seed guard checks `size === 0` so the hot-start path (same `bootstrapIfEmpty` runs again post-sync) doesn't double-seed when state already exists.

Barrel exports from `./src/index.ts`:

| Export                                                                                                   | Purpose                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `WorkspaceDoc`, `WorkspaceDocOptions`, `workspaceDbName(id)`, `WorkspacePage`                            | document composition                                                                      |
| `ValueSourceIndex`, `ConsumerAddress`, `PropertySourceDiagnostics`, `ComponentRegistry`                  | cross-page source ownership, runtime diagnostics, and component indexes                   |
| `Undo`, `AtomicError`, `atomicWithStackItemMeta(...)`, `atomicWithBinaryResources(...)`                  | labeled undo plus rollback-safe candidate resource writes                                 |
| `Persistence`                                                                                            | IndexedDB persistence                                                                     |
| `createLocalWorkspaceCatalog`, `WorkspaceCatalog`                                                        | product workspace metadata and visits                                                     |
| `createWorkspaceFromNativeSnapshot`, `identityKeyedTokenSet`, `resourceShapeFromSet`                     | native snapshot hydration and Token Set resource mapping                                  |
| `createToken`, `setPropertySource`, `propagateValueSources`, `propagateAllValueSources`                  | lazy first-Token creation, atomic Property-source apply/detach, and indexed re-evaluation |
| candidate-operation parsers, applicators, placement binders, commit contracts, and producers             | validated generator-to-workspace contract                                                 |
| `createPostInsertEditCaptureSession`, `parsePostInsertEditBatch`, `POST_INSERT_EDIT_BATCH_CONTRACT_HASH` | consented, bounded post-insert edit summaries                                             |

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

`SceneGraph`, `TokenStore`, `transact`, `NodeLifecycleHooks`, and the subscription listener types come from `@repo/engine/scene` / `@repo/engine/tokens` directly — consumers import them from there, not from this barrel. The barrel currently also re-exports `SceneGraph` + `transact` + listener types for transitional compatibility; new code should import from engine.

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
names, paint/material/resource/Token/plugin values, snapshots, node payloads,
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
├── tokenSets          Y.Map<tokenSetId, Y.Map> — Token Sets with nested `tokens`
├── themes             Y.Map<themeId, Y.Map>    — Token Themes with `tokenSetStatuses`
├── themeGroups        Y.Map<themeGroupId, Y.Map> — Token Theme Groups with `themeIds`
├── activeThemes       Y.Map<themeGroupId, themeId> — shared Token Theme context
├── tokenSetStatuses   Y.Map<tokenSetId, 'enabled' | 'reference-only' | 'disabled'>
└── editingSessions    Y.Map<clientId, nodeId | null>  — per-client text-editing target
```

The per-client `editingSessions` slot is what gives entering/exiting text-editing mode an undo entry. Local writes go through `doc.atomic('Enter editing' / 'Exit editing', () => doc.setLocalEditingNodeId(...))`; the matching stack item's selection-sidecar meta is overridden with the PRE-write snapshot (via `atomicWithPreSelectionSnapshot` in `apps/web`) so undo lands back in "no editing" rather than restoring the post-write state. Multiplayer-ready: foreign client slots stay in the map, future awareness UI can read them.

Each page gets its own `SceneGraph` instance scoped to `page.nodes`. The Token store reads the five canonical top-level Y.Maps (`tokenSets` / `themes` / `themeGroups` / `activeThemes` / `tokenSetStatuses`). Older root names are unsupported schema, not compatibility aliases.

Node layout inside `yNodes.get(nodeId)` is documented in `@repo/engine/scene/keys.ts` — `sys:*` for identity + ordering, per-component prefixes (`transform:`, `appearance:`, `text:`, …) for scalars, bare keys (`fills`, `strokes`, `effects`, `points`, `path`, `bindings`, `themeOverrides`) for nested Y types.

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
    meta.set(SKIP_GLOBAL_SELECTION_KEY, true); // tell the sidecar to skip
    meta.set(SELECTION_KEY, preWrapSelection); // pre-write snapshot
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

- **`ValueSourceIndex`** — `referenced source path → ConsumerAddress[]`, where each address preserves page, direct-node or instance-override ownership, and the exact binding target. A source is indexed under every referenced path, so `{a} * {b}` registers under both. Exact consumer keys back propagation, diagnostics, and rename-with-consumers; a bounded `page + owner node → Set<consumerKey>` reverse lookup keeps removal O(k) instead of scanning all paths.
- **`ComponentRegistry`** — `pageId → Set<componentSetId>`. Used by renderer
  scene-geometry projection and component operations.

Both are wired in `WorkspaceDoc.bootstrapPage`: each page gets merged hooks from both indexes, attached via `SceneGraph.setHooks`. On page removal, both indexes drop the page's entries.

## Persistence

`Persistence` wraps `y-indexeddb` with two pieces of glue:

- **StrictMode safety** — `destroy()` awaits the provider's in-flight `whenSynced` before tearing down so React 19's double-mount-then-unmount (yjs/y-indexeddb#20) doesn't truncate the IDB write.
- **Canonical DB name** — `workspaceDbName(id)` derives the IndexedDB database name from the workspace id, so distinct workspaces get isolated stores.

The `WorkspaceDoc.open()` factory constructs `Persistence` and awaits `whenSynced()` before handing the doc out — hooks and seeding run on a hydrated document, never a half-loaded one.

## Ephemeral documents and resource registries

`WorkspaceDoc.createEphemeral(opts)` creates an isolated document with no persistence and no pool membership. Calls using the same `workspaceId` still produce independent instances, and `destroy()` tears each one down immediately. Candidate dry runs and native-snapshot hydration use this path so they never contend with the user's persisted document or attach IndexedDB.

`doc.addImage(hash, bytes)` / `getImage(hash)` and `doc.addFont({ id, family, weight, italic, bytes })` / `getFont(id)` / `getFonts()` are document resource registries. Font resources retain their exact text tuple, letting isolated renderers match cloned document bytes to serialized text runs without guessing from an opaque resource id. Both registries copy on write and read so callers cannot mutate CRDT-owned byte arrays through shared references. The registries stay outside UndoManager scope: immutable, content-addressed resources may outlive the node that currently references them.

## Revisions and snapshots

Two APIs answer two different questions, and mixing them up is expensive.

| API                     | Cost                               | Use it for                                                                      |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| `doc.getRevision()`     | flat in document size (~0.1–0.5ms) | "has the document moved, and is it the state a stored artifact was built from?" |
| `doc.captureSnapshot()` | O(document size)                   | "give me bytes I can rebuild this document from"                                |

`getRevision()` hashes an encoded Yjs snapshot — the state vector **plus** the delete set. That pair is a complete identity of document state (every item any client created, and which of them are deleted), it is stable across processes and tabs, and its encoding stays small no matter how much content the document holds. A plain state vector is not enough: a deletion would not move it.

It deliberately does not reuse `computeImageHash` from `@repo/shared`. That digest answers "are these the same bytes", which is a different question with a different migration cost; a document identity must not be pinned to the image registry's key format.

`captureSnapshot()` returns `{ workspaceId, update, revision }` — a full, self-contained serialization, so it belongs on deliberate capture paths (rendering a preview, handing a document to an isolated worker) and nowhere near a per-edit path. `WorkspaceDoc.createEphemeralFromSnapshot(snapshot)` rebuilds an unpersisted, fully initialized document from one.

```ts
// Cheap: fires once per committed Yjs transaction (every keystroke,
// every layout frame, undo/redo, and applied remote updates).
const stop = doc.subscribeRevision((revision) =>
  scheduler.documentChanged(revision),
);

// Expensive: only when something actually needs the bytes.
const snapshot = doc.captureSnapshot();
```

`subscribeRevision` hands the listener a revision, never a snapshot — a subscription that materialized the document would make every keystroke cost the whole document. Yjs flattens nested transactions before emitting `afterTransaction`, so one outer transaction yields exactly one notification.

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
pnpm --filter @repo/workspace test:watch
pnpm workspace:check-types
```

Tests use `WorkspaceTesting.open(...)` for ephemeral in-memory docs; the one persistence-regression test uses a UUID-prefixed `workspaceId` to isolate its IDB scope.
