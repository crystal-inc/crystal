---
name: "@repo/workspace architecture"
description: "Architecture and API docs for @repo/workspace"
globs: "packages/workspace/**"
applyTo: "packages/workspace/**"
paths:
  - "packages/workspace/**"
---

# @repo/workspace

Orchestration layer around `@repo/engine`. Composes the domain model into concrete workspace documents and the product workspace catalog: Y.Docs with pages, Tokens, undo history, injected persistence, and cross-page indexes.

**Dependencies:** `@repo/engine` (SceneGraph, TokenStore, CRDT plumbing), `@repo/shared` (ref-counted pool), `yjs`, `y-indexeddb`.

## What lives here vs. in engine

- **Engine** owns the Yjs-backed `SceneGraph` and `TokenStore`, the observer pipeline, the `transact()` helper, and the node/Token/geometry/layout types.
- **Workspace** stitches those classes onto a concrete Y.Doc, adds native journal or IndexedDB persistence + StrictMode safety, wires labeled undo, keeps cross-page indexes in sync via hooks, and publishes a cross-workspace listing.

Put differently: engine is a set of reusable document-model primitives. Workspace is a specific product-shaped document built from them.

## Folder layout

```
src/
├── index.ts                  # public barrel
├── testing.ts                # @repo/workspace/testing subpath export
│
├── design-document/          # top-level design document composition
│   ├── WorkspaceDoc.ts       # one open workspace (owns Y.Doc + everything below)
│   └── WorkspacePage.ts      # per-page wrapper (owns one SceneGraph)
│
├── indexes/                  # cross-page lookup indexes, kept in sync via NodeLifecycleHooks
│   ├── ValueSourceIndex.ts   # referenced source path → exact ConsumerAddress[]
│   ├── PropertySourceDiagnostics.ts # runtime invalid-binding state by ConsumerAddress
│   └── ComponentRegistry.ts  # componentSet ids per page
│
├── surface/                  # @repo/workspace/surface subpath export: types-only surface contract for product integrations (WorkspaceSurface, events, reads, awareness, actions, plus event/snapshot/view shapes)
│   ├── index.ts              # barrel of surface types
│   └── types.ts              # WorkspaceSurface, WorkspaceEvents/Reads/Awareness/Actions, all *Event / *View / SceneSnapshot / PageMeta / WorkspaceMeta
│
├── operations/               # @repo/workspace/operations subpath export: typed operation specs, LocalScene preview interpreter, committed-doc mutation helpers
│   ├── index.ts              # barrel
│   ├── types.ts              # Operation discriminated union, OperationResult<T>, 16 *Input shapes (InsertNodeInput, MoveNodeInput, WrapInContainerInput, …)
│   ├── applyOpToLocalScene.ts # isolated preview interpreter (Operation → LocalScene ghosts)
│   ├── insertNodeForest.ts   # insertNodeForest(doc, pageId, nodes, { label, parentId? }): one doc.atomic → batchUpdate → parents-first addNode → maybeCleanupNode sweep = a forest of pre-built nodes inserted as ONE undo. The shared "bulk import" insert step; both importers (web-import + .fig) route through it (callers sort to parents-first first).
│   ├── addNodesOutsideHistory.ts # addNodesOutsideHistory(doc, pageId, nodes): page roots that are real content but never in undo history (add, the user's own edits and deletion, removal; removal finds them on whichever page they moved to and keeps anything else put inside them): a stand-in a background job owns, e.g. an import's placeholder frame
│   ├── createImportedWorkspace.ts # createImportedWorkspace({ workspaceId, workspaceName, register }, populate): the shared "import → NEW workspace" document orchestration. The product application supplies the canonical ID and metadata callback; this helper owns the pooled WorkspaceDoc open, populate-before-register transaction boundary, failure cleanup, and warm handoff lifecycle. Successful imports hold their document until editor bootstrap claims the handoff (or the safety net expires), so the pool refcount never drops to zero during navigation.
│   ├── values/                # direct atomic Property-source prepare+edit, indexed propagation, and consumer routing
│   └── candidate/            # retained document compatibility helpers
│       ├── preparedCandidateResourceStore.ts # verified resource bodies for snapshot hydration
│       ├── rawWorkspaceUpdateProtection.ts # protected-root guard for raw updates
│       └── index.ts          # public raw-update guard
│
├── snapshots/                # canonical native scene data ⇄ a workspace
│   ├── createWorkspaceFromNativeSnapshot.ts # validated hydration into an ephemeral document
│   └── tokenSetResourceShape.ts # portable path-keyed ⇄ canonical identity-keyed mapping
│
├── web-import/               # @repo/workspace/web-import: captured web layers → SourceImportIR
│                               with an injected font resolver; shared by product import and agent URL attachments
│
├── undo/Undo.ts              # the undo surface: labels, scopes, effects, receipts, events
├── history/HistoryManager.ts # store-agnostic history: performs undo / redo / atomic rollback
└── persistence/Persistence.ts # y-indexeddb wrapper with StrictMode safety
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

The sequencing guarantee is critical: **construct → attach → await sync → seed only if empty**. Never call `new WorkspaceDoc(...)` directly: the constructor is private. Seeding in the constructor would collide with persistence loading previously-saved state and cause duplicate-page accumulation on every re-entry (amplified 2× under React StrictMode). A concurrent-open coalescer ensures parallel `open()` calls on the same `workspaceId` share the same in-flight boot.

A server-backed document can defer that seed. With `onFreshDocument: async () => 'await-authority'`, an empty document binds no roots, writes nothing and starts no runtime; `isAwaitingAuthority()` is true and only `ydoc`, `id`, `captureSnapshot` and `destroy` are usable. The owner then calls `completeFreshHydration('seed')` when the server reports the document missing, or `completeFreshHydration('authoritative')` once the server's state has been applied to `ydoc` (an empty state rejects with `WorkspaceAuthoritativeStateEmptyError`, code `AUTHORITATIVE_STATE_EMPTY`). `whenHydrated()` resolves when initialization completes. The option is ignored for persisted documents, and without it every fresh document seeds as before. Because `open()` is pooled per id, the first opener's policy wins.

A cold doc gets a default `Page 1` and zero Token Sets. The first Token authored without a selected Set creates `Global` together with that Token in one workspace action, so undo removes both and redo restores both. Each seed guard checks `size === 0` so the hot-start path (same `bootstrapIfEmpty` runs again post-sync) doesn't double-seed when state already exists.

Barrel exports from `./src/index.ts`:

| Export                                                                                  | Purpose                                                                                   |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `WorkspaceDoc`, `WorkspaceDocOptions`, `workspaceDbName(id)`, `WorkspacePage`           | document composition                                                                      |
| `ValueSourceIndex`, `ConsumerAddress`, `PropertySourceDiagnostics`, `ComponentRegistry` | cross-page source ownership, runtime diagnostics, and component indexes                   |
| `Undo`, `AtomicError`, `atomicWithStackItemMeta(...)`, `atomicWithBinaryResources(...)` | labeled undo plus rollback-safe binary resource writes                                    |
| `Persistence`                                                                           | IndexedDB persistence                                                                     |
| `createLocalWorkspaceCatalog`, `WorkspaceCatalog`                                       | product workspace metadata and visits                                                     |
| `createWorkspaceFromNativeSnapshot`, `identityKeyedTokenSet`, `resourceShapeFromSet`    | native snapshot hydration and Token Set resource mapping                                  |
| `createToken`, `setPropertySource`, `propagateValueSources`, `propagateAllValueSources` | lazy first-Token creation, atomic Property-source apply/detach, and indexed re-evaluation |
| `inspectRawWorkspaceUpdateProtection`                                                   | checks raw updates before document persistence                                            |
| `inspectWorkspaceSnapshot`                                                              | checks a complete state before it becomes a stored document, without building it          |

`SceneGraph`, `TokenStore`, `transact`, `NodeLifecycleHooks`, and the subscription listener types come from `@repo/engine/scene` / `@repo/engine/tokens` directly: consumers import them from there, not from this barrel. The barrel currently also re-exports `SceneGraph` + `transact` + listener types for transitional compatibility; new code should import from engine.

## Document-wide value previews

`planValueSourcePreviews` evaluates indexed consumers using an explicit
canonical/owner token selection and the same Property-source/composite admission
and edit intents used for commits. It returns sparse page-addressed component
patches from call-local copy-on-write graphs, including occurrence mode context
and stable composite item identities. It creates no Yjs writes or Undo entries
and requires no active renderer. Product-owned geometry can enrich those patches
with its available metrics before publication; missing text metrics preserve the
previous box.

A Token colours many layers alike. Layers of equal `paintContent` (type,
components, paints and sources, each paint named by its position) that resolve
in the same Theme context get equal paints, so one of them is planned and the
others take its paints under their own item ids. A commit settles its bindings
the same way (`settleAlikePaints`), except for the stops of a gradient. An
instance, a range of a text, a composite Token and a binding that has a
diagnostic are always resolved for themselves.

## Settling bindings

Propagation (`propagateConsumerValueSources` and everything built on it: Token
and Theme changes, `settleComponentSourceScope`, `reconcileValueSources`)
re-evaluates bindings the document already carries, so it never refuses the
write that moved them. A carried binding whose layer no longer takes edits (an
override on a layer the new swap does not draw, or one a reset or removal left)
keeps its last value and gains a diagnostic; swapping back resolves it again.
Only a binding the same write DECLARED refuses it: `setPropertySource` called
directly, or the `declared` bindings of a `ValueSourceInvalidation` (the
bindings an `applyPatch` wrote). Every declared binding is planned before the
refusal is thrown, as one `DeclaredValueSourcesRejectedError` (an
`EditIntentRejectedError`) listing each refused address and its reason, so a
caller learns all of them from one attempt. A lock stops the user editing a layer, not a
declared value re-resolving: propagation plans with `reevaluation`, so a
locked bound layer follows its Tokens, Themes and source swaps.

After every undo and redo `refreshPropertySourceDiagnostics` brings diagnostics
up to date. It visits the bindings a scene change since the last check can reach
(`ValueSourceIndex.takeChangedScopes()`, followed through subtrees, component
sets and the instances that draw them) and those diagnosed then or since, so an
undo costs what it changed and not every binding in the file. A layer's own
`transform` does not count: resolution never reads it. Every binding is visited
once a Token changed (`TokenStore.getVersion()`), a page or a component set went,
or more changed than is worth following. Anything new that resolution reads must
be noted by one of the two.

A check (`checkPropertySources`) is as cheap as preparing the binding: one whose
layer the restored state no longer draws is diagnosed, a clean one stays clean,
and a diagnosed one is cleared only when the planner (with `reevaluation`, over
the target already resolved) would write nothing. One that would write is out of
date and is diagnosed `stale-value`, never with a cause the restored state no
longer has.

Which writes move a source is decided in one place,
`operations/values/componentSourceScope.ts` (`writesComponentSource`), from
the components before and after: a set's default variant, an instance's set or
variant, a slot's `mainComponent` property binding, an instanceSwap default, a
property value naming a component set, and instance overrides of those or of a
layer's Theme. Text and boolean property values or defaults, names and
variant axes settle nothing. Callers hand their writes over
(`settleComponentSourceWrites`, `componentSourceWritesOfPlans` for planned edit
intents) instead of deciding.

## Page previews

`WorkspaceCatalog.pagePreviews` holds one picture per page of a file (preset
`page-card-v1`, 720 × 450 JPEG, at most 1 MiB), next to the file's own preview.
Every catalog supports `PagePreviewReader` with `list(workspaceId)`, `readAsset`
and `subscribe` reporting the file whose records changed. The local adapter
also implements `PagePreviewWriter`. A record carries the
fingerprint it was rendered from and whether something was missing
(`incomplete`). `commit` replaces a page's record only while its stored
fingerprint still equals `expected` (`null` = none), so a late render never
overwrites a newer one; `retain(workspaceId, pageIds)` deletes the records and
pictures of every other page, and `remove(workspaceId, pageId)` those of one.

The local adapter keeps a file's records under one key,
`page-preview-index:<workspaceId>`, so listing is one read and a commit one
compare-and-swap, and each picture under
`page-preview-asset:<workspaceId>:<pageId>:<fingerprint>:<token>`. Each commit
uses a fresh token and deletes any replaced picture. `retain` deletes pictures
for pages outside its set. It invalidates through the catalog's
`previews` map under `page:<workspaceId>`, which catalog and file-preview
listeners ignore, since no listing changes with a page picture. The hosted
catalog only reads them, through `HostedPagePreviewRepository` over
`catalog.pagePreviews`: a response that is not a valid record list for the
requested file reads as none and an invalid asset as absent. The server
renders and commits the pictures. Its commit reaches clients as the workspace's
catalog `changed` event, which the host routes to `notify(workspaceId)`.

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
├── meta               Y.Map<string, unknown>   # workspaceId, workspaceName, createdAt, updatedAt, storeVersion, baseFontSize
├── pages              Y.Map<pageId, Y.Map>
│     └── <pageId>     Y.Map                   # sys:id, sys:name, sys:index, sys:version, nodes
│           └── nodes  Y.Map<nodeId, Y.Map>    # managed by engine's SceneGraph
├── tokenSets          Y.Map<tokenSetId, Y.Map> # Token Sets with nested `tokens`
├── themes             Y.Map<themeId, Y.Map>    # Token Themes with `tokenSetStatuses`
├── themeGroups        Y.Map<themeGroupId, Y.Map> # Token Theme Groups with `themeIds`
├── activeThemes       Y.Map<themeGroupId, themeId> # shared Token Theme context
├── tokenSetStatuses   Y.Map<tokenSetId, 'enabled' | 'reference-only' | 'disabled'>
├── programs           Y.Map<programId, Y.Map>  # program definitions (name, role, source, inputs, pass?, bleed?), `doc.programs`
└── comments           Y.Map<threadId, Y.Map>  # comment threads (CommentStore), outside history
```

This view's text-editing target is NOT in the Y.Doc. `doc.setLocalEditingNodeId(...)` inside `doc.atomic('Enter editing' / 'Exit editing', …)` records it as a local history effect (`Undo.recordLocalEffect`) on that action's undo entry, minting the entry when the action writes nothing else, so undo/redo restore it while the document stays untouched. Leaving a text that stays is `doc.leaveLocalEditing(nodeId)`, which ends the last step instead of adding one (see _Editing sessions_). Older documents may still carry a legacy `editingSessions` root; it stays in `KNOWN_ROOTS` (hydration and raw-update protection accept it) and is otherwise ignored.

Each page gets its own `SceneGraph` instance scoped to `page.nodes`. The Token store reads the five canonical top-level Y.Maps (`tokenSets` / `themes` / `themeGroups` / `activeThemes` / `tokenSetStatuses`). Older root names are unsupported schema, not compatibility aliases.

Node layout inside `yNodes.get(nodeId)` is documented in `@repo/engine/scene/keys.ts`: `sys:*` for identity + ordering, per-component prefixes (`transform:`, `appearance:`, `text:`, …) for scalars, bare keys (`fills`, `strokes`, `effects`, `points`, `path`, `bindings`, `themeOverrides`) for nested Y types.

A text node's body is a Y.Doc of its own, owned by the engine's `TextBodyStore` (one per workspace Y.Doc; `WorkspaceDoc` disposes it on destroy). The node map carries the body's update log under `text:body`, so persistence, sync, snapshots and page duplication carry bodies without anything here knowing about them; a legacy nested `text:doc` is read in place and converted on its first write. See the engine README, "Body documents".

## Writes

All mutations route through `transact(ydoc, origin, fn)` from `@repo/engine/scene`. Two
wrappers stamp the right origin:

- **`doc.atomic(label, fn)`**: user-visible action. `fn` can be sync or async (any number
  of `await`s inside). The method always returns `Promise<T>`. Every Y.Doc write inside
  becomes:
  - one entry on the undo stack, labeled
  - one outbound update bundle for collaboration peers: on Yjs the action
    holds the document (`outboundHeld` / `onOutboundRelease`) and the realtime
    client sends every local update written meanwhile, chunks across `await`s
    and the rollback compensation included, as one `Y.mergeUpdates` record on
    release (a lone update unchanged; split at 64 MiB, or the inline frame size
    without a staged transport). Local persistence still writes per transaction,
    and a hosted document's durable outbox keeps each update of a hold that
    outlives the task that wrote it until its merged record is durable, so a
    closed tab loses nothing. The hold ends with
    the action on every path (commit, rollback, a failed commit step).
  - one IndexedDB flush
  - one selection sidecar snapshot

  Reentrant: nested `atomic(...)` calls from within an outer atomic's `fn` are no-ops;
  writes flow into the outer atom under the outer's label. Top-level `atomic` calls
  serialize through a per-doc `ActionQueue` so concurrent callers (e.g. `Promise.all`)
  never overlap. `open()` and `commit()` both call `Undo.stopCapturing()` so an
  atomic's entry never coalesces with a sibling write that lands within history's
  500 ms capture window: necessary because the window merges same-window writes
  across origins (so e.g. a `ySyncPlugin` typing burst that fires right after
  `'Enter editing'` would otherwise be undone together with it). `doc.undo.undo` /
  `redo` run through the same queue, so Cmd+Z waits for an in-flight atomic.

  On error: history rolls the action back from its own recorded steps (see
  _Atomic rollback_ below), network buffers are dropped, and an `AtomicError` is
  thrown to the caller (with `rolledBack: true` signaling document state is restored).

```ts
// User-visible gesture: one labeled undo stack entry.
await doc.atomic('Move', () => {
  for (const id of selectedIds) {
    page.sceneGraph.updateComponent(id, 'transform', { x: newX, y: newY });
  }
});
```

- **`doc.ephemeralLive(fn)`**: drag-tick presence writes during a gesture. NOT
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

`undo/Undo.ts` is the document's undo surface: a stack cap (`UNDO_STACK_LIMIT = 100`),
the 500 ms coalescing window, `stopCapturing()`, labelled origins, atomic scopes,
local history effects, receipts and amendments. `peekUndoLabel()` / `peekRedoLabel()`
return the top entry's label for UI display; `on('stack-item-added' |
'stack-item-popped', cb)` lets sidecars stamp and read `meta` on entries (an entry's
`label` and labelled `origin` are mirrored into its `meta` before any subscriber runs).
A transaction is tracked when its origin, or its constructor, was registered with
`addTrackedOrigin` (the document itself, open atomic origins, the ProseMirror binding
key).

Undo, redo and rollback are performed by `history/HistoryManager.ts`; no
`Y.UndoManager` is constructed. Per-user state like selection and the editing caret is
NOT in the Y.Doc: the product's `useUndoSelectionSidecar` snapshots the selection into
`meta` on every add and restores it on every pop, and `yUndoBridge` stamps the
ProseMirror caret the same way.

Bootstrap writes (first-page seed) use a dedicated `{ kind: 'bootstrap' }` origin that is
never tracked, so the initial page can't be reverted by the user's first Cmd+Z.

### HistoryManager

It knows nothing about Yjs: an entry is `{ label, origin, meta, steps, effects }`, where
`steps` are the store's own record of what changed (`@repo/engine/history`: `property`
before/after, entity `lifecycle` incarnations, opaque per-body `text` changes) and
`effects` are local history effects and receipt amendments. Every transaction the
document classifies as history's (`Undo.classifyHistoryTransaction`: tracked, written
by history, or, while an atomic is open, another writer's) reaches it through
`attachYjsHistoryRecorder`.

Undo inverts an entry's steps newest first, each only while the store still holds what
that step left ("theirs wins"); an entry a write outside history (a peer, the agent) replaced
is consumed as its own step, changing nothing, rather than reaching past it;
any other entry that changes nothing is dropped and the next one undone, one of effects
only included once each effect answers that replaying it would change nothing. A deleted
entity comes back as the SAME incarnation (a Yjs redo of its original items today, a cleared tombstone in the compact store), so text edits recorded before the
delete still apply. The writes undo makes are recorded like any others and become the
redo entry.

`Undo.nextMove(action)` reads where the next undo or redo puts elements without writing,
when moving them is all that step does (null otherwise). It decides each value by the same
rule as the write, so an element a peer has moved since stays out of it.

An action that only tidies up after undone steps calls `doc.undo.keepRedo()` before it
writes, and redo keeps those steps (removing a text whose words were just undone). The next
redo takes the action back first, so one redo brings the words back in their text; undoing
the action leaves redo as it was. A later edit drops redo as ever and makes the action an
ordinary step.

**Retention.** Each tracked or history batch carries what the store kept alive for it
(removed content, deleted text). It follows the action (an undone entry hands it to its
redo counterpart) and is released (and the Yjs content collected) when the action leaves
history from the bottom: trimmed past 100 entries, or `clear()`. An entry discarded from
the top (redo invalidated, rolled back, found dead) hands its retention to the newest
remaining undo entry instead, since an older entry may still reach an incarnation
through it. The redo stack keeps 100 entries as well (a background landing keeps it, so
it can otherwise grow); entries trimmed from its far end release what they retain, which
only their own redo would bring back. Memory is therefore bounded by what the at most
100 + 100 entries retain, and so is what history keeps per property while an action is
open.

**Atomic rollback.** A failed atomic is rolled back by `HistoryManager.rollbackScope`
from the steps the action recorded (one compensation transaction, newest first, theirs
wins), then the action's entries are dropped (each emits `stack-item-popped`, with
`activeHistoryAction === 'rollback'`) and the detached redo branch is restored, unless
another tracked writer's entries (typing) remain from the action's time, which invalidate
it as a commit would. While an action is open, other writers' transactions (including a held
action's, below) are observed: a key a peer wrote during the action re-bases the action's step on the peer's value (rollback stops there, it never
writes past it), and an entity the action created is NOT removed while content a peer
wrote into it during the action survives (a remote node on a page the action added, text
typed into a body it created); the action's own writes inside still go. This replaces
the earlier `Y.UndoManager.deleteFilter` / remote-dependency / metadata-journal machinery.

**Held actions and nodes outside history.** `doc.holdAction(label)` writes one action
over time in the background (authored, outside the action queue) without touching
either stack; `commit()` lands everything it wrote as one labelled entry on top, as if
made at that moment (redo is dropped, as by any new action), and `discard()` leaves the
writes outside history. During a held action, manual edits remain independently
undoable. `doc.keepNodesOutOfHistory(ids)` (by node id, on any page)
drops the steps on those nodes, whoever writes them, so undo and redo can neither take
them back nor bring them back. Their appearing and disappearing never enters history;
their other changes do only when the same transaction changed other nodes, so that
action undoes whole (a wrap that took one in). A held action's own writes are never
dropped. `doc.writeOutsideHistory(fn)` writes as the user without an entry;
`doc.writeFollowingUp(fn)` completes an edit already made (content moved back
out of where it was put): its property changes join the newest entry that wrote
a value they replace, so undoing that edit undoes both, and anything no entry
wrote stays outside history.
`addNodesOutsideHistory` (operations) composes the two; its removal moves anything not
its own out first, keeping its place on the canvas.

**Other tracked writers during an action.** A long action (sliced Duplicate page,
imports, a sliced `applyPatch`) stays one entry holding only its own writes (its origin
and the document's). Another tracked writer, typing through the ProseMirror binding,
keeps entries of its own, coalescing only with its own writes in the 500 ms window. A
rollback takes only the action's entries: the typing entries stay.

**Write timelines.** While an atomic or held action is open, writes of several entries
to one property can interleave in an order their stack positions do not tell (an
action's entry can be older than typing it later wrote over). For every property a second
writer meets meanwhile, history keeps the order of the writes: each entry's latest
write, over a base no entry can take back. Undoing an entry removes only its writes,
and the property takes the newest remaining write (or the base); redo puts them back;
a rollback removes the action's writes for good. Writes outside history (a peer's, a
discarded held action's, an entry trimmed off the bottom) are permanent and win over
everything older, and a value the store holds that the timeline does not expect is
such a write. A timeline lives in memory only while the entries
that wrote it are in history, holds at most one write per entry, and one left with a
single entry's write is dropped when the last action settles (its step says the same).
Entity lifecycle and text-body steps keep plain stack order.

Intended differences from `Y.UndoManager` (pinned by `__tests__/history/history-semantics.test.ts`,
everything else by the differential property test in `__tests__/history/invariants/`,
which keeps a test-only `Y.UndoManager` oracle, `_yjsUndoOracle.ts`, injected through
`WorkspaceTesting.openFromUpdate`'s undo factory): the manager judges the store's state
where Yjs judges item history: a peer storing the value we wrote does not make our undo
dead; a peer value restored by our own undo is not overwritten by a deeper undo; a
re-created and undone id does not block restoring the original. It also avoids a Yjs
defect: undoing a delete after a peer wrote into the deleted node restores the node
without the keys the peer touched.

### `atomicWithStackItemMeta(doc, label, patchMeta, fn)`

Generic helper for "open a labelled atomic AND stamp custom meta onto the resulting stack item before the global sidecar runs". The default flow is the global subscriber (e.g. `useUndoSelectionSidecar` in apps/web) writing a POST-write snapshot on every `stack-item-added`. For atomics where the post-write state isn't what should be restored on undo (the wrapper / unwrap / delete-selection / create-via-tool family; anything that mutates `selectedIds` as part of the same action), this helper lets the caller stamp PRE-write meta + raise an opt-out flag the global subscriber respects.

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
- If the atomic body produces NO tracked Yjs writes, no stack item is created: `patchMeta` is never invoked. The internal one-shot listener self-unsubscribes; a `finally { off() }` safety belt cleans up regardless so stale listeners never stamp the NEXT atomic.
- Data-driven, not order-dependent. Whether the global subscriber's listener fires before or after this helper's, the final stack-item meta is consistent because callers stamp explicit opt-out flags (e.g. `SKIP_GLOBAL_SELECTION_KEY`) instead of racing to write the same key last.

Apps/web's `atomicWithPreSelectionSnapshot` is a thin specialization of this: bakes in the SKIP flag + selection-snapshot key so callers only pass the snapshot itself.

Change-source classification and geometry source recognition belong to the
owning `WorkspaceDoc`. It installs `classifyChangeSource` on every page graph,
so causal subscribers receive a `SceneChangeSource` (`local-authored`,
`local-undo`, `local-derived`, `remote`, `agent`, `bootstrap`) instead of a raw
origin, and `captureAuthoredGeometrySource(source)` accepts only a source this
Doc classified, re-checking its actual origin at capture: a local
transaction must carry that exact Doc, its history origin, `ySyncPluginKey`, or an
actually registered authored action/AtomicContext origin. Origin labels and
`kind`, `host` or `ownerId` shapes grant no authority. Atomic origins register
when opened and retire on close or rollback. Successful close prevents future
source capture while an already captured derived-source permit can survive
until Doc/authority revocation or completion of its output quantity. This does
not change intentional canonical authored save, `.crystal` or clipboard data.
A permit identifies an authored source, not every value obtained by resolving
an instance tree. Renderer instance-root allocation inputs remain unproved
across overrides, variants and source pages until their contributors have an
exact publication proof; effective geometry still resolves normally.

## Cross-page indexes

Kept in sync via per-page `NodeLifecycleHooks` (hook contract defined in `@repo/engine/scene`):

- **`ValueSourceIndex`**: `referenced source path → ConsumerAddress[]`, where each address preserves page, direct-node or instance-override ownership, and the exact binding target. A source is indexed under every referenced path, so `{a} * {b}` registers under both. Exact consumer keys back propagation, diagnostics, and rename-with-consumers; a bounded `page + owner node → Set<consumerKey>` reverse lookup keeps removal O(k) instead of scanning all paths.
- **`ComponentRegistry`**: `pageId → Set<componentSetId>`. Used by renderer
  scene-geometry projection and component operations.

Both are wired in `WorkspaceDoc.bootstrapPage`: each page gets merged hooks from both indexes, attached via `SceneGraph.setHooks`. On page removal, both indexes drop the page's entries.

## Persistence

`Persistence` wraps `y-indexeddb` with two pieces of glue:

- **StrictMode safety**: `destroy()` awaits the provider's in-flight `whenSynced` before tearing down so React 19's double-mount-then-unmount (yjs/y-indexeddb#20) doesn't truncate the IDB write.
- **Canonical DB name**: `workspaceDbName(id)` derives the IndexedDB database name from the workspace id, so distinct workspaces get isolated stores.

The `WorkspaceDoc.open()` factory constructs `Persistence` and awaits `whenSynced()` before handing the doc out: hooks and seeding run on a hydrated document, never a half-loaded one.

## Imports that hold their place

`beginPlaceholderImport` (`@repo/workspace/operations`) adds an empty frame where the
content will land, outside undo history, so undo while the import loads works on the
user's own actions and never takes the frame away or brings one back (deleting it
cancels the import). While it loads, a frame holds nobody else's content (whatever is
put in it moves out at once, in place, as part of the edit that put it there) and the content stays out of the user's history.
The content is a held action written hidden in slices (or visible
while a canvas keeps it off screen; `hide` hides it from then on); `reveal`
puts each root in its frame's place as that action's one undo entry, and removes the
frames outside history. From the first content write to the reveal or cancel the
document's outbound updates are held (this device's other edits too), so peers never
see the content, hidden or staged, before it shows. One undo then takes the page back, one redo restores it, and
neither ever shows a frame again. A reveal that cannot show the content takes
it back as a cancel does, so hidden content never lands in history.

An import brings its shader definitions and tokens (`ir.programs`, `ir.tokens`) with its
content: the same undo step, taken back with it when the import is given up. Tokens go in
the set named after their source (`writeSourceTokens`). One the document already has with
the same value is used as it is; one whose name stands for another value there comes in
beside it (`ink-2`), and nothing the document holds is overwritten. A set the import adds
is turned on in every Token Theme, since a theme turns off what it does not list. Two
imports under way that share a definition land one after the other, so each is taken back
with what it brought.

## Captured web pages

Captured layout is verified against native geometry before being applied.
`capturedVerticalFlow` represents unequal block/column margins and per-child
centering with transparent Fill/Hug frames, so wrapping text moves following
siblings. Container bounds are available during bottom-up verification; bounded
intrinsic content columns shrink to available width. Center/end main-axis
alignment retains its native policy instead of becoming permanent padding.
Corresponding component frames are normalized together with the same wrapper
paths, or retain their existing fallback together. This preserves selection and
override addressing across imported scroll variants. These are native reflow
rules; a single capture does not recover CSS expressions or media breakpoints.

Painted image elements use one styled frame owner with a clean image/vector
subtree, preserving the background beneath transparent pixels without applying
opacity or effects twice. Generated pixel viewports stretch with their owner;
decoded SVG descendants scale within that viewport. Source clipping is retained.
The captured SVG view is preserved; responsive aspect-fit coupling after a change
of aspect ratio remains a diagnosed native constraint limitation.

`web-import/convertWebLayers.ts` converts captured layers to `SourceImportIR`
for both dashboard and Insert imports. An import creates no behavior entries:
links, hover states, sticky headers, local scroll areas and their controls
arrive as plain layers, and the HTML preview shows the page as captured.

A scroll-pinned story lowers to one placed instance showing its first screen,
with every screen it had as an editable variant in a component set beside the
website (only the website is a placement root). Its screens stand level with
the story; sets of stories close together stack without overlapping. A set is
written as its auto-fit leaves it (`autoFitInset` around its variants, sizes in
whole pixels), after the variants' layout is inferred, so the first geometry
pass after the import finds nothing to refit. A capture takes
the scroll distance out at the source (see `@repo/web-capture`) and reports
none left; for what a capture still reports (an older capture, a track the
browser could not shorten) the distance is taken out of the page before auto
layout is inferred: at every level from the story up to the page, what starts
below that band moves up, and the parent and plain frames spanning the band get
shorter, the same rule applied to what each of those frames holds (a
`min-height` that held the band open is lowered with them). It is
all or nothing: content inside the band, a box that cannot be shortened (an
image, an instance) or a turned level keeps the page as captured, with an
`Interaction` warning.

## Comments

`doc.comments` is a `CommentStore` over the `comments` root: threads pinned to a
page, each anchored to a node (`{ kind: 'node', pageId, nodeId, offsetX, offsetY,
fallbackX, fallbackY }`, following the node; the fallback is where the pin was
placed, used once the node is gone) or to a point of the page. A thread's
messages are a keyed map ordered by `createdAt`, so concurrent replies merge. A
body is trimmed and 1–4000 characters; only its author edits or deletes a
message; deleting the first message deletes the thread, deleting a reply
empties it. A message may record an agent hand-off
(`{ sessionId, turnId, status }`).

Comments are document content (they sync, persist and move the revision) but
are never undone: writes use the untracked `COMMENTS_ORIGIN` and the root is not
one of history's roots. They go through the document's write guard, so only
someone who can edit the document can comment. Reads are snapshots, rebuilt
once per change; a value a peer wrote in another shape is left out rather than
thrown on. Older clients reject a document carrying this root
(`WorkspaceSchemaVersionError`), so the server and clients must ship it together.

## Ephemeral documents and resource registries

`WorkspaceDoc.createEphemeral(opts)` creates an isolated document with no persistence and no pool membership. Calls using the same `workspaceId` still produce independent instances, and `destroy()` tears each one down immediately. Native-snapshot hydration uses this path so they never contend with the user's persisted document or attach IndexedDB.

`doc.addImage(hash, bytes)` / `getImage(hash)` and `doc.addFont({ id, family, weight, italic, bytes })` / `getFont(id)` / `getFonts()` are document resource registries. Font resources retain their exact text tuple, letting isolated renderers match cloned document bytes to serialized text runs without guessing from an opaque resource id. Both registries copy on write and read so callers cannot mutate CRDT-owned byte arrays through shared references. The registries stay outside history: immutable, content-addressed resources may outlive the node that currently references them.

**Which stored face draws a weight.** `@repo/workspace/resources` owns it
(`selectDocumentFonts`, and `findDocumentFonts` over faces with bytes), for
every path that draws from stored faces: the native resource owner, hosted
bootstrap and previews. A face draws the weight it is stored at; only a
variable face (an `fvar` `wght` axis in its bytes, never its `axes` record,
which earlier builds stamped on static faces too) is reused at another weight
its axis covers; otherwise nothing is returned and the caller fetches the right
face. A static face whose OS/2 weight class differs from its stored weight by a
CSS weight step or more (static Bold earlier builds stored as "Inter 300") is
skipped, left in place, and never stored again under that weight.

Every reader draws ONE face per Unicode subset, the same on every replica and
whatever the stored order. When a document holds two binaries for one subset
(earlier native builds stored a static face under every weight its text used;
two devices can store two releases of a family), the face whose bytes are
closest to the weight wins (a variable face covering it, else the nearest OS/2
weight class, unreadable bytes last), then the smallest resource id. Of two
variable faces stored equally far from a weight, the lighter one is reused.
Saved fallback faces are chosen per tuple by the same rule
(`selectDocumentFallbackFonts` / `findDocumentFallbackFonts`).

**Images outside the document.** An image key is its bytes' SHA-256 (`computeImageHash`, 64 hex). When the host installs a store with `installWorkspaceImageStoreProvider(provider)`, `addImage` hands bytes under such a key to that document's `WorkspaceImageStore` instead of the `images` map, so they are never part of a snapshot, a bootstrap or the document's IndexedDB copy; images staged by an atomic action go the same way and need no rollback, an orphan under its own digest being harmless. A store may bound the bytes it has not written yet: `addImage` then refuses an image past the bound, and `addImageWhenRoom` waits for room, so whoever adds images a person picked, dropped or generated uses that one. `getImage` answers from the map, then from the store's memory; `loadImage(key)` also lets the store fetch. Keys minted before SHA-256 (40-hex FNV) stay in the map and are read from there. An entry of the map may instead hold a marker (`encodeStoredImageRef`) naming the SHA-256 its bytes moved to; `getImage` / `loadImage` resolve it through the store, so references to the old key keep working without rewriting any node. `hasImage` answers whether a key is referenced at all, held or moved, and is what producers dedup on. `loadWorkspaceImage(workspaceId, key)` reads a store without an open document. Without a provider every image stays in the document, as before.

## Page roles and the library page

A page may carry a `role` (`PageRole`, page key `role`); absent, or any value but
`library`, is an ordinary page. A **library page** holds component definitions
the document uses but nobody works on: the copies a `.fig` file keeps on its
internal canvas, and later the copies of components used from a library. A
document has at most one: `ensureLibraryPage()` answers it, adding it as
`Library components` (after every page, in no group) when there is none, and
every writer adds to it; `getLibraryPage()` is the first in page order if a merge
ever left two. `addPage(name, { id, role })` writes the role with the page, and
duplicating a page copies it.

`getPages()` stays every page: indexes, export, persistence and the format read
it. `getUserPages()` is the pages a user works on, without the internal ones
(`isInternalPage`: a library page, or the legacy `__samples__` page a removed
feature kept hidden by name). `finalizeSourceImport` writes an IR page whose
`meta.role` is `library` to the library page (created outside history, so undoing
the import is one step and leaves only the empty hidden page), never renamed, and
maps the other
IR pages onto user pages only. The role is an open page property: no schema
change, and a client older than it shows the page as an ordinary one.

## Page canvas background

`WorkspacePage.canvasBackground` stores the light colour and the pattern shared by both themes, or `null`. `WorkspacePage.darkCanvasColor` reads a separate optional page property and returns `null` when unset. Each colour syncs and can be undone independently. Pages saved by older clients keep their colour in the light theme, and editing that colour leaves the dark choice intact.

The editor defaults to `#f8f8f8` in light mode and `#242424` in dark mode. `pagePreviewBackground(page)` uses the stored light colour or `DEFAULT_PAGE_CANVAS_COLOR` (`#fafafa`) so every reader sees the same preview regardless of theme or preferences.

## Revisions and snapshots

Two APIs answer two different questions, and mixing them up is expensive.

| API                     | Cost                               | Use it for                                                                      |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| `doc.getRevision()`     | flat in document size (~0.1–0.5ms) | "has the document moved, and is it the state a stored artifact was built from?" |
| `doc.captureSnapshot()` | O(document size)                   | "give me bytes I can rebuild this document from"                                |

`getRevision()` hashes an encoded Yjs snapshot: the state vector **plus** the delete set. That pair is a complete identity of document state (every item any client created, and which of them are deleted), it is stable across processes and tabs, and its encoding stays small no matter how much content the document holds. A plain state vector is not enough: a deletion would not move it.

It deliberately does not reuse `computeImageHash` from `@repo/shared`. That digest answers "are these the same bytes", which is a different question with a different migration cost; a document identity must not be pinned to the image registry's key format.

`captureSnapshot()` returns `{ workspaceId, update, revision }`: a full, self-contained serialization, so it belongs on deliberate capture paths (rendering a preview, handing a document to an isolated worker) and nowhere near a per-edit path. `WorkspaceDoc.createEphemeralFromSnapshot(snapshot)` rebuilds an unpersisted, fully initialized document from one.

```ts
// Cheap: fires once per committed Yjs transaction (every keystroke,
// every layout frame, undo/redo, and applied remote updates).
const stop = doc.subscribeRevision((revision) =>
  scheduler.documentChanged(revision),
);

// Expensive: only when something actually needs the bytes.
const snapshot = doc.captureSnapshot();
```

`subscribeRevision` hands the listener a revision, never a snapshot: a subscription that materialized the document would make every keystroke cost the whole document. Yjs flattens nested transactions before emitting `afterTransaction`, so one outer transaction yields exactly one notification.

## Compact conversion

`compactFromWorkspaceDoc(workspace, seq)` is the protocol migration step of
stage S4: the workspace's pages, page groups, nodes (parents first, from each
page graph's projected forest), text bodies, Token Sets, tokens (legacy nested
ones flattened), themes, theme groups and meta (with the active-theme and
Set-status maps as `meta` entries) as a `CompactDocumentState` settled at `seq`.
Node properties come from the engine's node codec (`@repo/engine/compact`
`compactPropsOfYNode`), so a body carrier becomes the node's `text` updates byte
for byte. Every entity passes `applyOps`, so the result obeys the same rules as
any later batch; `diagnostics` name projected roots, missing indices and token id
conflicts. Images, fonts, font bodies, plugin data and the server ledgers are
not carried (resource stores).

`__tests__/compact/invariants/` holds the compact client core's differential
suites: `CompactSceneGraph` against `SceneGraph` (reads, facts, journals,
subscriptions, hooks, undo / redo through `HistoryManager`, remote peers through
an in-memory server) and conversion (direct and through a lazily opened CDS2
snapshot) against the Yjs page graphs.

## Compact store backend (behind a flag)

A `WorkspaceDoc` can run on the compact, server-ordered property store
(`@repo/engine/compact`, plan stage S4) instead of one Y.Doc. The backend is
chosen when a document opens: `WorkspaceDocOptions.backend`, else the process
default `configureWorkspaceBackend('yjs' | 'compact')` (default `'yjs'`; the
product sets it from `VITE_DOCUMENT_STORE`). The public surface is unchanged;
`doc.backend` says which store is in use and `doc.compactDocument` exposes the
`CompactDocument` (the transport seam).

What lives where:

- **Compact entities**: `meta` (workspace meta + active themes / set
  statuses), `page` / `pageGroup` (strip position and group are the
  placement), nodes (one `CompactSceneGraph` per page, handed out as the page's
  `sceneGraph`), tokens (the unchanged `TokenStore` over `CompactTokenMirror`).
  Text bodies are per-node Y.Docs whose updates are `text` ops.
- **Resource Y.Doc** (`doc.ydoc` on this backend): images, fonts, font
  bodies, plugin data and the server ledgers, unchanged. Plugin data stays
  undoable: ONE history spans both stores through `RoutedHistoryTarget`
  (`['pluginData', …]` paths to the Y.Doc, everything else to the compact
  target), fed by both recorders. A resource write nested in a compact
  transaction takes that transaction's origin, as Yjs flattening did.

Pages and groups (`compact/CompactWorkspacePages.ts`) reuse the strip
arithmetic of `WorkspacePageGroups` through its `PageGroupStorage` port.
Removing a page or group is a tombstone (undo brings its nodes back
untouched); `duplicatePage` copies every live node's properties and body
updates with remapped ids, placements and in-page references; a cross-page
move is one placement write. With `compact.eagerPages: false` only the first
page's graph is built while opening and the rest on first access or through
`doc.loadRemainingPages()`; indexes bind as each graph is built.

Writes and history:

- `doc.atomic` holds the document's outbound batches for the action
  (`holdOutboundForAtomic`) and releases them coalesced: one user action, one
  batch. Rollback COMPENSATES through history (as on Yjs); the compensation
  joins the held batches, so the server only ever sees the net effect.
- `ephemeralLive` (gesture previews, derived geometry publication) is one
  untracked compact transaction under the `drag` origin: never in history,
  still sent, because every peer must converge on it.
- Edit authority: `installLocalMutationGuard` installs on the resource Y.Doc
  (whose guard every compact local transaction consults, with the atomic
  rollback exemption) and on the token mirror. Server answers are never
  guarded. Change sources and geometry authority are classified from the
  compact change's provenance exactly as from a Yjs transaction.
- `getRevision()` folds the committed batch chain, the pending op ids and the
  resource Y.Doc's identity; an acknowledgement without an interleaving
  remote batch does not move it. `captureSnapshot()` is a `CWS1` capture
  (the effective state as one settled CDS2 snapshot (the same state gives
  the same bytes whether or not the server answered) plus the resource
  update);
  `createEphemeralFromSnapshot` recognises it.

Transport. A compact document connects to a `CompactTransport`
(`compact.transport`): a link that is the document's `CompactOutbox` and
answers through `acknowledge` / `reject` / `applyRemote` / `resendPending`,
the seam the v4 realtime client implements. Without one it talks to a
`CompactLoopbackServer`: a private TRUSTING one by default (sequences every
batch locally, holds no state), or a shared VALIDATING one (runs `applyOps`
like the server) so tests can put several documents on one document.
`compact.snapshot` + `compact.resources` open a CDS2 snapshot and its
resource update, the shape the server hands out. With persistence they are used
when the durable copy is empty or `compact.replaceStored` requests a replacement.
The source is validated before the snapshot, pending batches and recovery copy
are published atomically; failure retains the previous durable copy;
`compact.pending` holds batches over it (unanswered edits carried across a
snapshot reload of the same generation). The Yjs realtime client refuses compact
state; hosted compact sessions use the separate v4 batch realtime client.

Persistence (`persistence/CompactPersistence.ts`, `WorkspaceDoc.open` on this
backend): a write-ahead log in `<db>:compact` (the CDS2 committed snapshot,
the batches sequenced since, and the unanswered pending batches) written one
small IndexedDB transaction per ledger event, compacted after 500 log entries
or 5 s of quiet. Reopening replays the log and restores and re-sends the
pending batches, so a reload keeps local edits. Beside them it keeps the
transport's resume cursor (`persistCompactCursor`, read back as
`compactStoredCursorAtOpen`, or without opening through
`WorkspaceDoc.readStoredCompactCursor`), written after the batches it covers.
The resource Y.Doc persists through y-indexeddb in `<db>:compact-resources`.

Not supported on this backend (yet): node ids repeated on two pages (one node
id space per document), applying raw Yjs updates to the document, and the
Yjs realtime / document-sync protocol. Tests can run a whole process on the
compact store with `CRYSTAL_WORKSPACE_BACKEND=compact` (read by
`@repo/workspace/testing`).

## Editing sessions

`doc.setLocalEditingNodeId(nodeId | null)` sets this view's editing target with history (see above); `doc.setLocalEditingNodeIdSilently(nodeId | null)` sets it without any history entry, used by system-driven exits: page switch, selection pruning on external node removal. `doc.leaveLocalEditing(nodeId)` is the user leaving a text without changing anything else: it is no undo step, it becomes the end of the newest step if that was made in the text (undoing that step opens the text again, redoing it closes it), it keeps the redo branch, and a text entered and left unchanged leaves nothing to undo. Its second argument is asked in turn, after the actions queued before it, whether leaving is all there is to do: an undo still waiting may empty the text, and the product then removes it in an action that keeps redo. History replay applies only while the target is still the value the entry set, so a later change wins. `doc.getLocalEditingNodeId()` reads it; `doc.subscribeEditingSessions(cb)` notifies on every change, including undo/redo (the product editing-store bridge).

## House rules

- **Every mutation goes through `transact(...)`** (or `await doc.atomic(...)` / `doc.ephemeralLive`). Use `doc.atomic` for user-visible actions so the undo label is set.
- **Never attach `observeDeep` on an ancestor of `yNodes`**: use shallow `observe` + per-entity observers. (See the engine README's observer pipeline notes for why.)
- **Hooks must not mutate synchronously**. Defer with `queueMicrotask()` if you must.
- **Respect the constructor's privacy**: go through `WorkspaceDoc.open()` (production) or `WorkspaceTesting.open()` (tests).
- **Shadow cache is reference-stable across unchanged slots** (managed by engine). When writing consumers, lean on `Object.is` comparisons.
- **`Y.Array` entries inside fills/strokes/effects carry `sys:index`**. Use `sortedArrayEntriesBySysIndex` from `@repo/engine/scene` to read them in order.

## Testing

```bash
pnpm workspace:test
pnpm --filter @repo/workspace test:watch
pnpm workspace:check-types
```

Tests use `WorkspaceTesting.open(...)` for ephemeral in-memory docs; the one persistence-regression test uses a UUID-prefixed `workspaceId` to isolate its IDB scope.

## Native local durability

Native libraries declare the Yjs journal format explicitly. An injected Yjs
storage binding selects that backend independently of the hosted application's
default; an explicit compact backend with a Yjs binding is rejected before IO.
Hosted format negotiation, compact sessions, per-node text documents and the
current HistoryManager retain their existing owners.

A `WorkspaceRef` carries the document id and an explicit `local` or `hosted` origin. A local origin includes its account and library ids; they are part of every pool, navigation and cache key. Native callers inject a `WorkspaceStorageNamespace` and keyed values. Browser IndexedDB remains available for legacy and hosted caches, and is never selected implicitly for a native local file.

`JournalPersistence` captures incremental Yjs updates, including inverse clocks, and serializes exact operation ids through `WorkspaceWriteQueue`. Acknowledgement requires the native writer receipt. Native storage uses SQLite WAL with full synchronization, checksummed ordered entries, verified checkpoints, and independently verified recovery copies. Pending input is bounded. An actual storage failure retains the pending owner, pauses further authored input, and retries that exact operation; normal saving has no button or status announcement.

A caller of `forDocument` may ask to keep the records a document was opened from, up to a size it names. They are kept when the native reader verified the whole journal and the records, or the checkpoint made of them, are exactly the document's state. Every update the document emits afterwards, a deletion too, joins them, so together they stay the document as it is now. `WorkspaceDoc.takeOpeningRecords` hands them over once, so that the agent's copy starts from them instead of a new encoding of the whole document on the editor's thread. Updates past the size, a missing dependency, or closing the document drop them.

Native imports reserve a private stream, populate and flush it, publish catalog metadata, then mark the stream published. Reserved streams cannot be opened by editor URLs. A catalog's shared resource owns both its persistence provider and its keyed-value storage lease until the final facade retires. Required font subsets and image bytes are prepared before a document operation acknowledges. Closing or changing account drains imports, documents and catalog writers before retiring their native handles.

`captureSnapshot()` retains external image references. Deliberate portable
exports use `captureEmbeddedSnapshot()` to resolve the captured immutable image
keys into a detached snapshot without changing the live document. Missing
resources reject the export. Neither operation runs on the per-edit path.

## Document migrations

Before adding a step or changing the persisted schema, read
[`src/migrations/README.md`](src/migrations/README.md) for the local recipe,
worked example, registration points and required owner-level tests.

`design-document/` owns one open design document: its pages, shape graphs, Token
stores, resources, history, hydration and teardown. It is executable product code.

`@repo/workspace/migrations` owns format-specific registries and isolated
transformations. `planMigration` validates the complete chain before any step;
`migrateDocument` runs every required step in order and verifies each output
version. Direct upgrades across skipped releases use exactly the same chain.
The shipped baseline is schema 5; the current schema is 6, reached by
`yjs-006-programs` / `compact-006-programs` (document programs: only the
version moves, so a released 1.0.0 client refuses schema 6 instead of
dropping data it cannot read).

Opening stored data upgrades the complete source before admitting the runtime:

- **Yjs/native:** `JournalPersistence` replays checkpoint plus trailing updates,
  prepares a causal delta, then publishes through the library's stream-head CAS.
  A lost reply is resolved by the exact operation receipt before admission.
- **Yjs/browser:** `Persistence` quarantines its read provider and takes the
  existing exclusive browser migration lock. Its storage adapter re-reads the
  complete source and atomically stores the delta plus a recovery log, comparing
  original keys and bytes. Unsupported browsers refuse upgrades safely; ordinary
  current/fresh opens do not require that migration-only lock or extra encoding.
- **Compact/browser:** the model replays committed rows and restores pending work
  before isolated preparation. `CompactPersistence.publishUpgrade` compares all
  original stored records and atomically publishes the new snapshot plus recovery
  data under exclusive browser ownership, before transport or pending sends.
  Incoming snapshot replacements use the same nondestructive admission boundary.
  Current opens reuse
  the same model without a second snapshot decode/replay.
- **Authoritative server state (Yjs):** a document awaiting authority runs the
  same chain on the server's head in `completeFreshHydration('authoritative')`,
  before today's schema checks, under `WORKSPACE_SCHEMA_UPGRADE_ORIGIN`
  (`/migrations`): untracked by history and skipped by the realtime outbox, so a
  view-only client never publishes it. The server copy keeps its schema until
  the server migrates it.
- **Isolated snapshots:** the same transformations run in memory before today's
  root/schema validators. Server loaders supply all raw trailing rows before this
  admission. A writable server load durably checkpoints schema changes under the
  document generation/head fence before admitting commands. Isolated server
  readers without that publisher refuse writes against an unpersisted conversion.

Yjs steps consume/return complete Yjs updates and retain causal history. Compact
steps consume/return CWS1 captures (committed state, pending batches, resources);
its capture codecs are exported from `/migrations`. The current compact publisher
requires unchanged workspace identity, head sequence, pending operation semantics
and resource bytes. A change spanning the separate resource database or changing
queued operations needs an explicit compatible transition; do not bypass guards.

Future persistent representation changes append immutable real steps and register
all affected formats, then test the actual open/publication path with historical
bytes, skipped releases, failures and reopen. Do not rebuild an ad hoc runner in
UI code. Schema-specific old-reader/old-writer semantics remain part of that
change: automatic local conversion does not make mixed-version CRDT writes safe.
Native SQLite history is separately owned by `local_library/schema_migrations/`
and uses `rusqlite_migration` inside the existing backup/writer transaction owner.
Released synthetic fixtures live in `testing/compatibility/releases/` and must
not be regenerated from today's model when it changes.
