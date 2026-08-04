# F0 P4b Workspace Commit CAS — Design

**Status:** accepted for autonomous execution on 2026-08-04  
**Parent architecture:** `2026-07-25-frontier-design-generation-architecture-design.md` §10.8  
**Predecessor:** P4a candidate placement foundation (`COMPLETE / CLEAN`)

## 1. Decision and scope

P4b adds the authoritative workspace-side compare-and-swap that turns one resolved,
accepted candidate into one durable, idempotent, undoable workspace commit. It owns:

- strict parsing and hashing of `CandidateCommitCapabilityV1` and its exact dependency read set;
- final operation, placement-binding, relevant-target, dependency-state, and placement-state CAS;
- durable single-use nonce consumption and idempotency receipts;
- application of the P4a cumulative `candidate-place` batch through one `WorkspaceActionRunner` action;
- one labelled undo group and receipt snapshot evidence;
- zero-write failures and a typed stale signal for P4c.

P4b does **not** issue capabilities, authenticate users, resolve the accepted portfolio graph,
or mutate server run state. P4c owns those responsibilities and supplies the already-resolved
objects plus a synchronous authoritative dependency view that is stable for the commit call.

The user explicitly authorized autonomous research and acceptance of the remaining design
decisions. This document records that acceptance; no additional design gate is required.

## 2. Normative input and result

The workspace entry point accepts a resolved command, never the browser-facing
`CandidateCommitRequestV1`:

```ts
interface CommitAcceptedCandidateInput {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly logicalPageId: string;
  readonly capability: unknown;
  readonly authorization: unknown;
  readonly placementBinding: unknown;
  readonly operations: unknown;
  readonly resources: CandidateImmutableResourceContext;
  readonly dependencyReadSet: unknown;
  readonly dependencyAuthority: CandidateCommitDependencyAuthority;
  readonly receiptEvidence: unknown;
  readonly commitIdempotencyKey: string;
  readonly runner?: WorkspaceActionRunner;
}
```

`CandidateCommitDependencyAuthority.readCurrent(readSet)` is synchronous. P4c must back it
with an authoritative local projection or a lock/lease that prevents the observed
authorization and tombstone epochs from changing until the workspace action settles. P4b never
accepts a promise or an ambient browser cache at this boundary.

Success returns the frozen `CandidateCommitReceiptV1` and `replayed: boolean`. Failure returns one
typed diagnostic and `stale: boolean`. Expiry, used nonce, and any CAS mismatch are stale. Invalid
input, unavailable authority, ledger corruption, or an executor failure are not silently
reclassified as stale.

## 3. Strict contracts

### 3.1 Capability and owner-scoped refs

P4b implements the exact §10.8 capability shape. `contextRef` and `decisionRef` use the full
`OwnerScopedArtifactRefV1` shape and must:

- contain only the documented fields;
- carry valid bounded identifiers, canonical `sha256:<64 lowercase hex>` digests, safe byte
  lengths, and canonical ISO timestamps;
- equal the capability `runId`;
- share tenant, workspace, owner, and run scope;
- have the required artifact kinds.

The target `WorkspaceDoc.workspaceId` must equal the capability scope. P4b exposes that identity as
a read-only getter; callers still cannot write workspace metadata directly.

All untrusted DTOs are descriptor-safe, byte-bounded cloned once before parsing. The frozen parsed
snapshot is the exact hash preimage and execution input, preserving P4a's anti-TOCTOU rule.

### 3.2 Dependency read set

```ts
interface CandidateCommitDependencyReadSetV1 {
  readonly schemaVersion: 1;
  readonly entries: readonly {
    readonly kind:
      | 'resource'
      | 'governed-source'
      | 'rights-manifest'
      | 'copy-risk-evidence';
    readonly ref: OwnerScopedArtifactRefV1;
  }[];
}

interface CandidateCommitDependencyStateV1 {
  readonly schemaVersion: 1;
  readonly entries: readonly {
    readonly dependencyHash: string;
    readonly authorizationEpoch: number;
    readonly tombstoneEpoch: number;
    readonly state: 'authorized' | 'revoked' | 'tombstoned';
  }[];
}
```

Entries are bounded, uniquely identified by the domain-separated canonical hash of `{ kind, ref }`,
and strictly sorted by that hash. The observed state must contain exactly the same hashes in the
same order. Its hash therefore commits both the exact read set and the current authorization and
tombstone epochs. Empty read sets are legal for candidates with no external governed dependency.

### 3.3 Receipt evidence

`receiptEvidence` contains exactly `copyRiskDecisionHash` and `disciplinePolicyHash`. P4c obtains
these from the already-resolved accepted graph; P4b validates their digest form and freezes them
into the receipt. They remain transitively bound by `decisionHash` and `capabilityHash` rather than
changing the normative §10.8 capability shape.

## 4. CAS fingerprints

All hashes are canonical JSON hashes with explicit domain/version fields.

### 4.1 Relevant target

The relevant-target observation is intentionally narrower than a whole-workspace hash:

- top-level placement binds the logical page id, ordered page root ids, authorized relation,
  anchor identity, and the anchor's current world bounds (or null for host-origin placement);
- child-slot placement binds the parent identity and serialized parent record, direct-child order,
  current layout kind, relation, and anchor identity.

This rejects an anchor move or layout/order change that would make the stored placement stale,
while an unrelated edit outside the authorized slice does not spuriously invalidate the commit.

### 4.2 Placement state

The placement-state observation binds:

- logical page id and authorization hash;
- placement-binding hash and placement-operation hash;
- cumulative operation hash;
- relevant-target hash;
- every bound candidate root id, ordinal, expected subtree hash, and whether that id currently
  exists in the live graph.

Before a valid commit every candidate-created root id is absent. A collision, changed binding,
changed operation artifact, or changed target produces a different hash before any mutation.

### 4.3 Dependency state

P4b first verifies `dependencyReadSetHash` against the parsed read-set snapshot. Inside the action
it calls the synchronous authority exactly once, strictly parses the returned state, and compares
its canonical hash with `expectedDependencyStateHash`.

## 5. One update, one action, one undo

P4a's dry run remains mandatory. The executor is refactored only enough to share its internal
`prepare -> revalidate -> execute` stages; no second public mutation API is added.

After preparation, P4b opens one `WorkspaceActionRunner.run('Apply AI design', ...)`. The runner
provides the action origin and an internal rollback registrar. Inside one explicit Yjs transaction
using that action origin, P4b performs, in order:

1. idempotency lookup;
2. expiry and nonce checks;
3. live relevant-target, dependency-state, and placement-state recomputation;
4. P4a's second full validation pass;
5. previous page snapshot hashing;
6. cumulative operation execution;
7. committed page snapshot hashing and binding/result verification;
8. nonce + canonical receipt write.

Yjs documents guarantee that changes bundled by `doc.transact` emit one update, and `Y.UndoManager`
selectively tracks only configured shared-type scopes. These are the two properties this design
relies on ([Y.Doc transactions](https://docs.yjs.dev/api/y.doc),
[Yjs UndoManager](https://github.com/yjs/yjs#yundomanager)). A local executable probe against the
repository's installed Yjs version also confirms that one transaction changing an in-scope scene
root and an out-of-scope ledger root emits one update, while Undo reverts only the scene.

The action's `undoGroupId` is its `WorkspaceActionOrigin.actionId`. Top-level placement reports no
parent node; child-slot placement reports its target parent. Candidate roots are returned in bound
ordinal order.

## 6. Durable commit ledger

The ledger is a dedicated canonical top-level `candidateCommits` Y.Map, added as an additive known
workspace root but deliberately excluded from the `UndoManager` scope. This is preferable to:

- storing it under `meta` or `pluginData`, whose descendants are undo-tracked;
- an external database write, which cannot share the workspace transaction;
- a schema-version bump, which would make every existing v1 workspace unreadable despite the root
  being additive and optional until the first AI commit.

The root contains exactly a schema version plus `receipts` and `nonces` maps. Map keys are
domain-separated hashes rather than raw caller strings. Values are canonical, bounded receipt
records. On hydration, malformed ledger state fails the next AI commit closed without preventing
the user from opening and recovering the rest of the workspace.

Because the ledger root is outside undo scope, normal Undo/Redo changes only the candidate scene
mutation; the nonce and receipt remain durable. The transaction is still one update because both
roots use the same action origin.

`WorkspaceActionRunner` gains an internal rollback-registration scope. A ledger checkpoint is
registered before its first write. If the action body or atomic commit cleanup fails, the checkpoint
is restored before the network buffer is discarded, and scene mutations are unwound by the existing
atomic rollback. This covers the otherwise-dangerous case where an out-of-undo-scope write succeeds
but a later action step fails.

## 7. Idempotency and nonce rules

Inside the serialized action queue:

- an existing receipt for the same idempotency key and capability hash is returned byte-for-byte,
  even after capability expiry or a later user Undo;
- the same key with another capability hash is `idempotency-conflict`;
- a nonce already bound to another successful key is `capability-used`;
- a new success writes the nonce and receipt in the same Yjs transaction;
- no failure consumes the nonce or creates a receipt;
- a replay creates no workspace update and no undo entry.

Returning the original receipt after Undo is intentional idempotency. It does not assert that the
candidate remains visibly applied; reapplication requires a new acceptance and capability.

## 8. Failure ordering

Contract and static hash failures are rejected before the dry run. After preparation, the in-action
ordering is:

1. exact successful replay;
2. idempotency conflict / corrupt ledger;
3. workspace scope and expiry;
4. nonce use;
5. relevant-target CAS;
6. dependency-state CAS;
7. placement-state CAS;
8. second executor validation and apply.

This ordering avoids turning a legitimate replay into an expiry error, leaks no current dependency
state through invalid capabilities, and guarantees that every failure before execution is a zero
write.

## 9. Verification matrix

P4b is complete only after tests cover:

- strict/descriptor-safe/bounded contract parsing and owner-scope invariants;
- deterministic hashes and property-based mutation sensitivity;
- success as exactly one Yjs update and one `Apply AI design` undo item;
- Undo/Redo reverting/restoring the scene while preserving receipt and nonce;
- reload from a Yjs update preserving exact receipt replay;
- same-key replay with zero update and zero undo growth;
- same-key/different-capability conflict and different-key/same-nonce rejection;
- expired capability and each of the three CAS mismatches with zero writes;
- anchor movement, child order/layout changes, and candidate id collisions;
- unrelated edits outside the relevant slice remaining eligible;
- dependency revocation/tombstone epoch changes;
- executor failure after partial scene mutation and ledger-write/commit failure rollback;
- concurrent calls serializing to one success and one replay/used result as appropriate;
- focused package tests, full workspace tests, lint, root typecheck, and final independent-quality
  review.

## 10. Accepted trade-offs

The dedicated additive root is accepted. It is the only repository-native option that provides one
Yjs update, durable replay after reload, and nonce persistence across user Undo without weakening
the existing metadata/plugin undo behavior. P4c must honor the stable synchronous dependency
authority contract; if it cannot obtain that lease/projection, it must fail before calling P4b.
