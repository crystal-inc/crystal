# F0 P4b Workspace Commit CAS — Implementation Plan

> **Execution mode:** root agent, sequential TDD. The owner requested autonomous continuation and
> specifically asked the root to continue by itself. No subagent delegation is used for this plan.

**Goal:** implement the authoritative, durable, single-use, idempotent workspace commit boundary
defined by §10.8 and the accepted P4b design.

**Architecture:** a resolved command is strictly snapshotted and parsed, dry-run through the P4a
executor, then committed through one `WorkspaceActionRunner` action and one Yjs transaction. A
dedicated out-of-Undo-scope Yjs root stores nonce/receipt evidence; a rollback hook restores that
root on any action failure. All live CAS observations are recomputed inside the serialized action.

**Tech stack:** TypeScript, Yjs, Vitest, fast-check, repository canonical JSON/SHA-256 helpers,
native-scene serialization, existing workspace atomic/undo infrastructure.

---

## Task 1: Strict commit, dependency, and receipt contracts

**Files**

- Create: `packages/workspace/src/operations/candidate/candidateCommitContracts.ts`
- Create: `packages/workspace/__tests__/operations/candidate/candidateCommitContracts.test.ts`
- Modify: `packages/workspace/src/operations/candidate/index.ts`

### 1.1 RED — exact DTO and hash tests

Add failing tests for:

- exact `OwnerScopedArtifactRefV1`, `CandidateCommitCapabilityV1`, dependency read set,
  dependency-state, receipt-evidence, and receipt parsing;
- context/decision required kinds, shared owner scope, capability run, and canonical expiration;
- canonical operation/dependency/capability/receipt hashes;
- sorted unique dependency hashes and exact observed-state correspondence;
- unknown fields, accessors, proxies, reserved names, invalid numbers/digests/dates, cycles,
  oversize strings/arrays/objects, and post-call mutation;
- capability-hash fixed vector and one-field mutation sensitivity.

Run:

```bash
pnpm --filter=@repo/workspace test -- candidateCommitContracts.test.ts
```

Expected: FAIL because the module and exports do not exist.

### 1.2 GREEN — bounded snapshot parsers

Implement descriptor-safe bounded one-clone parsers and domain-separated canonical hash helpers.
Keep all parsed outputs deeply frozen. Reuse P4a limits/helpers only where their domain semantics
match; do not make untrusted inputs pass through a second live read.

### 1.3 REFACTOR and verify

Table-drive exact-key checks and share private scalar parsers. Run focused test, workspace
typecheck, and lint. Commit only Task 1 paths.

---

## Task 2: Relevant-target and placement-state fingerprints

**Files**

- Create: `packages/workspace/src/operations/candidate/candidateCommitFingerprints.ts`
- Create: `packages/workspace/__tests__/operations/candidate/candidateCommitFingerprints.test.ts`
- Create: `packages/workspace/__tests__/operations/candidate/invariants/candidateCommitFingerprints.invariants.test.ts`
- Modify: `packages/workspace/src/operations/candidate/index.ts`

### 2.1 RED — causal fingerprint cases

Add fixtures for top-level host-origin/anchor placement and child-slot overlay/auto-layout.
Assert failures before implementation for:

- anchor world-bounds movement;
- page-root order/identity change;
- parent record, child order, layout kind, relation, or anchor change;
- bound candidate id collision;
- binding, placement-operation, cumulative-operation, or expected-root-hash change;
- unrelated node edits outside the exact target slice leaving the hash unchanged.

### 2.2 GREEN — canonical observations

Implement pure observation builders and public hash helpers. Parse authorization/binding snapshots
before observation. Reject missing anchors/parents and non-finite world bounds with the typed commit
contract boundary.

### 2.3 PROPERTY — mutation sensitivity

Use fixed-seed fast-check properties for ordered root/sibling permutations, finite anchor geometry,
and each placement binding field. Record seed and run count. Run focused tests, workspace typecheck,
and lint. Commit only Task 2 paths.

---

## Task 3: Durable out-of-Undo commit ledger

**Files**

- Modify: `packages/workspace/src/doc/workspaceRoots.ts`
- Modify: `packages/workspace/src/doc/WorkspaceDoc.ts`
- Create: `packages/workspace/src/operations/candidate/candidateCommitLedger.ts`
- Create: `packages/workspace/__tests__/operations/candidate/candidateCommitLedger.test.ts`
- Modify: relevant workspace root/schema tests under `packages/workspace/__tests__/doc/`

### 3.1 RED — root, persistence, and history behavior

Add failing tests that require:

- `candidateCommits` is a known map-compatible additive root;
- fresh and hydrated v1 documents without the root still open;
- nonce/receipt entries survive encode/apply-update hydration;
- the ledger is not included in user Undo/Redo scope;
- malformed roots/entries fail commit-ledger access closed;
- key hashing hides raw idempotency keys from Y.Map keys;
- bounded canonical receipt values and exact replay reads.

### 3.2 GREEN — internal attached ledger

Bind the new root in `WorkspaceRoots` but exclude it from `WorkspaceDoc`'s `Undo` scope. Attach an
internal ledger instance through a module-private `WeakMap<WorkspaceDoc, CandidateCommitLedger>`;
do not expose the Y.Map or a new public mutation method. Implement lookup, conflict/nonce checks,
checkpoint, write, and restore primitives.

### 3.3 Verify compatibility

Run focused ledger/root tests, all `WorkspaceDoc` tests, workspace typecheck, and lint. Commit only
Task 3 paths.

---

## Task 4: Action origin and failure rollback registration

**Files**

- Modify: `packages/workspace/src/mutations/WorkspaceActionRunner.ts`
- Modify: `packages/workspace/src/atomic/attachAtomic.ts`
- Modify: `packages/workspace/src/atomic/AtomicContext.ts`
- Modify: `packages/workspace/src/mutations/index.ts` if required for types
- Create or modify: `packages/workspace/__tests__/mutations/WorkspaceActionRunner.test.ts`
- Modify: `packages/workspace/__tests__/atomicAction.edge.test.ts`

### 4.1 RED — lifecycle tests

Require the action callback's second argument to expose the frozen origin and an active-only
`onRollback` registrar. Test LIFO execution for body failure and atomic commit-cleanup failure,
registration-after-close rejection, nested-action behavior, hook failure not skipping scene
rollback/cleanup, and unchanged one-argument callback compatibility.

### 4.2 GREEN — minimal internal lifecycle hook

Thread one pre-rollback hook collection from `WorkspaceActionRunner` through `runAttachedAtomic`
into `AtomicContext.rollback`. Preserve the original action cause; attach rollback-hook errors as
cleanup evidence rather than replacing it. Close the lifecycle capability with the mutation
context.

### 4.3 Verify atomic regressions

Run all action/atomic/network-buffer tests, workspace typecheck, and lint. Commit only Task 4 paths.

---

## Task 5: Reuse P4a prepare/revalidate/execute internally

**Files**

- Modify: `packages/workspace/src/operations/candidate/applyCandidateOperations.ts`
- Create: `packages/workspace/src/operations/candidate/candidateOperationExecution.ts` if extraction
  improves the boundary
- Modify: existing candidate executor tests only as required
- Create: `packages/workspace/__tests__/operations/candidate/candidateOperationExecution.test.ts`

### 5.1 RED — shared-stage equivalence

Add tests proving the internal prepared path performs the same isolated dry run, second live
validation, authority checks, root/result mapping, and partial-failure rollback as the public
`applyCandidateOperations` path. Prove no new candidate mutator is exported.

### 5.2 GREEN — internal extraction

Extract only package-private preparation and in-action execution capabilities. Existing public API,
diagnostics, action label, and test seam semantics remain unchanged. A prepared plan is never trusted
for final mutation: in-action execution always builds a fresh plan.

### 5.3 Verify executor parity

Run the full existing candidate executor/authority/placement suite, workspace typecheck, and lint.
Commit only Task 5 paths.

---

## Task 6: Authoritative commit CAS and receipt

**Files**

- Create: `packages/workspace/src/operations/candidate/commitAcceptedCandidate.ts`
- Create: `packages/workspace/__tests__/operations/candidate/commitAcceptedCandidate.test.ts`
- Modify: `packages/workspace/src/operations/candidate/index.ts`
- Modify: `packages/workspace/src/index.ts` or `packages/workspace/src/operations/index.ts` only if the
  existing export topology requires it

### 6.1 RED — happy path and durable replay

Build a real P4a cumulative top-level fixture and require:

- operation/binding/static dependency hashes checked before dry run;
- final live CAS inside the action;
- exactly one Yjs update, one `Apply AI design` undo item, and the expected roots;
- exact previous/committed page snapshot hashes and `undoGroupId === origin.actionId`;
- Undo/Redo changes scene only, while receipt/nonce survive;
- hydrate-and-replay returns the byte-identical receipt with zero update/undo growth.

### 6.2 GREEN — commit transaction

Implement static parsing and preparation, then run the ordered CAS and execution in one explicit
`ydoc.transact` using the runner origin. Register a ledger checkpoint before the transaction. Write
the nonce and canonical receipt last. Map P4a diagnostics without losing their typed cause.

### 6.3 RED/GREEN — conflict and stale matrix

Cover:

- same key + other capability;
- other key + same nonce;
- expiry and workspace mismatch;
- operation, binding, relevant-target, dependency-state, and placement-state mismatches;
- revoked/tombstoned dependency epochs;
- target edit in the dry-run-to-commit seam;
- executor failure after a partial write;
- injected ledger-write and commit-cleanup failures;
- concurrent same/different keys;
- authority throwing or returning malformed/async state.

Every rejection must preserve encoded document state, state vector, page snapshot, ledger snapshot,
and undo/redo depths unless the test intentionally made a preceding external edit.

### 6.4 Verify Task 6

Run focused commit plus all candidate and atomic tests, workspace typecheck, and lint. Commit only
Task 6 paths.

---

## Task 7: Architecture guard, full verification, and P4b closeout

**Files**

- Create or modify: `packages/workspace/__tests__/operations/candidate/candidateCommitArchitecture.test.ts`
- Modify: `.superpowers/sdd/2026-08-04-f0-p4b-workspace-commit-cas/progress.md`
- Modify: `.superpowers/sdd/2026-08-01-f0-p3b-canonical-render/progress.md`

### 7.1 Architecture and property audit

Assert that:

- only `applyCandidateOperations` and `commitAcceptedCandidate` are public candidate mutation
  boundaries;
- commit always delegates semantics to the shared P4a executor internals;
- the ledger root is excluded from Undo and no other code writes it;
- browser/request code cannot submit a resolved mutation without P4c orchestration;
- no test-only seam can forge a success, hash, receipt, or dependency proof.

Run property tests with fixed documented seeds and mutation tests for every mandatory CAS compare.

### 7.2 Full verification

Run fresh, uncached where supported:

```bash
pnpm --filter=@repo/workspace test
pnpm --filter=@repo/workspace check-types
pnpm --filter=@repo/workspace lint
pnpm check-types
git diff --check
```

Also inspect `git status --short` and prove the preserved Task 10 set and private AI pointer were not
staged or modified by P4b.

### 7.3 Quality review and repair loop

Perform a whole-range specification/security/quality review against the accepted P4b design and
parent §10.8. Fix every Critical/Important finding with a failing regression first, rerun the full
matrix, and repeat until clean. Record exact commit range, test counts, seeds, and any unchanged
baseline limitation in both ledgers.

### 7.4 Completion rule

Mark P4b `COMPLETE / CLEAN` only when:

- every design invariant has executable evidence;
- the whole-range review has no Critical or Important finding;
- the required verification matrix is green;
- Task 10's unrelated uncommitted set remains byte-for-byte preserved.

Then advance the F0 plan to P4c server orchestration.
