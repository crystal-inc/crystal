# F0 P4a Placement Foundation Design

**Date:** 2026-08-04

**Status:** approved

**Parent architecture:**
`docs/superpowers/specs/2026-07-25-frontier-design-generation-architecture-design.md`

## 1. Scope

P4 is split into three independently reviewed slices:

1. **P4a — placement foundation:** strict placement contracts, host-authored
   authorization, deterministic root binding, the `candidate-place` authority
   mode, an append-only placement operation suffix, and exact cumulative replay.
2. **P4b — workspace commit CAS:** target/dependency/placement compare-and-swap,
   atomic nonce consumption, idempotent receipt persistence, one labelled commit,
   and one undo step.
3. **P4c — server orchestration:** complete artifact-graph validation, attended
   acceptance, single-use capability issuance, commit orchestration, and durable
   run causality.

This document specifies only P4a. P4b consumes its immutable authorization,
binding, cumulative operation, and hash contracts. P4c consumes P4a and P4b and
binds them to the durable frontier-run aggregate. Qualification and copy-risk
decisions remain injected dependencies until P5 and P6 land.

P4a does not add a second mutation interpreter, commit live user data, issue a
commit capability, or implement acceptance UI.

## 2. Resolved architecture gap

The parent architecture requires the deterministic binder to append a placement
slice using `CandidateOperation`, but the current closed union has no operation
that can reparent a detached root. Rewriting an earlier `insertNode` would not be
an append-only placement slice. Updating the existing parent's children would
mutate protected project state. Calling `SceneGraph.moveNode` outside the shared
executor would create a second interpreter.

P4a therefore adds one narrow member to the closed vocabulary:

```ts
interface PlaceCandidateRootOperation {
  readonly kind: 'placeCandidateRoot';
  readonly nodeId: string;
  readonly parentId: string | null;
  readonly index: number;
  readonly position: {
    readonly x: number;
    readonly y: number;
  } | null;
}
```

The operation is invalid under `candidate-create` and `candidate-patch`. It is
valid only under `candidate-place`, only in a contiguous terminal suffix, and
only for a root declared by the cumulative batch and named by the exact binding.
It may change that root's parent, sibling index, and—when `position` is non-null—
its own transform position. It cannot mutate a parent, an existing sibling, or
any other node.

## 3. Ownership and components

All reusable placement primitives live in `@repo/workspace`, next to the only
candidate executor.

### 3.1 Placement contracts

The workspace package owns strict parsers and immutable types for:

- `GenerationScope`;
- `CandidatePlacementAuthorizationV1`;
- `CandidatePlacementBindingV1`;
- `CandidateOperationsArtifactV1`;
- the placement-relevant `DesignProgramSourceMapV1` shape;
- `CandidatePlacementGuardV1`;
- `CandidatePlaceAuthorityV1`;
- `PlaceCandidateRootOperation`.

Parsers require exact keys, finite bounded numbers, non-empty safe IDs, unique
entries, lowercase `sha256:` digests, and plain JSON data. Parsed values are
deep-frozen. Unknown fields and future schema versions fail closed.

### 3.2 Host authorizer

The host authorizer is the only constructor for
`CandidatePlacementAuthorizationV1`. It reads the frozen target page and the
recognized scope and emits authorization before paid realization. The model,
planner, candidate source, compiler, repair, and binder receive authorization as
immutable input and cannot choose or rewrite the target.

The host authorizer enforces:

- `extend-section` uses `child-slot`;
- `extend-screen`, `greenfield-screen`, and `greenfield-flow` use
  `top-level-canvas`;
- `right-of` and `below` name an existing top-level anchor;
- `at-host-origin` has no anchor;
- `before` and `after` name an existing direct child;
- `append` has no anchor;
- `maxCreatedRoots` is positive and bounded;
- the expected page-root, parent, sibling-order, and layout-kind fingerprints
  come from one frozen read.

### 3.3 Deterministic binder

The binder takes the frozen snapshot/resource bundle, the original creation
artifact, the full source map, the candidate ID, and host authorization. It uses
the shared executor and ephemeral workspace hydration; it does not mutate a live
workspace.

The binder:

1. replays only the creation operations under `candidate-create`;
2. derives created roots from the executor result rather than caller-supplied
   IDs;
3. verifies every root against a source-map entry whose origin is `generated`;
4. rejects roots mapped only from authorized components/fragments;
5. checks uniqueness, ordinal order, root count, subtree hashes, and whether an
   authorized child-slot parent accepts each realized root kind;
6. derives the exact placement suffix from authorization;
7. hashes that suffix and appends it to the creation operations;
8. replays the cumulative artifact under `candidate-place` with the placement
   guard in a fresh isolated workspace and derives the post-placement hash;
9. closes the full binding with that post-placement hash;
10. independently replays the frozen cumulative artifact in a second fresh
    workspace and proves it reaches the exact bound post-placement hash;
11. returns the cumulative operations artifact and immutable placement binding.

The full source map remains the durable proof. The existing patch-only source-map
projection is not widened or reinterpreted.

### 3.4 Shared executor

`applyCandidateOperations` remains the only interpreter. `candidate-place` is a
third data-driven authority mode, not a new execution path. Validation, isolated
dry run, second validation inside `WorkspaceActionRunner`, rollback behavior,
and operation diagnostics remain shared with create and patch.

The placement implementation delegates hierarchy writes to the existing
`SceneGraph.moveNode` primitive and writes a bound root transform only when the
operation carries a position. No placement code directly edits CRDT keys or a
parent's children. When a root already occupies its exact authorized parent and
index—as top-level roots normally do after cumulative creation—the executor
does not rewrite its hierarchy metadata and only applies the authorized
position.

## 4. Canonical identities

All JSON identities use `hashCanonicalJsonValue`. Snapshot identities use
`hashNativeSceneSnapshot`; lossless snapshot bytes are never mistaken for the
semantic snapshot hash.

### 4.1 Authorization hash

`authorizationHash` is the canonical hash of:

```ts
{
  schemaVersion,
  authorizationId,
  sourceSnapshotHash,
  scope,
  maxCreatedRoots,
  target,
}
```

The field does not hash itself. Parsing recomputes and compares it.

### 4.2 Target fingerprints

- `expectedPageRootsHash` hashes `{ pageId, rootIds }`, where `rootIds` is the
  exact ordered pre-candidate root list.
- `expectedParentHash` hashes the canonical serialized parent node record. It
  covers the parent's identity, type, name, parent, and components but not the
  descendant array.
- `expectedSiblingOrderHash` hashes `{ parentId, childIds }`, where `childIds`
  is the exact ordered direct-child list.
- `expectedRootHash` is `hashNativeSceneSnapshot` of the complete detached root
  subtree encoded as a one-root snapshot.

Separating the parent record and sibling order makes parent-property drift and
order drift independently diagnosable. P4b composes these values into its exact
placement-state and relevant-target CAS hashes.

### 4.3 Operation and binding hashes

- `placementOperationHash` hashes the parsed, deep-frozen terminal
  `placeCandidateRoot[]` suffix.
- the cumulative operation hash hashes the complete parsed operations array,
  including accepted refinements before the terminal placement suffix;
- `placementBindingHash` hashes the complete parsed
  `CandidatePlacementBindingV1` value.

## 5. Deterministic placement rules

### 5.1 Common rules

Root bindings are ordered by contiguous ordinals `0..n-1`. One placement
operation exists for each binding in the same order. The set of bound root IDs,
the set of placed root IDs, and the executor's created-root set are exactly equal.

Placement operations form one non-empty terminal suffix. No creation, patch,
variable, text, or component operation may follow the first placement operation.
No root may be placed twice.

### 5.2 Top-level canvas

The parent is always `null`. Candidate roots are inserted after all existing
page roots, preserving the relative order of every existing root and the binding
ordinal of every candidate root.

The first root origin is:

- `right-of`: `{ x: anchor.x + anchor.width + gap, y: anchor.y }`;
- `below`: `{ x: anchor.x, y: anchor.y + anchor.height + gap }`;
- `at-host-origin`: the exact authorized `hostOrigin`.

Additional roots continue along the chosen axis without overlap:

- `right-of` and `at-host-origin` advance by the previous root width plus gap;
- `below` advances by the previous root height plus gap.

Every top-level placement carries the resulting finite `{x, y}` position. The
binder reads dimensions from the detached bound roots; it does not infer size or
spacing from a model response.

### 5.3 Child slot

The parent is the exact authorized `parentId`. `before` inserts at the anchor's
current index; `after` inserts immediately after it; `append` inserts after the
last existing child. Multiple candidate roots occupy consecutive indices in
binding order. Insertion may shift numeric positions but must preserve the
relative order of every pair of pre-existing siblings.

`expectedLayoutKind` is derived as:

- parent `children.layout.mode === 'horizontal'` → `horizontal-auto`;
- parent `children.layout.mode === 'vertical'` → `vertical-auto`;
- no active auto-layout → `overlay`.

Child placement carries `position: null`. The candidate root retains its
detached local transform. Auto-layout derives its rendered position from parent
layout; overlay treats the retained transform as the authored parent-local
position. Placement never edits the parent layout or candidate descendants.

## 6. `candidate-place` authority

The full binding contains `postPlacementSnapshotHash`, which cannot exist until
the placement has run once. Passing a fake or provisional post hash into the
executor would weaken the trust boundary. `CandidatePlaceAuthorityV1` therefore
carries the exact parsed authorization plus a `CandidatePlacementGuardV1`
projection containing only the fields execution can prove before placement:

```ts
interface CandidatePlacementGuardV1 {
  readonly authorizationHash: string;
  readonly rootBindings: CandidatePlacementBindingV1['rootBindings'];
  readonly placementOperationHash: string;
}
```

The guard is derived from the eventual binding without changing field values.
The executor recomputes its canonical hashes and validates the placement suffix
before any body execution. The binder closes the full binding after the first
guarded replay, then verifies that binding through an independent second replay.

Before the placement suffix, authority admits the same closed operation
semantics as `candidate-create`: declarations create the candidate-owned forest,
and later operations may author only nodes and resources declared by that same
batch. It admits `placeCandidateRoot` only when all of these hold:

- the target node was declared by the same cumulative batch;
- it was a detached root immediately before the placement suffix;
- it is named once in `rootBindings`;
- its detached subtree hash equals `expectedRootHash`;
- the operation parent, index, and position equal the deterministic value
  derivable from authorization and binding;
- the observed page-root or parent/sibling fingerprints equal authorization;
- the operation suffix hash equals `placementOperationHash`;
- no frozen/project node is declared, mutated, removed, or reordered.

`prePlacementSnapshotHash` and `postPlacementSnapshotHash` are frozen-material
provenance proofs. The binder and server-side materialization replay them against
the frozen snapshot. A later live commit does not require the entire workspace
to retain either global hash: P4b instead validates the exact relevant target,
dependency read-set, and placement-state hashes. This permits unrelated edits
without weakening authorized-target CAS.

For top-level placement, the executor mutates the exact page capability supplied
by its caller. The host authorizer and P4b resolve that page from the authorized
`pageId`; ephemeral materialization carries the logical page ID alongside the
hydrated page. A caller cannot use the logical ID to widen the node target or
select a different live page.

## 7. Failure behavior

Placement adds a small stable diagnostic taxonomy:

- `invalid-placement-contract` — malformed schema, extra keys, invalid bounds,
  invalid scope/target pairing, or a self-hash mismatch;
- `stale-placement-target` — page roots, anchor, parent, sibling order, layout
  kind, or parent properties no longer match authorization;
- `invalid-root-binding` — root count, source-map provenance, ordinal, identity,
  or subtree hash mismatch;
- `placement-authority-violation` — a non-terminal placement, unbound root,
  forbidden operation kind, parent/index/position mismatch, or attempted touch
  of project state;
- `placement-replay-mismatch` — cumulative replay does not reach the bound
  pre/post snapshot or operation hash.

Contract and binder APIs expose these typed codes. The shared executor maps an
authority failure to its existing failure result rather than throwing across the
mutation boundary.

Every failure is fail-closed:

- binder work occurs only in disposable ephemeral workspaces;
- live executor validation and dry-run happen before the action transaction;
- the executor validates again inside the transaction;
- a mid-apply exception rolls the transaction back;
- no target mutation, receipt, or partial placement survives a rejected batch.

## 8. Verification strategy

Implementation is test-driven. The minimum acceptance suite contains:

### 8.1 Contract tests

- exact-key, version, ID, digest, numeric-bound, duplicate, and deep-freeze
  tests for every new parser;
- authorization self-hash and operation/binding hash vectors;
- rejection of non-canonical JSON, accessors, sparse arrays, cycles, and unknown
  operation kinds;
- property tests for parse/serialize/hash determinism and mutation resistance.

### 8.2 Authorizer and binder tests

- top-level `right-of`, `below`, and `at-host-origin` with one and multiple roots;
- child `before`, `after`, and `append` under horizontal auto-layout, vertical
  auto-layout, and overlay parents;
- exact source-map generated-origin validation;
- max-root, missing/indirect anchor, wrong scope, wrong layout kind, stale parent,
  stale sibling order, and stale page-root rejection;
- deterministic output across repeated runs and object key insertion orders;
- exact pre-placement, placement-operation, post-placement, and binding hashes.

### 8.3 Executor security tests

- `placeCandidateRoot` rejected under create and patch;
- placement must be a terminal suffix with one operation per bound root;
- existing nodes cannot be placed, patched, removed, or reordered;
- parent properties and pre-existing sibling relative order remain byte-for-byte
  unchanged;
- wrong parent, index, transform, root hash, operation hash, or authorization
  hash applies zero writes;
- failure on the final operation rolls back every earlier creation and placement;
- the successful cumulative batch creates one labelled undo item;
- undo removes all candidate-created roots and restores the exact previous
  snapshot; redo replays the exact committed snapshot.

### 8.4 Replay and property tests

- frozen snapshot + cumulative operations replay to the bound post-placement
  snapshot on repeated fresh workspaces;
- arbitrary legal sibling lists preserve the relative order of all existing
  siblings after inserting arbitrary bounded candidate root lists;
- arbitrary legal root dimensions produce finite, gap-respecting,
  non-overlapping top-level placement along the authorized axis;
- any single-field mutation of authorization, binding, placement suffix, or
  generated source-map evidence fails closed.

The package typecheck, lint, complete workspace test suite, `git diff --check`,
and a focused whole-range code review are mandatory before P4a is complete.

## 9. Deliverables and handoff

P4a is complete when `@repo/workspace` exports the strict placement contracts,
host authorizer, deterministic binder, `placeCandidateRoot`, and
`candidate-place`; the cumulative frozen replay and both placement kinds pass the
acceptance suite; and no second interpreter or live commit path exists.

P4b receives:

- exact host authorization and its hash;
- exact placement binding and its hash;
- the cumulative operation artifact and operation hashes;
- deterministic helpers for recomputing target and placement-state fingerprints;
- the same `candidate-place` executor used by qualification replay.

P4c later binds those values to owner-scoped durable artifacts and the accepted
portfolio decision. P5 and P6 later satisfy the floor and copy-risk invariants
required for P4c's final green state.
