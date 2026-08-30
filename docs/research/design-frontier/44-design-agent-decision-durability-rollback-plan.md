# Design Agent v0.2 Decision, Durability, and Rollback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the complete validation, repair, selection, approval, concurrency, atomic canonical commit, durable recovery, and causal rollback lifecycle behind `DecisionCommitEngine` and `RollbackEngine`.

**Architecture:** A new deep server module, `frontier-decision`, owns immutable validation vectors, bounded oracle-backed repair, Pareto/selection policy, exact approval bindings, authority, rebase/conflict classification, and the commit-permit state machine. `WorkspaceDoc` remains the authoritative canonical transaction owner through a new additive design-agent commit root written in the same Yjs transaction as node changes. PostgreSQL stores replayable run/control projections and outbox work; S3-compatible object storage stores content-addressed large artifacts. A separate `frontier-rollback` module computes a three-way causal inverse against the current head, then sends the rollback candidate through the same C validation/approval/commit path.

**Tech Stack:** TypeScript 5, Zod, Vitest, fast-check, Yjs/`WorkspaceDoc`, PostgreSQL via `pg`, AWS SDK v3 S3 client, Testcontainers PostgreSQL/MinIO integration tests, existing frontier-run ledgers and materialization seams.

**Spec:** [`40-greenfield-no-context-implementation-design.md`](40-greenfield-no-context-implementation-design.md)

## Global Constraints

- Plan 42 contracts/catalog, including CandidateSet/checkpoint and all A/B/C/RB module seams, are frozen dependencies; Plan 43 implements B against the same types and may proceed in parallel.
- C consumes immutable CandidateSets and emits decision/commit events; it never invokes an LLM to manufacture validation truth.
- The required validator set is exactly the thirteen IDs frozen below. `ERROR`, timeout, missing, unsupported, `UNKNOWN`, and `SKIPPED` never satisfy the validation barrier.
- The evaluation is a named vector. No scalar total lets aesthetics compensate for schema, integrity, authority, safety, or regression failure.
- Repair is permitted only for a failed construct with a measurable diagnostic oracle; scope, iterations, elapsed time, cost, and non-regression are all bounded.
- Any rebased candidate is a new immutable candidate revision and repeats all applicable validation, preview, and approval.
- Approval binds exact actor, grant, transaction, patch, preview, diff, evaluation, dependency/read set, policy, revision, destination, reversibility, and expiry hashes.
- The successful commit-permit/CAS acquisition is the linearization point. Cancel before it prevents commit; cancel after persistence reports the commit and offers rollback.
- Canonical node mutation, transaction/idempotency record, terminal/audit receipt, and enabled outbox obligations are one `WorkspaceDoc` transaction.
- `designAgentCommits` and every server authority/audit/outbox root are client-readable but server-write-only. Raw collaboration updates that add/change/delete any protected-root content are rejected before persistence/publication.
- Large artifacts are referenced by owner-scoped content hashes; they are not copied as unbounded bytes into the Yjs ledger or logs.
- Memory stores remain test adapters only. Production startup fails closed without PostgreSQL, object storage, authoritative workspace persistence, and an authenticated principal authority.
- Rollback is a new validated transaction, not history deletion. It preserves causally later human edits and never bypasses C.

---

## Frozen Validator Barrier

```text
alg2_c_v_schema_type
alg2_c_v_patch_operation
alg2_c_v_graph_identity
alg2_c_v_authority_policy
alg2_c_v_token_contracts
alg2_c_v_component_contracts
alg2_c_v_flow_task
alg2_c_v_layout_solve
alg2_c_v_geometry_preservation
alg2_c_v_responsive_robustness
alg2_c_v_machine_a11y
alg2_c_v_manual_requirements
alg2_c_v_regression_fidelity
```

Each validator returns one of `PASS | FAIL | SKIPPED | UNKNOWN | ERROR` with applicability, evidence references, implementation/version hashes, candidate/base/profile fences, diagnostics, duration, and retry metadata.

## File Structure

### Crystal Server — `frontier-decision`

- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/decision-commit-engine.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/validate-candidate.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/repair-candidate.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/prepare-preview.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/authorize-approval.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/reconcile-commit.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/validation-dag.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/validation-barrier.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/evaluation-vector.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/repair-policy.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/pareto-frontier.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/selection-policy.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/acceptance.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/approval-binding.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/concurrency-classification.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/commit-permit.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/ports/validator.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/ports/preview-materializer.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/ports/authorization-authority.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/ports/canonical-head.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/ports/workspace-commit.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/domain/ports/decision-artifact-store.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/workspace-canonical-head.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/document-canonical-safety-state.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/workspace-design-agent-commit.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/frontier-validator-set.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/frontier-decision.module.ts`

### Workspace — authoritative atomic bundle

- Create `packages/workspace/src/operations/candidate/designAgentCommitContracts.ts`
- Create `packages/workspace/src/operations/candidate/designAgentCommitLedger.ts`
- Create `packages/workspace/src/operations/candidate/commitDesignAgentTransaction.ts`
- Create `packages/workspace/src/operations/candidate/causalInverse.ts`
- Modify `packages/workspace/src/doc/workspaceRoots.ts`
- Modify `packages/workspace/src/doc/seedWorkspace.ts`
- Modify `packages/workspace/src/operations/candidate/commitAcceptedCandidate.ts`
- Modify `packages/workspace/src/operations/candidate/index.ts`
- Create `packages/workspace/__tests__/operations/candidate/designAgentCommitLedger.test.ts`
- Create `packages/workspace/__tests__/operations/candidate/commitDesignAgentTransaction.test.ts`
- Create `packages/workspace/__tests__/operations/candidate/causalInverse.test.ts`

### Server platform — production durability

- Create `.private/crystal-server/apps/server/src/platform/persistence/postgres-pool.ts`
- Create `.private/crystal-server/apps/server/src/platform/persistence/migrations/001_design_agent.sql`
- Create `.private/crystal-server/apps/server/src/platform/persistence/migrations/002_authoritative_documents.sql`
- Create `.private/crystal-server/apps/server/src/platform/persistence/run-migrations.ts`
- Create `.private/crystal-server/apps/server/src/platform/persistence/postgres-transaction.ts`
- Create `.private/crystal-server/apps/server/src/platform/object-storage/s3-object-store.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/adapters/outbound/postgres-run-event-store.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/postgres-draft-branch-store.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/postgres-reservation.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/postgres-provider-effect-journal.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/application/reconcile-provider-effects.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/postgres-decision-store.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/s3-decision-artifact-store.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/adapters/outbound/postgres-outbox.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-decision/application/project-authoritative-receipts.ts`
- Modify `.private/crystal-server/apps/server/src/shared/config/env.ts`
- Modify `.private/crystal-server/apps/server/src/main/compose.ts`
- Modify `.private/crystal-server/apps/server/src/main/api.ts`
- Modify `.private/crystal-server/apps/server/src/main/lifecycle.ts`
- Modify `.private/crystal-server/apps/server/package.json`

### Server documents/realtime — authoritative `WorkspaceDoc` persistence and browser sync

- Modify `.private/crystal-server/apps/server/src/features/documents/domain/ports/document-runtime.port.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/domain/ports/document-store.port.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/adapters/outbound/document-yjs-runtime.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/adapters/outbound/postgres-op-log.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/adapters/outbound/s3-snapshot-store.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/application/apply-document-command.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/application/apply-document-update.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/application/load-document.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/application/create-snapshot.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/documents.module.ts`
- Modify `.private/crystal-server/apps/server/src/features/documents/adapters/inbound/documents.realtime.ts`
- Create `.private/crystal-server/apps/server/src/features/realtime/adapters/outbound/document-runtime-sync-transport.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/realtime/adapters/outbound/redis-room-registry.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/realtime/adapters/outbound/redis-pubsub.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/realtime/adapters/outbound/redis-presence-store.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/realtime/application/join-room.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/realtime/application/sync-document.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/realtime/application/broadcast-update.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/realtime/adapters/inbound/realtime.ws.ts`
- Modify `.private/crystal-server/apps/server/src/features/realtime/realtime.module.ts`
- Modify `.private/crystal-server/apps/server/src/platform/http/server.ts`

### Crystal Server — `frontier-rollback`

- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/application/rollback-engine.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/application/prepare-causal-rollback.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/domain/rollback-transaction.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/domain/rollback-outcome.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/domain/ports/authoritative-transaction-reader.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/domain/ports/causal-inverse.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-rollback/frontier-rollback.module.ts`

### Cross-module observability and privacy

- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/observability/design-run-tracing.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/observability/design-run-metrics.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/observability/design-run-redaction.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/observability/design-run-audit.ts`

Tests mirror server source paths under `.private/crystal-server/apps/server/__tests__`. Database/object-store integration tests live under `.private/crystal-server/apps/server/__tests__/integration/design-agent/` and use real containers, not in-memory doubles.

## Stable Interfaces Produced

```ts
export interface DecisionCommitEngine {
  execute(input: DecisionRequestV1): AsyncIterable<DecisionEngineEventV1>
}

export interface WorkspaceCommitPort {
  commit(input: AuthorizedCommitV1): Promise<WorkspaceCommitResultV1>
  readReceipt(transactionId: string): Promise<WorkspaceCommitReceiptV1 | null>
}

export interface RollbackEngine {
  execute(input: RollbackRequestV1): AsyncIterable<RollbackEngineEventV1>
}

export type WorkspaceCommitResultV1 =
  | Readonly<{ kind: 'COMMIT_PERSISTED'; receipt: WorkspaceCommitReceiptV1 }>
  | Readonly<{ kind: 'COMMIT_REJECTED'; reason: CommitRejectionV1 }>
  | Readonly<{ kind: 'COMMIT_OUTCOME_UNKNOWN'; transactionId: string }>
```

### Task D1: Immutable Validation DAG and Evaluation Vector

**Files:** validator/validation/evaluation files listed above plus focused tests.

**Interfaces:**
- Consumes: immutable candidate revision, base/profile/dependency fences, validator implementations.
- Produces: `ValidationBundleV1`, `EvaluationVectorV1`, `ValidationBarrierResultV1`.

- [ ] **Step 1: Write failing exact-set and join tests**

```ts
it('requires exactly the thirteen frozen validators once', () => {
  expect(validateValidatorRegistry(requiredRegistry())).toEqual({ ok: true })
  expect(() => validateValidatorRegistry(without('alg2_c_v_layout_solve'))).toThrow(/missing/)
  expect(() => validateValidatorRegistry(duplicated('alg2_c_v_machine_a11y'))).toThrow(/duplicate/)
})

it.each(['ERROR', 'SKIPPED', 'UNKNOWN'] as const)('never promotes %s to PASS', (status) => {
  expect(joinValidationBarrier(bundleWithRequired(status))).toMatchObject({ kind: 'NOT_ELIGIBLE' })
})
```

- [ ] **Step 2: Implement the closed validator registry and dependency DAG**

`validation-dag.ts` exports the exact thirteen IDs, their declared dependencies, applicability function, maximum duration, implementation version, and evidence schema. Validate the graph at module construction: no missing/extra validator, cycle, self-edge, duplicate, or undeclared dependency may start a run.

- [ ] **Step 3: Implement one normalized result type**

```ts
export type ValidatorResultV1 = Readonly<{
  validatorId: RequiredValidatorIdV1
  status: 'PASS' | 'FAIL' | 'SKIPPED' | 'UNKNOWN' | 'ERROR'
  applicable: boolean
  candidateHash: string
  baseHash: string
  profileHash: string
  implementationHash: string
  evidenceRefs: readonly ArtifactRefV1[]
  diagnostics: readonly ValidatorDiagnosticV1[]
  retry: ValidatorRetryV1 | null
  durationMs: number
}>
```

Timeout and exception are caught at the validator boundary and recorded as `ERROR`; absent/unsupported evidence is `UNKNOWN` or `SKIPPED` according to the frozen applicability contract, never synthetic `PASS`.

- [ ] **Step 4: Implement a vector, not a total score**

`EvaluationVectorV1` stores named construct measurements, hard failures, regressions, unknowns, manual-review requirements, uncertainty, and optional advisory ranking evidence. The type has no `total`, `overallScore`, `weightedSum`, or comparator that can cross-compensate hard constructs.

- [ ] **Step 5: Add validator adapter conformance tests**

Wrap existing schema, authoring, layout, component, token, graph, accessibility, and fidelity checks behind `ValidatorPort`. Missing repository capability must report truthful `UNKNOWN`/`SKIPPED` and make the barrier ineligible; the executor may not stub it green.

- [ ] **Step 6: Export C coverage registrations and commit**

Run: `pnpm server:test -- frontier-decision/domain/validation && pnpm server:check-types`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-decision apps/server/__tests__/features/frontier-decision
git -C .private/crystal-server commit -m "feat(design-agent): enforce decision validation barrier"
```

**Completion criterion:** all thirteen validators are registered exactly once, every required join is fail-closed, and no scalar or advisory aesthetic signal can override a hard failure or unknown.

### Task D2: Oracle-Bounded Repair, Pareto Frontier, and Selection

**Files:** `repair-candidate.ts`, `repair-policy.ts`, `pareto-frontier.ts`, `selection-policy.ts`, tests.

**Interfaces:**
- Consumes: candidate revision plus evaluation vector/diagnostics.
- Produces: new candidate revisions, frozen eligible set, explicit zero/one/many selection state.

- [ ] **Step 1: Write repair eligibility and termination properties**

```ts
fcTest.prop([repairTraceArb])('repair always terminates within all bounds', (trace) => {
  const result = runRepairPolicy(trace, limits)
  expect(result.iterations).toBeLessThanOrEqual(limits.maxIterations)
  expect(result.elapsedMs).toBeLessThanOrEqual(limits.maxElapsedMs)
  expect(result.scope).toBeSubsetOf(trace.failedConstructScope)
})

it('rejects same-model aesthetic self-polish without a measurable oracle', () => {
  expect(canRepair(aestheticOnlyUnknown())).toEqual({ allowed: false, reason: 'NO_MEASURABLE_ORACLE' })
})
```

- [ ] **Step 2: Implement strict-improvement repair**

Each repair child receives a new candidate revision/hash, explicit failed construct, allowed write footprint, oracle, attempt/deadline/cost fences, and parent vector. C sends that immutable directive through the Plan-42 `CandidateRepairPort`; B alone performs the fenced provider/compiler/DraftBranch work and returns a child candidate. C then runs D1 full validation and keeps the child only if the named construct strictly improves, no passed construct regresses, no scope grows, and the trace does not oscillate. Exhaustion returns the best non-regressed truth or typed failure; it never loops until a passing-looking output appears. C never imports provider/compiler internals.

- [ ] **Step 3: Implement Pareto dominance over named constructs**

Dominance is defined only over comparable eligible constructs and hard constraints. Advisory aesthetics may annotate/order ties with uncertainty but cannot make an ineligible candidate eligible. Record the exact vector dimensions and evidence used in every dominance edge.

- [ ] **Step 4: Implement zero/one/many handling**

Zero eligible differentiated candidates returns explicit failure/degradation; one advances without fake pairwise selection; many wait for authorized user selection or apply the declared pairwise policy. Recombination creates a new branch and returns to D1 full validation.

- [ ] **Step 5: Verify and commit**

Run: `pnpm server:test -- frontier-decision/domain/repair frontier-decision/domain/pareto frontier-decision/domain/selection`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-decision apps/server/__tests__/features/frontier-decision
git -C .private/crystal-server commit -m "feat(design-agent): bound repair and candidate selection"
```

**Completion criterion:** repair has a diagnostic oracle and finite proof of progress; zero/one/many selection is explicit; advisory critique cannot certify design quality.

### Task D3: Preview, Partial Acceptance, Approval, and Authority

**Files:** `prepare-preview.ts`, `acceptance.ts`, `authorize-approval.ts`, `approval-binding.ts`, relevant ports/adapters, tests.

**Interfaces:**
- Consumes: selected eligible candidate, acceptance command, authenticated server principal/grants.
- Produces: dependency-closed accepted candidate and `ApprovalBindingV1` or explicit wait/rejection.

- [ ] **Step 1: Write exact-binding and tamper tests**

```ts
it.each(['patchHash', 'previewHash', 'evaluationHash', 'readSetHash', 'destinationHash', 'expiresAt'])(
  'invalidates approval after %s changes',
  async (field) => expect(await authorize(tamper(validApproval(), field))).toMatchObject({ kind: 'STALE_APPROVAL' }),
)

it('refuses actor identity supplied by the browser body', async () => {
  await expect(authorizeRequest({ bodyActor: 'admin', principal: viewer })).resolves.toMatchObject({ kind: 'DENIED' })
})
```

- [ ] **Step 2: Materialize an exact preview artifact**

The preview manifest contains the immutable candidate/checkpoint ID, browser-materializable scene snapshot and resource root set, placement transform, semantic diff, patch/source map, base/dependency/read-set hashes, evaluation, provenance, policy facts, and digest. The client renders this artifact but cannot reinterpret or rewrite its coordinates before approval.

- [ ] **Step 3: Implement accept-all and dependency-closed partial accept**

`ACCEPT_PARTIAL` validates the requested operation/entity subset, adds required ancestors/resources/tokens/components/bindings, reports excluded dependants, recomputes impact/read-write sets, creates a new candidate revision, and returns to D1. A partial candidate never inherits the parent's passing vector or approval.

- [ ] **Step 4: Bind approval to authoritative principal and grant**

`AuthorizationAuthorityPort` derives `ActorRefV1` from authenticated request context. `APPROVE` and `APPROVE_WITH_LIMITS` resolve current grant, scope, policy, destination, expiry/revocation, and reversibility. Missing production principal wiring fails closed; the development trusted-principal seam is permitted only in explicitly marked tests/development composition.

- [ ] **Step 5: Make approval single-use and revision-specific**

Any patch, preview, evaluation, dependency, read-set, policy, grant, revision, destination, expiry, authority, or reversibility change invalidates the binding. Reauthorization creates a new binding; it never edits an old signature in place.

- [ ] **Step 6: Verify and commit**

Run: `pnpm server:test -- frontier-decision/application/prepare-preview frontier-decision/application/authorize-approval frontier-decision/domain/acceptance`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-decision apps/server/__tests__/features/frontier-decision
git -C .private/crystal-server commit -m "feat(design-agent): bind exact preview approval"
```

**Completion criterion:** the browser can approve only the exact server-materialized candidate revision under a current server-derived authority grant; partial acceptance repeats validation and approval.

### Task D4: Authoritative Head Reload, Rebase, and Conflict

**Files:** `concurrency-classification.ts`, `workspace-canonical-head.adapter.ts`, decision-engine integration, tests.

**Interfaces:**
- Consumes: candidate read/write/dependency set plus latest authoritative workspace head.
- Produces: `UNCHANGED | DISJOINT_SAFE | OVERLAP_UNSAFE | SEMANTIC_UNCERTAINTY | AUTHORITY_CHANGED | POLICY_CHANGED | INDETERMINATE`.

- [ ] **Step 1: Write classification table and property tests**

```ts
it.each(concurrencyDecisionTable)('%s has the expected route', ({ input, expected }) => {
  expect(classifyConcurrency(input)).toEqual(expected)
})

fcTest.prop([disjointChangeArb])('auto-rebase never expands the candidate write set', (change) => {
  expect(rebase(change).writeSet).toBeSubsetOf(change.candidate.writeSet)
})
```

- [ ] **Step 2: Reload every authoritative fence immediately before permit**

Read canonical revision/head, normalized entity hashes, token/component/resource roots, destination, policy, grant, protected scope, and dependency state through `CanonicalHeadPort`. Cached client/projector state cannot answer this check.

- [ ] **Step 3: Implement the only automatic rebase route**

Only proven disjoint-safe normative changes may rebase automatically. Produce a new candidate revision/base hash and route it through D1, D3 preview, and approval. Unchanged/permitted nonnormative change may retain the exact binding only if every bound hash remains identical.

- [ ] **Step 4: Implement explicit conflict state**

Overlap unsafe, semantic uncertainty, authority/policy change, and indeterminate dependency state emit typed conflict details and allowed resolution commands. No conflict route silently overwrites or drops live canonical changes.

- [ ] **Step 5: Verify and commit**

Run: `pnpm server:test -- frontier-decision/domain/concurrency frontier-decision/application/decision-commit-engine`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-decision apps/server/__tests__/features/frontier-decision
git -C .private/crystal-server commit -m "feat(design-agent): classify canonical concurrency"
```

**Completion criterion:** the final head check is authoritative and fail-closed; every rebase repeats full validation/preview/approval; unsafe or uncertain overlap becomes a user-visible conflict.

### Task D5: Atomic `WorkspaceDoc` Canonical Bundle

**Files:** workspace files listed above and their tests.

**Interfaces:**
- Consumes: `AuthorizedCommitV1` with exact approval and permit fences.
- Produces: one atomic canonical mutation plus durable `DesignAgentCommitReceiptV1`.

- [ ] **Step 1: Write failing atomicity/idempotency tests**

```ts
it('writes nodes, receipt, terminal audit, and enabled outbox in one Yjs transaction', async () => {
  const txCount = observeTransactions(workspace.ydoc)
  const result = await commitDesignAgentTransaction(validInput(workspace))
  expect(result.kind).toBe('COMMIT_PERSISTED')
  expect(txCount()).toBe(1)
  expect(readBundle(workspace, result.receipt.transactionId)).toMatchObject({ state: 'PERSISTED' })
})

it('returns the original receipt for the same idempotency key without a second mutation', async () => {
  expect(await commitTwice(sameAuthorizedInput())).toEqual({ canonicalMutations: 1, equalReceipts: true })
})
```

- [ ] **Step 2: Add the additive root and closed ledger schemas**

Add `DESIGN_AGENT_COMMITS = 'designAgentCommits'` to `KNOWN_ROOTS`, `WorkspaceRoots`, binding, seed/hydration tests, and the persisted workspace compatibility contract. Keep `CANDIDATE_COMMITS` unchanged for legacy F0 callers during migration.

```ts
export type DesignAgentCommitBundleV1 = Readonly<{
  schemaVersion: 1
  transactionId: string
  idempotencyKey: string
  runId: string
  intentRevision: number
  cancelEpoch: number
  baseRevision: string
  committedRevision: string
  patchHash: string
  inverseArtifactRef: ArtifactRefV1
  approvalHash: string
  permitHash: string
  actor: ActorRefV1
  audit: CanonicalAuditReceiptV1
  enabledOutbox: readonly OutboxObligationV1[]
  disabledObligations: readonly DisabledObligationV1[]
  persistedAt: string
}>
```

- [ ] **Step 3: Implement preflight outside and one transaction inside**

Resolve/validate the dependency-closed primitive patch, resource availability, destination, schema, inverse artifact, and bounded ledger payload before opening the transaction. Inside one outer `WorkspaceDoc`/Yjs transaction: compare canonical fences, reserve the unique transaction/idempotency key, apply nodes/resources, write the persisted receipt/audit/terminal fact, and insert enabled outbox obligations. Any exception restores the existing candidate ledger checkpoint and leaves no design-agent record or partial canonical node mutation.

- [ ] **Step 4: Extract proved legacy primitives under the one new writer**

Extract its existing resolve/materialize/apply primitives behind a non-exported prepared-commit seam. `commitDesignAgentTransaction` is the only v2 public mutation entry and always supplies/writes the full bundle. Existing legacy procedures may continue calling the old wrapper only until Plan 45's atomic route cutover; Plan 45 unmounts those procedures and removes `commitAcceptedCandidate` from the public workspace barrel, leaving no simultaneous alternate writer.

- [ ] **Step 5: Store large patch/inverse material by reference**

The Yjs bundle stores bounded hashes/metadata and owner-scoped artifact references. Tests reject inline artifacts over schema limits, mismatched content hashes, non-owner refs, unknown outbox kinds, and an enabled obligation without a durable outbox row.

- [ ] **Step 6: Prove cancel linearization and ambiguity lookup**

An expired cancel epoch before permit yields no transaction. After the transaction begins and permit is acquired, a late cancel cannot rewrite the authoritative result. `readDesignAgentCommitReceipt(transactionId | idempotencyKey)` is sufficient to distinguish persisted from absent after a lost server response.

- [ ] **Step 7: Verify and commit workspace changes**

Run: `pnpm workspace:test -- operations/candidate && pnpm workspace:check-types && pnpm --filter=@repo/workspace lint`

```bash
git add packages/workspace/src/doc packages/workspace/src/operations/candidate packages/workspace/__tests__/operations/candidate
git commit -m "feat(workspace): commit atomic design agent transactions"
```

**Completion criterion:** one Yjs transaction contains the document mutation plus complete bounded transaction/idempotency/audit/outbox truth; its one encoded update is the only payload eligible for the durable document-head CAS in Task D6A; retry cannot construct a different mutation under the same identity.

### Task D6: PostgreSQL, Object Storage, Outbox, and Recovery

**Files:** server platform/persistence/object-store adapters listed above and integration tests.

**Interfaces:**
- Consumes: run events, branch/checkpoint metadata, decision metadata, content-addressed artifacts, projection obligations.
- Produces: crash-safe replay and idempotent projection/outbox processing.

- [ ] **Step 1: Write real-container migration and restart tests**

Start disposable PostgreSQL, MinIO, and Redis containers. Tests must apply migrations twice, persist a run/event/checkpoint/artifact/reservation/provider-effect/outbox, destroy all application instances, recreate them, and replay/reconcile the same truth. An in-memory adapter passing this suite is impossible.

- [ ] **Step 2: Add concrete dependencies and closed environment parsing**

Add `pg`, `redis`, `@aws-sdk/client-s3`, and `@aws-sdk/s3-request-presigner`; add pinned PostgreSQL/MinIO/Redis Testcontainers packages as development dependencies. Parse `DATABASE_URL`, `REDIS_URL`, `DESIGN_ARTIFACT_BUCKET`, `DESIGN_ARTIFACT_REGION`, optional S3-compatible endpoint/path-style flags, credentials provider selection, size/time limits, and connection pool bounds. Production composition throws a named configuration error when required values or authenticated workspace persistence are absent.

- [ ] **Step 3: Implement idempotent migrations and database constraints**

`001_design_agent.sql` creates versioned tables for users/identities, hashed browser session/token families and revocation generations, OIDC login transactions, run heads/events, command receipts/ACKs, branch revisions/checkpoints, atomic work/budget/provider/worker reservations, lease/generation history, provider effect identities/frame journals/usage settlements, artifact owner metadata, decisions/approvals, transaction projections, and outbox obligations. Enforce unique provider subject, token hash/family rotation identity, `(run_id, sequence)`, `event_id`, command/idempotency/effect keys, content hash plus owner scope, one terminal event, approval hash, transaction ID, and outbox effect identity. Auth rotation, event/head, reservation/effect, and projection/outbox writes sharing one server fact use a database transaction.

- [ ] **Step 4: Implement content-addressed object storage**

Upload to a quarantine key, stream-hash and size-bound bytes, verify content type/schema, promote/copy to owner-scoped immutable digest key, then transactionally publish metadata. Reads require owner/run authorization and reverify metadata/digest; unreferenced quarantine objects are garbage-collected after a safe retention window.

- [ ] **Step 5: Implement durable store adapters and replay**

PostgreSQL adapters satisfy the same ports as memory test adapters: event CAS/ordered replay, branch MVCC/checkpoint recovery, atomic reservation/capacity leases, provider effect/frame/usage journal, decision/approval state, ACK watermark, and outbox leasing. Server restart replays M from ordered durable events, restores the last stable B/C checkpoint, reclaims expired worker leases by incrementing generation, and reconciles `DISPATCHED | UNKNOWN` provider effects without blindly redispatching them.

- [ ] **Step 6: Implement authoritative receipt projection**

`project-authoritative-receipts.ts` reads `WorkspaceDoc` design-agent receipts and idempotently repairs missing transaction/outbox projections, then appends one typed `AUTHORITATIVE_COMMIT_OBSERVED` fact through M's event-head CAS. It cannot create/upsert a terminal event or `RunOutcome`. M alone reduces that fact with the current obligation truth and invokes `resolveRunOutcome` idempotently; a duplicate receipt/fact returns the existing M terminal result. Projection truth may lag but cannot contradict or decide canonical persistence. If the workspace receipt says persisted, retries recover that truth even when the original server event was lost.

Crash tests stop after canonical document persistence but before M's terminal append. Recovery must project the transaction/outbox once, append the observed-commit fact once, and let M emit exactly one terminal outcome; replaying the same receipt cannot create a second fact or terminal event.

- [ ] **Step 7: Implement lease-based outbox processing**

Outbox claims have owner, generation, expiry, attempt/deadline, and effect identity. Crash before ACK replays the same effect identity; completion is idempotent. Profile-disabled Memory/bridge obligations are stored only as disabled settlements in the authoritative bundle and create no active outbox backlog.

Provider/work reservations use the same durable lease discipline but remain separate from post-commit outbox effects. Reconciliation consults the provider adapter's declared idempotency/status capability; without one, an in-flight unknown attempt is settled truthfully and never reissued under the same identity. Tests kill the process after reserve, dispatch, frame, checkpoint, usage, and completion boundaries.

- [ ] **Step 8: Verify real durability and commit**

Run: `pnpm server:test -- integration/design-agent && pnpm server:check-types && pnpm server:lint`

```bash
git -C .private/crystal-server add apps/server/src/platform apps/server/src/features/frontier-run/v2 apps/server/src/features/frontier-candidate apps/server/src/features/frontier-decision apps/server/__tests__/integration apps/server/package.json
git -C .private/crystal-server commit -m "feat(design-agent): persist runs and artifacts durably"
```

**Completion criterion:** a process/container restart preserves ordered run history, checkpoint recovery, content-addressed artifacts, approvals, transaction projections, and outbox effects; production cannot silently select a memory adapter.

### Task D6A: Durable Authoritative `WorkspaceDoc` and Browser Collaboration

**Files:** documents/realtime files listed above, PostgreSQL migration additions, server HTTP/WS composition, integration tests.

**Interfaces:**
- Consumes: authenticated raw client Yjs updates and prepared one-transaction design-agent updates.
- Produces: gap-free durable document sequence, recoverable authoritative WorkspaceDoc state, and authorized multi-instance browser sync.

- [ ] **Step 1: Write crash-boundary tests against real PostgreSQL, S3, and Redis**

Use real containers and two server application instances. Prove: load from snapshot plus op-log; concurrent raw edit vs agent commit CAS; crash before/after op-log append; reconnect from state vector/server sequence; cross-instance rebroadcast; compaction; duplicate command/update identity; and a committed design-agent receipt becoming visible in a browser-hydrated `WorkspaceDoc`. Kill all server processes between persistence and recovery assertions.

- [ ] **Step 2: Correct the runtime/store transaction seam before implementing it**

The existing skeleton lets `DocumentRuntimePort.applyCommand` pretend it already has a server sequence before `DocumentStorePort.append` assigns one. Replace that mismatch with a prepared mutation contract: the Yjs runtime clones/loads the current authoritative workspace at an expected head, applies `commitDesignAgentTransaction` exactly once, and returns one bounded encoded update plus receipt/inverse metadata without publishing it. The document store atomically compares the expected head, assigns the next sequence, records the opaque update/command/effect identity, and advances the document head. Only that successful PostgreSQL CAS is the durable linearization point.

```ts
export type PreparedDocumentMutationV1 = Readonly<{
  documentId: DocumentId
  commandId: CommandId
  expectedServerSeq: ServerSeq
  encodedWorkspaceTransaction: BinaryUpdate
  transactionId: string
  idempotencyKey: string
  receiptHash: string
  inverseArtifactRef: ArtifactRefV1
  enabledOutboxEffects: readonly OutboxObligationV1[]
}>
```

- [ ] **Step 3: Implement the Yjs/Workspace runtime with no second document copy**

Complete `document-yjs-runtime.adapter.ts` using `Y.Doc`/`WorkspaceDoc`. Keep one loaded authoritative runtime per document with generation and reference-counted lease. Preparing an agent command clones from the exact expected state, captures a state vector, applies the complete workspace bundle in one outer transaction, and encodes exactly the delta since that vector. After durable store CAS, apply the identical bytes to the live runtime and publish; on crash, reload applies the same persisted bytes. Raw edits and typed commands share the same per-document serialized CAS path.

Declare an exact protected-root registry containing `designAgentCommits` and all server authority/audit/outbox roots. For every raw browser update, apply bytes only to an isolated clone of the current authoritative document, reject unknown roots/incompatible root types, and compare canonical protected-root hashes plus Yjs changed-path evidence before/after. Any add/change/delete/tombstone or nested mutation under a protected root rejects the whole update; nothing reaches the live runtime, op-log, snapshot, or rebroadcast. Only the private typed `agentAction` capability path may produce an update touching those roots.

- [ ] **Step 4: Implement the PostgreSQL document head/op-log and S3 snapshot adapters**

`002_authoritative_documents.sql` adds document head, ordered update, command/effect identity, and snapshot metadata constraints. `appendPrepared` uses `SELECT ... FOR UPDATE` or equivalent atomic compare/update; in that same PostgreSQL transaction it records the transaction projection and enabled outbox effect identities extracted from the already-verified WorkspaceDoc bundle. Same command/idempotency returns the original sequence/update hash; different bytes under the same identity fail invariant checks. The op-log, not process memory, is authoritative. S3 snapshots are immutable, digest-verified compaction accelerators; deletion/compaction occurs only after snapshot metadata commits and trailing updates remain sufficient.

- [ ] **Step 5: Complete document use cases and design-agent command adapter**

Implement load, raw update, typed command, snapshot, version list, and migrations. Raw-update acceptance returns a named protected-root violation before append. `document-canonical-safety-state.adapter.ts` captures and refreshes M's safety-only start snapshot from this exact authority without exposing its content to model egress. `workspace-design-agent-commit.adapter.ts` submits one private-capability `agentAction`/prepared design-agent command through this authority instead of resolving the process-local `CandidateWorkspaceAuthorityRegistry`. The old registry/serialized lease remains test/legacy-only and production composition rejects it.

- [ ] **Step 6: Make realtime delegate to the same document runtime**

Replace the inert Hocuspocus skeleton with `document-runtime-sync-transport.adapter.ts`, delegating open/state-vector/diff/update/snapshot to the exact loaded document authority used by C. This prevents separate realtime and commit Y.Docs from diverging. The authenticated bootstrap returns document generation, verified snapshot/update digest, state vector, current gap-free `serverSequence`, and canonical `stateHash`; every accepted update/reconnect response carries the resulting sequence/hash. Complete the documents↔realtime bridge so accepted client updates persist before authorized rebroadcast. A client-reported state hash is only a comparison hint and never server authority.

- [ ] **Step 7: Implement production multi-instance room/presence/pubsub**

Use Redis for room leases/generations, ephemeral presence, and cross-instance update notifications. Persist document bytes only in PostgreSQL/S3, never Redis. Authenticate workspace membership before join/sync/update; bind connection actor on the server; apply size/rate/schema/invariant/protected-root guards; ignore awareness for canonical ACK/commit truth. Reconnect uses client state vector plus last server sequence and falls back to a full verified snapshot only when compaction requires it.

- [ ] **Step 8: Mount the real authenticated WebSocket route and recovery workers**

Register documents before realtime and frontier decision. Mount the existing realtime inbound route through the platform's WebSocket support, with shutdown draining updates/snapshots and lease expiry. Startup migrations/load and background compaction/reconciliation are explicit supervised workers; failure makes writes unavailable rather than falling back to local memory.

- [ ] **Step 9: Verify restart, convergence, and atomic visibility**

Run: `pnpm server:test -- integration/documents integration/realtime integration/design-agent && pnpm workspace:test -- operations/candidate && pnpm server:check-types && pnpm server:lint`

Required assertions: one encoded WorkspaceDoc transaction includes nodes+receipt+audit+outbox; successful document-head CAS is the commit permit linearization; lost response recovers the same receipt; two server instances/browser clients converge; later raw human edits survive restart and are visible to rollback. Attack fixtures attempt raw protected-root insert, nested update, delete, clear, tombstone, unknown-root creation, replay, and high-clock overwrite; every one leaves authoritative/live/op-log/snapshot state byte-identical.

- [ ] **Step 10: Commit the completed authority path**

```bash
git -C .private/crystal-server add apps/server/src/features/documents apps/server/src/features/realtime apps/server/src/features/frontier-decision apps/server/src/platform apps/server/__tests__ apps/server/package.json
git -C .private/crystal-server commit -m "feat(design-agent): persist and synchronize canonical workspaces"
```

**Completion criterion:** the exact same authoritative WorkspaceDoc state serves agent commits and browser collaboration; its one-transaction update is durably sequenced in PostgreSQL before publication; process/machine loss and multi-instance routing cannot lose, duplicate, or fork a canonical commit.

### Task D7: Commit Permit, Unknown-Outcome Reconciliation, and Circuit Breaker

**Files:** `commit-permit.ts`, `decision-commit-engine.ts`, `reconcile-commit.ts`, workspace commit adapter, existing frontier-run commit seams, tests.

**Interfaces:**
- Consumes: exact current approval, authoritative head classification, current intent/cancel fences.
- Produces: one persisted/rejected/unknown result and durable decision events.

- [ ] **Step 1: Write cancel-before/after-permit and lost-response tests**

```ts
it('cancels without mutation before permit', async () => expect(await raceCancel('BEFORE_PERMIT')).toMatchObject({ commits: 0 }))
it('reports the persisted receipt after cancel following permit', async () => expect(await raceCancel('AFTER_PERSIST')).toMatchObject({ kind: 'COMMIT_PERSISTED', commits: 1 }))
it('looks up the workspace receipt before retrying an unknown outcome', async () => expect(await loseCommitResponse()).toMatchObject({ commits: 1, retries: 0 }))
```

- [ ] **Step 2: Implement the permit CAS state machine**

Permit input binds run/intent/cancel epochs, candidate/base/head, patch/evaluation/preview/approval/read/dependency/policy/grant/destination/reversibility hashes, actor, expiry, transaction/idempotency IDs, and write-adapter circuit generation. Acquire it only after D4 reload and inside the authoritative commit boundary.

- [ ] **Step 3: Adapt existing commit primitives behind C**

Reuse `resolve-accepted-candidate-graph.ts`, candidate materialization, money/ledger, and workspace commit adapters where their invariants match. The old `accept-frontier-candidate` and `commit-frontier-candidate` procedures cannot remain an alternate product lifecycle; Plan 45 removes their normal route.

- [ ] **Step 4: Reconcile ambiguous results before retry**

On timeout/connection loss: read the workspace receipt by transaction/idempotency key; if persisted, project and return it; if definitively absent and permit can be reacquired with identical fences, retry the same effect identity; if the read is unavailable/indeterminate, remain `COMMIT_OUTCOME_UNKNOWN` and keep reconciling without issuing another canonical mutation.

- [ ] **Step 5: Trip and recover the write circuit breaker**

Repeated compiler-integrity, protected-scope, identity-laundering, ledger-corruption, or commit-invariant failures open the breaker. Open/half-open permits lookup, reconciliation, audit, and safe reads but denies domain writes. Recovery requires successful invariant probes and a new circuit generation; stale permits remain invalid.

- [ ] **Step 6: Export C coverage, verify, and commit**

Run: `pnpm server:test -- frontier-decision frontier-run/application/commit && pnpm server:check-types`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-decision apps/server/src/features/frontier-run apps/server/__tests__/features
git -C .private/crystal-server commit -m "feat(design-agent): reconcile canonical commit outcomes"
```

**Completion criterion:** exactly one effect identity can reach the canonical workspace transaction; every ambiguous response is reconciled against the workspace receipt before retry; cancel races follow the permit boundary exactly.

### Task D8: Three-Way Causal Rollback Through C

**Files:** workspace `causalInverse.ts`; all `frontier-rollback` files; C/M integration; tests.

**Interfaces:**
- Consumes: authoritative original transaction/inverse artifact, current canonical head, authenticated rollback command.
- Produces: rollback candidate plus `COMMITTED | PARTIAL_COMPENSATION | CONFLICT | IMPOSSIBLE | INDETERMINATE | ALREADY_REVERSED | DENIED` engine result.

- [ ] **Step 1: Write later-human-edit preservation properties**

```ts
fcTest.prop([committedPatchArb, laterHumanEditArb])(
  'causal inverse never removes a causally later human value',
  async (commit, humanEdit) => expect(await rollbackAfter(commit, humanEdit)).toPreserve(humanEdit),
)

it('does not delete history or reuse the original transaction id', async () => {
  const result = await rollback(originalReceipt)
  expect(result.transactionId).not.toBe(originalReceipt.transactionId)
  expect(history()).toContainEqual(originalReceipt)
})
```

- [ ] **Step 2: Implement three-way causal inverse**

Compare original base, original committed result, and current live head per entity/property/resource edge. Revert only effects still causally attributable to the original transaction; preserve later unrelated human/agent changes; surface overlapping semantic changes as partial/full conflict. Tombstones and identity mappings must be explicit, bounded, and hash-verified.

- [ ] **Step 3: Build a new rollback transaction candidate**

The result carries a new run/revision/transaction/idempotency identity, original transaction provenance, affected/preserved/conflicting sets, reversibility limits, and inverse-of-inverse artifact. No canonical change occurs during preparation.

- [ ] **Step 4: Route rollback through full C**

Run all applicable thirteen validators, materialize exact rollback preview/diff, require the configured approval/authority, reload concurrency, acquire a new permit, and commit through `commitDesignAgentTransaction`. A cancel, conflict, expired approval, or unknown outcome follows the same C semantics.

`IMPOSSIBLE` means a proved non-reversible transaction/resource/identity condition; `INDETERMINATE` means authoritative state or persistence cannot currently be classified. Neither is collapsed into generic failure or conflict. `PARTIAL_COMPENSATION` names the exact reverted, preserved, and unresolved sets and still represents a newly committed transaction.

- [ ] **Step 5: Wire RB into M and export coverage**

`REQUEST_ROLLBACK` routes to `RollbackEngine`; M remains the only terminal `RunOutcome` owner. Register every executable RB node/edge/loop and rollback passive contract against concrete tests; rollback must not be marked disabled by this profile.

- [ ] **Step 6: Verify and commit**

Run: `pnpm workspace:test -- causalInverse && pnpm server:test -- frontier-rollback frontier-decision && pnpm server:check-types`

```bash
git add packages/workspace/src/operations/candidate/causalInverse.ts packages/workspace/__tests__/operations/candidate/causalInverse.test.ts
git commit -m "feat(workspace): derive causal inverse transactions"
git -C .private/crystal-server add apps/server/src/features/frontier-rollback apps/server/src/features/frontier-decision apps/server/src/features/frontier-run/v2 apps/server/__tests__/features
git -C .private/crystal-server commit -m "feat(design-agent): execute validated causal rollback"
```

**Completion criterion:** rollback is an auditable new transaction, preserves later human edits, exposes uncertainty/conflicts, and passes through the identical validation/approval/concurrency/permit/commit boundary as forward changes.

### Task D8A: Privacy-Safe Tracing, Metrics, and Audit

**Files:** v2 observability files listed above, module integrations, focused tests.

- [ ] **Step 1: Write redaction and monotonic-classification attacks**

Generate events containing prompts, design payloads, model reasoning, secrets, PII-like values, signed URLs, and reference bytes; assert none enter logs/traces/metric labels. Prove a fact classified more restrictively cannot later be downgraded and that high-cardinality IDs appear only in traces/audit, never metric labels.

- [ ] **Step 2: Define one bounded telemetry vocabulary**

Trace run, revision, branch, WorkUnit, frame, patch, validator, approval, transaction, rollback step, and command using opaque IDs/hashes and causal links. Metrics cover heartbeat gaps, checkpoint cadence, late quarantine, cancel-to-stop, provider TTFT, tool validity, retries/exhaustion, actual/reserved cost, validation coverage/status, conflicts/rebases, commit latency/unknown outcomes, projection lag, outbox backlog, stale approvals, rollback conflicts, and circuit state.

- [ ] **Step 3: Implement source-side redaction and audit separation**

Callers pass typed safe fields, not arbitrary objects. `design-run-redaction.ts` rejects unknown fields and hashes/buckets bounded values where required. Security/authority/approval/commit/rollback receipts enter the append-only audit channel with owner access controls and retention; operational logs receive only safe diagnostics. Model text/tool payload/design bytes stay in owner-scoped artifact storage.

- [ ] **Step 4: Instrument every async boundary without becoming authority**

Instrument M/A/B/C/RB, provider/tool/compiler, checkpoints, persistence/recovery, realtime handoff, and outbox. Telemetry failure cannot advance state, authorize a write, or change the terminal result; required audit append is part of the authoritative bundle where the spec requires it.

- [ ] **Step 5: Verify and commit**

Run: `pnpm server:test -- frontier-run/v2/observability && pnpm server:check-types && pnpm server:lint`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2/observability apps/server/src/features/frontier-context apps/server/src/features/frontier-candidate apps/server/src/features/frontier-decision apps/server/src/features/frontier-rollback apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): add privacy-safe lifecycle telemetry"
```

**Completion criterion:** every required stage/boundary is measurable and causally traceable without copying user/design/model content into telemetry; observability can never become lifecycle or write authority.

### Task D9: Production Composition, Recovery Matrix, and Coverage Closure

**Files:** module files, `main/compose.ts`, configuration, recovery/coverage tests.

- [ ] **Step 1: Write production-composition failure tests**

Production composition must reject missing database, bucket, workspace persistence, authorization authority, validator, or reconciliation worker registrations. Test composition cannot accidentally inherit production credentials or network adapters.

- [ ] **Step 2: Register modules in dependency order**

Compose persistence/object storage, validator set, authorization/head/workspace ports, `frontier-decision`, `frontier-rollback`, then inject C/RB into `DesignRunCore`. No inbound route may call C/RB directly.

- [ ] **Step 3: Own startup, readiness, supervision, and shutdown explicitly**

`main/api.ts` opens PostgreSQL/Redis/object storage, acquires a migration lock, runs both migrations, verifies buckets/schema/authorization/document authority, restores active runs/documents, and starts supervised provider-effect reconciliation, authoritative-receipt projection, M observed-commit reduction/terminalization, outbox, quarantine GC, document snapshot/compaction, and stale-lease recovery workers before marking write readiness. `/health` remains liveness; add authenticated/ops readiness that is false while any mandatory authority is unavailable. Migration/startup failure prevents request acceptance.

`main/lifecycle.ts` owns worker abort signals and join handles. Shutdown first rejects new starts/writes, drains HTTP/SSE/WS intake, stops new lease claims, checkpoints/reconciles in-flight work within a deadline, expires unrecoverable leases without reusing their generation, flushes audit/events, then closes Redis/PostgreSQL/object clients. No background promise is started unawaited from a module registration.

- [ ] **Step 4: Execute the crash/recovery matrix**

Cover crash after provider completion/before checkpoint event, after checkpoint/before ACK, during validation, after approval/before permit, after permit/before response, after workspace persistence/before server projection/M terminalization, during outbox effect, and during rollback. The post-persistence crash case asserts exactly one `AUTHORITATIVE_COMMIT_OBSERVED` fact and one M-owned `RunOutcome` after repeated reconciliation. Every case resumes from durable truth without duplicate provider effects or canonical writes.

- [ ] **Step 5: Close C/RB/workspace coverage**

Export exact implementation registrations for all C and RB executable rows and passive contracts. Run `design-agent:coverage:through-plan44`; it must be complete for every exact Plan-42/43/44 delivery row. Complete mode may remain red only for the generated Plan-45 client delivery list—never for C, RB, durability, or workspace canonical semantics.

- [ ] **Step 6: Run plan verification**

```bash
pnpm workspace:test -- operations/candidate
pnpm workspace:check-types
pnpm server:test -- frontier-decision frontier-rollback integration/design-agent
pnpm server:test -- integration/documents integration/realtime
pnpm server:check-types
pnpm server:lint
pnpm server:build
pnpm design-agent:coverage:through-plan44
```

- [ ] **Step 7: Commit composition**

```bash
git -C .private/crystal-server add apps/server/src/main apps/server/src/config apps/server/src/features apps/server/src/platform apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): compose durable decision and rollback"
```

**Completion criterion:** production composition is durable and fail-closed, recovery exercises every commit boundary, and coverage reports zero missing C/RB/workspace registrations.

## Plan Verification

```bash
pnpm workspace:test -- operations/candidate
pnpm workspace:check-types
pnpm --filter=@repo/workspace lint
pnpm server:test -- frontier-decision frontier-rollback integration/design-agent integration/documents integration/realtime
pnpm server:check-types
pnpm server:lint
pnpm server:build
pnpm design-agent:coverage:through-plan44
```

Expected evidence includes: thirteen required validators exactly once; no required non-pass promoted; finite oracle-backed repair; exact approval tamper rejection; safe-rebase-only auto rebase; one atomic Yjs transaction; durable restart/replay; workspace-first ambiguous-outcome reconciliation; cancel-before/after-permit truth; and causal rollback preserving later human edits.

## Completion Criterion

An immutable CandidateSet can traverse validation, bounded repair, Pareto/user selection, preview, partial acceptance, exact approval, authoritative concurrency classification, one atomic canonical transaction, durable projection/recovery, and causal rollback. There is exactly one canonical mutation path; process loss cannot duplicate it; no unknown, stale authority, unsafe overlap, or advisory aesthetic signal is converted into permission to write.
