# Design Agent v0.2 Server M/A/B Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the complete greenfield request-evidence, orchestration, parallel candidate-generation, framed tool, draft-branch, checkpoint, and CandidateSet lifecycle behind `DesignRunCore`.

**Architecture:** Existing `frontier-run` becomes the sole M lifecycle owner through an additive v2 reducer and `DesignRunCore`. A remains a real request-evidence gate but uses a no-project-context adapter. A new deep `frontier-candidate` module owns strategy, direction contract, PlanGraph, reservations, workers, framed model operations, branch MVCC, checkpoints, retry, and portfolio convergence; existing planning/realization/authoring/portfolio code is consumed only through injected adapters.

**Tech Stack:** TypeScript, Zod, Awilix, oRPC SSE, Vitest, fast-check, existing frontier authoring/compiler/layout primitives, provider streaming adapters.

**Spec:** [`40-greenfield-no-context-implementation-design.md`](40-greenfield-no-context-implementation-design.md)

## Global Constraints

- Plan 42 catalog, profile projection, shared wire contract, and runtime interfaces are frozen dependencies.
- A performs request-local provenance/policy before returning `READY_WITH_GAPS`; selected existing content and existing-design modes return `AWAITING_CONTEXT_INPUT` with reason `NEEDS_CONTEXT`, which M maps to the public terminal `NEEDS_CONTEXT` outcome before provider dispatch.
- B returns only `CANDIDATES | AWAITING_SELECTION | PARTIAL_VALID | CONFLICT | ABSTAINED | FAILED`; it never approves, commits, or emits the final `RunOutcome`.
- M is the one terminal owner and owns `intentRevision`, `cancelEpoch`, durable command receipts, and event sequence.
- Up to three portfolio branches and four WorkUnits per branch are policy defaults, not hard-coded architecture limits.
- Every dispatch atomically reserves budget, footprint, branch, and worker capacity before provider egress.
- Stale lease/generation/intent/cancel/base results are quarantined and cannot publish a preview or ACK.
- Partial frames never mutate a draft. The compiler alone lowers a complete typed frame to dependency-closed primitive operations.
- A visible presence tick occurs every 750 ms while active; no presence tick can advance the replayable ACK cursor.
- Provider, compiler, render, source, worker, and persistence recovery are bounded by typed counters, deadlines, and explicit exhaustion outcomes.

---

## File Structure

### Module A — existing `frontier-context`

- Create `.private/crystal-server/apps/server/src/features/frontier-context/application/acquire-context.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-context/application/acquire-greenfield-context.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-context/domain/request-evidence.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-context/domain/ports/request-evidence-resolver.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-context/domain/ports/request-evidence-policy.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-context/adapters/outbound/no-project-context.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-context/frontier-context.module.ts`

### Module B — new deep `frontier-candidate`

- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/application/candidate-engine.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/strategy.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/direction-contract.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/plan-graph.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/scheduler.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/reservations.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/worker-context.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/worker-supervisor.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/model-frame-reducer.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/tool-protocol.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/draft-branch.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/checkpoint.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/retry-policy.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/egress-bundle.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/model-dispatch-permit.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/portfolio-convergence.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/provider-gateway.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/provider-effect-journal.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/draft-branch-store.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/compiler.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/renderer-validator.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/reservation.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/domain/ports/provider-egress-authority.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/frontier-authoring-compiler.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/frontier-planning.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/anthropic-provider-gateway.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/openai-provider-gateway.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/adapters/outbound/memory-draft-branch-store.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-candidate/frontier-candidate.module.ts`

### Module M — additive v2 inside existing `frontier-run`

- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/application/design-run-core.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/application/normalize-run-intent.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/application/capture-commit-precondition.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/run-intent.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/intent-revision.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/commit-precondition-snapshot.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/events.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/reduce-design-run.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/command-router.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/terminal-authority.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/presence-scheduler.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/ports/context-engine.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/ports/candidate-engine.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/ports/decision-engine.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/ports/authorization-authority.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/ports/canonical-safety-state.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/adapters/inbound/frontier-run-v2.http.ts`
- Modify `.private/crystal-server/apps/server/src/features/frontier-run/frontier-run.module.ts`
- Modify `.private/crystal-server/apps/server/src/features/frontier-run/adapters/inbound/frontier-run.http.ts`
- Modify `.private/crystal-server/apps/server/src/main/compose.ts`

Tests mirror each source directory under `.private/crystal-server/apps/server/__tests__/features/{frontier-context,frontier-candidate,frontier-run/v2}/`.

## Stable Interfaces Produced

```ts
export interface ContextEnginePort {
  acquire(input: RequestEvidenceInputV1): Promise<ContextResultV1>
}

export interface CanonicalSafetyStatePort {
  capture(input: CaptureCommitPreconditionV1): Promise<CommitPreconditionSnapshotRefV1>
  refresh(input: RefreshCommitPreconditionV1): Promise<CommitPreconditionRefreshV1>
}

export interface CandidateEnginePort {
  generate(input: CandidateRequestV1): AsyncIterable<CandidateEngineEventV1>
}

export interface CandidateRepairPort {
  repair(input: CandidateRepairRequestV1): AsyncIterable<CandidateRepairEventV1>
}

export interface ProviderGatewayPort {
  dispatch(input: ProviderDispatchV1 & { permit: ModelDispatchPermitV1 }, signal: AbortSignal): AsyncIterable<ProviderFrameEventV1>
}

export interface ProviderEffectJournalPort {
  reserve(input: ReserveProviderEffectV1): Promise<ProviderEffectLeaseV1>
  markDispatched(input: MarkProviderEffectDispatchedV1): Promise<void>
  appendFrame(input: AppendProviderFrameV1): Promise<void>
  settle(input: SettleProviderEffectV1): Promise<void>
  reconcile(effectId: string): Promise<ProviderEffectStateV1>
}

export type WorkerContextV1 = Readonly<{
  dispatch: WorkDispatchV1
  intentRef: ArtifactRefV1
  directionContractRef: ArtifactRefV1
  dependencyCheckpointRefs: readonly ArtifactRefV1[]
  branchGrammarRef: ArtifactRefV1
  allowedReadSet: readonly string[]
  allowedWriteSet: readonly string[]
  allowedTools: readonly ['apply_design_patch']
}>

export interface DraftBranchStorePort {
  create(input: CreateDraftBranchV1): Promise<DraftBranchSnapshotV1>
  compareAndApply(input: CompareAndApplyPatchV1): Promise<DraftApplyResultV1>
  checkpoint(input: CreateCheckpointV1): Promise<CheckpointRefV1>
  restore(input: RestoreCheckpointV1): Promise<DraftBranchSnapshotV1>
}
```

### Task B1: Request Evidence Gate and No-Project Context Adapter

**Files:** Module A files listed above plus focused tests.

**Interfaces:**
- Consumes: `RunRequestV1`, M-owned `CommitPreconditionSnapshotRefV1`, request-scoped artifact access, policy authority.
- Produces: all five `ContextResultV1` variants and `NoProjectContextBundleV1`.

- [ ] **Step 1: Write profile and early-stop tests**

```ts
it('returns READY_WITH_GAPS only after request evidence is policy-bound', async () => {
  await expect(engine.acquire(greenfieldRequest())).resolves.toMatchObject({
    kind: 'READY_WITH_GAPS',
    profileId: 'GREENFIELD_NO_CONTEXT',
    existingDesignSystem: 'NO_EXISTING_DS',
    allowedChangeModes: ['GREENFIELD'],
  })
  expect(policy.calls).toHaveLength(1)
})

it.each(['EXTEND', 'LOCAL_EDIT', 'REPAIR', 'REDESIGN', 'MIGRATE'])(
  'returns NEEDS_CONTEXT for %s before provider dispatch',
  async (mode) => expect(await acquire(mode)).toMatchObject({ kind: 'AWAITING_CONTEXT_INPUT', reason: 'NEEDS_CONTEXT' }),
)

it('captures safety state on the server and never accepts a browser precondition ref', async () => {
  const result = await start(greenfieldRequest())
  expect(safetyState.capture).toHaveBeenCalledOnce()
  expect(result.commitPreconditionRef).toEqual(expectServerOwnedArtifactRef())
})
```

- [ ] **Step 2: Capture the minimum canonical safety snapshot before A**

M calls `CanonicalSafetyStatePort.capture` after authentication/request validation and before A/B/provider dispatch. The port derives document/destination identity, authoritative base/head version, stable destination IDs, occupancy needed only for non-overlapping placement, authorization/protected-scope fences, concurrent-edit/read-write prerequisites, and commit preconditions. It writes a bounded owner-scoped artifact classified `SAFETY_ONLY` and returns its hash-bound reference. The request schema has no `commitPreconditionRef`; the browser cannot supply or override it.

The safety artifact is never placed in direction/planner/worker model context. M passes only its base/profile hash fences and a deterministic placement authority to compiler/scheduler code. `CANONICAL_DEPENDENCY_CHANGED`, observed head change, and pre-commit D4 reload call `refresh`; changed safety state invalidates stale worker/checkpoint/approval fences and routes to replan/rebase/conflict without becoming creative context.

- [ ] **Step 3: Implement strict request-evidence records**

```ts
export type RequestEvidenceRecordV1 = Readonly<{
  evidenceId: string
  requestId: string
  kind: 'PROMPT' | 'CONSTRAINT' | 'ATTACHMENT' | 'REFERENCE'
  provenance: ProvenanceBindingV1
  allowedUse: 'DIRECTION' | 'ELEMENT_TREATMENT' | 'EXACT_REPRODUCTION'
  contentHash: string
  providerEgress: 'ALLOWED' | 'REDACTED' | 'DENIED'
}>
```

Resolve only IDs present in the current request. Missing required bytes returns `AWAITING_CONTEXT_INPUT`; policy denial returns `BLOCKED`; ambiguous rights returns `ABSTAINED`; no project lookup port exists in this adapter.

- [ ] **Step 4: Implement the typed greenfield bundle**

```ts
export async function acquireGreenfieldContext(input: RequestEvidenceInputV1): Promise<ContextResultV1> {
  const evidence = await resolveAndAuthorizeRequestEvidence(input)
  if (evidence.kind !== 'READY') return evidence
  return Object.freeze({
    kind: 'READY_WITH_GAPS',
    profileId: 'GREENFIELD_NO_CONTEXT',
    existingDesignSystem: 'NO_EXISTING_DS',
    requestEvidenceRef: evidence.artifactRef,
    commitPreconditionRef: input.serverCommitPreconditionRef,
    allowedChangeModes: ['GREENFIELD'] as const,
    unavailableCapabilities: ['PROJECT_RETRIEVAL', 'FORMAL_DS_INDEX', 'LATENT_DS', 'PROJECT_MEMORY'] as const,
  })
}
```

- [ ] **Step 5: Register A and export coverage registrations**

Map every retained executable A node/edge to `createContextEngine`/`acquireGreenfieldContext` and the exact A property-test IDs. Map project-context rows to their generated `DISABLED_BY_PROFILE` rule; register no handler for them.

- [ ] **Step 6: Verify A and safety-state separation**

Run: `pnpm server:test -- frontier-context && pnpm server:check-types`

Expected: PASS for prompt-only, explicit reference, exact-reproduction policy, missing attachment, denial, selection, every non-greenfield mode, zero provider calls on non-ready results, server-only safety capture, provider-egress exclusion, and refresh fencing.

- [ ] **Step 7: Commit A**

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-context apps/server/src/features/frontier-run/v2 apps/server/__tests__/features/frontier-context apps/server/__tests__/features/frontier-run/v2
git -C .private/crystal-server commit -m "feat(design-agent): add greenfield request evidence gate"
```

**Completion criterion:** M owns a server-derived safety-only precondition artifact before A/B, A preserves all five result variants and emits `READY_WITH_GAPS` only through the explicit no-DS seed, and tests prove safety state cannot enter creative/provider context or be supplied by the browser.

### Task B2: Intent, Strategy, Direction Contract, and PlanGraph

**Files:** M intent files, `strategy.ts`, `direction-contract.ts`, `plan-graph.ts`, planning adapter, tests.

**Interfaces:**
- Consumes: strict request and authorized request evidence.
- Produces: `GenerationStrategyV1`, `DirectionContractV1[]`, validated acyclic `PlanGraphV1`.

- [ ] **Step 1: Write strategy and graph property tests**

```ts
fcTest.prop([runIntentArb])('every generated PlanGraph is acyclic and dependency-closed', (intent) => {
  const graph = buildPlanGraph(intent, chooseGenerationStrategy(intent))
  expect(validatePlanGraph(graph)).toEqual({ ok: true })
})

it.each(['DIRECT', 'HIERARCHICAL', 'PORTFOLIO', 'TARGETED_REPAIR', 'ASK', 'ABSTAIN'])(
  'has an explicit strategy result for %s',
  (strategy) => expect(strategyTable()).toContain(strategy),
)

it('never upgrades inferred inspiration into exact reproduction', async () => {
  expect(await normalizeRunIntent(requestSaying('inspired by this reference'))).toMatchObject({
    referenceUses: [{ use: 'DIRECTION', source: 'EXPLICIT' }],
  })
})

it('reaches TARGETED_REPAIR only from a validator repair directive', () => {
  expect(chooseGenerationStrategy(validValidatorRepairInput())).toMatchObject({ kind: 'TARGETED_REPAIR' })
  expect(chooseGenerationStrategy(nonGreenfieldInitialInput())).not.toMatchObject({ kind: 'TARGETED_REPAIR' })
})
```

- [ ] **Step 2: Implement provenance-bearing intent normalization**

`normalizeRunIntent` turns prompt, explicit constraints, evidence-use bindings, destination, selected entities/gestures, and product capabilities into a frozen `RunIntentV1`. Every field is marked `EXPLICIT | INFERRED | DEFAULTED` with source evidence and confidence. Explicit constraints dominate inference; conflicting explicit facts return `ASK`; materially missing facts return `ASK` only when no safe reversible default exists. Existing-design targeting remains visible for A/M's `NEEDS_CONTEXT` route. Exact reproduction can only be `EXPLICIT` with its policy-purpose binding.

The intent covers deliverable type, platform/form factor, information/content requirements, interaction states (without motion), responsive targets, brand/tone direction, required/protected constraints, taste openness, diversity need, destination, and success criteria. Steering creates a new immutable intent revision with a semantic compatibility diff; it never mutates the prior revision.

- [ ] **Step 3: Implement explainable strategy selection**

```ts
export function chooseGenerationStrategy(input: StrategyInputV1): GenerationStrategyV1 {
  if (input.kind === 'VALIDATOR_REPAIR') return { kind: 'TARGETED_REPAIR', directive: input.directive }
  if (input.requiredInformationMissing) return { kind: 'ASK', reasons: input.missingReasons }
  if (input.policyBlocksGeneration) return { kind: 'ABSTAIN', reasons: input.blockingReasons }
  if (input.mode !== 'GREENFIELD') return { kind: 'ABSTAIN', reasons: ['NEEDS_CONTEXT_GATE_NOT_SATISFIED'] }
  if (input.requestedDiversity !== 'NONE' || input.tasteUncertainty === 'OPEN') return { kind: 'PORTFOLIO', branchCount: branchCount(input) }
  return input.complexity === 'SIMPLE' ? { kind: 'DIRECT' } : { kind: 'HIERARCHICAL' }
}
```

- [ ] **Step 4: Implement the direction-quality contract**

`DirectionContractV1` requires hierarchy, layout model, density, typography roles, color roles, spacing/radius/elevation scales, component grammar, content constraints, required states, responsive targets, named differentiation axes, reference observations, and protected constraints. A portfolio branch with only color/radius differences fails `validateDirectionDifferentiation`.

- [ ] **Step 5: Implement immutable PlanGraph construction**

```ts
export type WorkUnitV1 = Readonly<{
  workUnitId: string
  kind: 'SHELL' | 'REGION' | 'COMPONENT' | 'CONTENT' | 'VALIDATION_GROUP'
  dependencyIds: readonly string[]
  predictedReadSet: readonly string[]
  predictedWriteSet: readonly string[]
  atomicGroupId: string
  budget: WorkUnitBudgetV1
}>
```

Validation rejects cycles, missing dependencies, duplicate IDs, empty atomic groups, write-set overlap without ordering, unbounded budgets, and a child that can release before all dependency groups are previewable.

- [ ] **Step 6: Adapt existing planning without inheriting its 2–4 direction limit**

Use `DirectionPlannerPort` behind `frontier-planning.adapter.ts`, but route its provider request through the same B reservation→egress bundle→permit→`ProviderGatewayPort` dispatch path as authoring workers. It may reuse the existing direction prompt/parser implementation only after removing its direct provider invocation. Parse output into the new 1–5 `DirectionContractV1[]`; do not reuse legacy `DirectionSetSchema` as the v2 boundary.

- [ ] **Step 7: Verify and commit**

Run: `pnpm server:test -- frontier-run/v2/domain/run-intent frontier-candidate/domain/strategy frontier-candidate/domain/plan-graph frontier-planning`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2 apps/server/src/features/frontier-candidate apps/server/__tests__/features/frontier-run/v2 apps/server/__tests__/features/frontier-candidate
git -C .private/crystal-server commit -m "feat(design-agent): add strategy and plan graph"
```

**Completion criterion:** every intent fact has provenance, material ambiguity asks or abstains, exact reproduction is never inferred, every strategy is reachable through named evidence, every accepted graph is acyclic/dependency-closed, and portfolio directions differ on meaningful declared axes.

### Task B3: Atomic Reservations and Dependency-Ready Scheduler

**Files:** `scheduler.ts`, `reservations.ts`, `worker-context.ts`, `worker-supervisor.ts`, `reservation.port.ts`, tests.

**Interfaces:**
- Consumes: `PlanGraphV1`, branch state, cost ledger, worker/provider capacity.
- Produces: leased `WorkDispatchV1` or typed wait/replan/split/exhausted decision.

- [ ] **Step 1: Write concurrency and lease property tests**

```ts
fcTest.prop([planGraphArb])('never dispatches overlapping write sets concurrently', (graph) => {
  const dispatches = scheduleAll(graph)
  expect(overlappingInFlightPairs(dispatches)).toEqual([])
})

it('rejects an ACK from an expired lease generation', async () => {
  await expect(scheduler.acceptWorkerResult(staleResult())).resolves.toMatchObject({ kind: 'QUARANTINED' })
})
```

- [ ] **Step 2: Implement one atomic reservation record**

```ts
export type WorkReservationV1 = Readonly<{
  reservationId: string
  runId: string
  branchId: string
  workUnitId: string
  leaseEpoch: number
  generation: number
  footprintHash: string
  budgetReservationId: string
  providerSlotId: string
  workerSlotId: string
  expiresAt: string
}>
```

Reservation succeeds as one compare-and-set or releases every partial resource. Reclaim increments both lease epoch and delivery generation.

The production `ReservationPort` and `ProviderEffectJournalPort` arrive in Plan 44. Memory implementations are test-only and the server cannot compose them in production.

- [ ] **Step 3: Implement readiness and collision decisions**

`selectDependencyReadyWork` admits only units whose dependencies are `CHECKPOINTED | PREVIEWABLE`, whose predicted footprint is disjoint from in-flight work, and whose run/intent/cancel/base/profile fences are current. Collision returns `SERIALIZE | SPLIT | REPLAN`; it never guesses ordering.

- [ ] **Step 4: Enforce policy concurrency**

Defaults are `maxBranches=3`, `maxUnitsPerBranch=4`. Tests inject other positive limits to prove architecture is not hard-coded. Backpressure leaves ready units queued and emits truthful scope/stage presence.

- [ ] **Step 5: Build isolated typed subagent contexts**

Each dispatched WorkUnit is an isolated bounded subagent invocation. `buildWorkerContext` includes only the immutable intent/direction references, dependency-complete checkpoints, the branch's provisional design grammar/tokens/components, exact read/write footprint, tool allowlist, budget/deadline, and run/intent/cancel/base/profile/lease/generation fences. Workers communicate results only through framed tool artifacts and checkpoint references; natural-language worker conclusions never mutate shared state. They cannot approve, commit, broaden scope, spawn unbudgeted work, or read another branch's private draft.

`WorkerSupervisor` owns start/abort/lease renewal/crash restore and a bounded child count. Independent branch/WorkUnit subagents run concurrently; conflicting units remain serialized/split/replanned by the coordinator. Tests prove a worker cannot escape its footprint or smuggle an unregistered dependency/temporary identity.

- [ ] **Step 6: Mint one evidence/policy-bound model dispatch permit**

After the atomic work/budget/provider/effect reservation, build an `EgressBundleV1` containing only request-local evidence whose policy result permits this exact purpose/provider, with required redactions and content hashes. `ProviderEgressAuthorityPort.authorize` mints a single-use `ModelDispatchPermitV1` bound to run/intent/cancel/profile/base, branch/WorkUnit, provider/model/capability version, effect identity, prompt/tool-schema/egress-bundle hashes, budget ceiling, expiry, and reservation lease/generation. Safety-only commit preconditions and excluded project context cannot appear in the bundle.

All provider calls—including intent enrichment, direction planning, authoring, and eligible repair—must go through this seam. Static architecture tests reject direct LLM/provider imports from planning/candidate use cases outside gateway adapters.

- [ ] **Step 7: Adapt the existing frontier-run money ledger**

Wrap `reserveOnLedger`, `settleOnLedger`, `moveReservationToUnknown`, and `reconcileUnknownOnLedger` behind `ReservationPort`. Every provider result settles measured usage; unknown settlement blocks reuse until reconciliation.

- [ ] **Step 8: Verify and commit**

Run: `pnpm server:test -- frontier-candidate/domain/scheduler frontier-run/domain/ledger`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-candidate
git -C .private/crystal-server commit -m "feat(design-agent): schedule parallel leased work"
```

**Completion criterion:** dependency-ready disjoint subagents run concurrently within injected limits and minimal typed contexts; every provider egress has one post-reservation policy-bound permit; conflicting work serializes/splits/replans; no worker can broaden authority; stale leases cannot dispatch, write, ACK, or publish.

### Task B4: Framed `apply_design_patch` Protocol and Compiler

**Files:** `model-frame-reducer.ts`, `tool-protocol.ts`, compiler adapter, tests.

**Interfaces:**
- Consumes: incremental provider frame events.
- Produces: exactly one `ACCEPTED | BUFFERED | QUARANTINED | RETRYABLE | REPLAN_REQUIRED | FAILED` result per completed frame.

- [ ] **Step 1: Write parser fuzz and partial-frame tests**

```ts
fcTest.prop([providerChunkSequenceArb])('never applies before one complete validated frame', (chunks) => {
  const outputs = reduceChunks(chunks)
  expect(outputs.filter(isDraftMutation)).toHaveLength(chunksFormOneValidFrame(chunks) ? 1 : 0)
})
```

- [ ] **Step 2: Implement the strict frame envelope**

```ts
export const ApplyDesignPatchArgsSchema = z.object({
  schemaVersion: z.literal(1),
  runId: IdSchema,
  intentRevision: SafeEpochSchema,
  cancelEpoch: SafeEpochSchema,
  frameId: IdSchema,
  operationId: IdSchema,
  baseHash: Sha256Schema,
  profileHash: Sha256Schema,
  branchId: IdSchema,
  temporaryIdNamespace: IdSchema,
  preconditions: z.array(PatchPreconditionSchema).max(1_024),
  dependencies: z.array(IdSchema).max(1_024),
  operation: SemanticDesignOperationSchema,
}).strict()
```

`SemanticDesignOperationSchema` is the exact union `InsertSubtree | SetProps | Move | Bind | Replace | Remove`. Only subtree members accept the constrained JSX-like DSL string.

- [ ] **Step 3: Parse constrained JSX-like subtrees to a typed AST**

Allow only declared design tags, literal/typed expression values, stable temporary IDs, child arrays, and bounded depth/count/bytes. Reject spread, arbitrary JavaScript, imports, functions, member access, event handlers, unknown props, duplicate IDs, and external side effects.

- [ ] **Step 4: Compile through existing authoring primitives**

`createFrontierAuthoringCompilerAdapter` converts the typed AST into `DesignProgramV1`, calls `compileDesignProgram`, and returns primitive operations plus read/write/touched sets, dependency groups, source map, diagnostics, and blast radius. Compile output is deep-frozen and hash-bound to frame/base/profile/branch.

- [ ] **Step 5: Implement reassembly/quarantine bounds**

One `(runId, branchId, frameId)` buffer has byte, chunk, time, and reorder limits. Duplicate identical chunks are idempotent; changed payload under the same identity is `FAILED`; stale fences are `QUARANTINED`; incomplete exhaustion is `RETRYABLE`; a valid but obsolete plan is `REPLAN_REQUIRED`.

- [ ] **Step 6: Verify and commit**

Run: `pnpm server:test -- frontier-candidate/domain/model-frame-reducer frontier-candidate/domain/tool-protocol frontier-authoring/compiler`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-candidate
git -C .private/crystal-server commit -m "feat(design-agent): compile framed design patches"
```

**Completion criterion:** arbitrary chunking cannot cause partial mutation; every complete frame has one typed result; only the compiler creates primitive candidate operations.

### Task B5: DraftBranch MVCC, Group Validation, and Semantic Checkpoints

**Files:** `draft-branch.ts`, `checkpoint.ts`, branch-store adapter, tests.

**Interfaces:**
- Consumes: compiled patch, branch expected version, atomic group.
- Produces: versioned draft snapshot, validation result, durable checkpoint artifact.

- [ ] **Step 1: Write CAS, atomicity, and checkpoint tests**

```ts
it('applies a dependency group atomically at one expected branch version', async () => {
  const result = await store.compareAndApply(groupAtVersion(4))
  expect(result).toMatchObject({ kind: 'APPLIED', previousVersion: 4, version: 5 })
})

it('keeps the last stable checkpoint when newer validation fails', async () => {
  expect(await runFailingSecondGroup()).toMatchObject({ lastStableVersion: 1, currentVersion: 1 })
})
```

- [ ] **Step 2: Implement branch CAS and idempotency**

`compareAndApply` checks branch/base/profile/intent/cancel/lease/generation hashes, operation idempotency, and expected branch version. It applies an entire dependency group to an isolated workspace candidate or applies nothing.

- [ ] **Step 3: Run required group validation before release**

Use injected compiler integrity, materialization, geometry, protected scope, dependency closure, and render validators. Only all-required `PASS` marks the group `PREVIEWABLE`; unknown/error/timeout rolls the branch back to its previous stable version and enters typed recovery.

- [ ] **Step 4: Persist a content-addressed checkpoint**

Construct and validate the shared `SemanticCheckpointManifestV1` frozen in Plan 42; do not define a narrower B-local checkpoint type. In addition to artifact/root/dependency/validation hashes, every manifest carries the complete `RunEventFencesSchema` identity: run epoch, numeric and immutable intent revision ID/hash, cancel epoch, base document version/hash, context/profile hash, policy version/hash, branch version, and lease generation. The checkpoint event and fetched manifest must agree byte-for-byte on that fence bundle.

- [ ] **Step 5: Prove restore and stale-worker denial**

Crash recovery restores only the last stable checkpoint, increments lease/delivery generation, and requeues unfinished WorkUnits. Results from the old generation are quarantined.

- [ ] **Step 6: Verify and commit**

Run: `pnpm server:test -- frontier-candidate/domain/draft-branch frontier-candidate/domain/checkpoint`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-candidate
git -C .private/crystal-server commit -m "feat(design-agent): add isolated draft checkpoints"
```

**Completion criterion:** branch mutation is atomic/idempotent/CAS-bound; dependency release follows required validation; every published checkpoint can be restored exactly.

### Task B6: Streaming Provider Workers, Retry, and Control Fences

**Files:** provider port/adapters, `retry-policy.ts`, candidate engine tests.

**Interfaces:**
- Consumes: leased WorkDispatch, server provider policy, command/control epochs.
- Produces: provider frames, usage truth, typed retry/fallback/exhaustion.

- [ ] **Step 1: Write provider conformance tests**

Use one shared adapter suite against scripted Anthropic/OpenAI transports. It proves first event, incremental tool arguments, abort propagation, usage settlement, malformed frame, rate limit, authentication failure, transient disconnect, and late result behavior.

- [ ] **Step 2: Implement server-owned provider selection**

The client supplies no model. `ProviderPolicyV1` selects an allowed provider/model from latency priority, capability requirements, tenant policy, budget, and current circuit state. It records exact provider/model/version in usage/provenance.

- [ ] **Step 3: Implement `ProviderGatewayPort` adapters**

Each adapter maps provider-native streaming events to `TEXT_DELTA | TOOL_ARGUMENT_DELTA | TOOL_CALL_COMPLETE | USAGE | TERMINAL | ERROR`, binds an `AbortSignal`, enforces the egress permit and tool allowlist, and never exposes provider-native objects past the seam. Before network egress, B reserves a stable effect identity in `ProviderEffectJournalPort`, marks dispatch, and durably appends bounded frame/tool/checkpoint progress. Completion/usage settles that same identity.

- [ ] **Step 4: Implement bounded retry ownership**

```ts
export function decideRecovery(failure: FailureClassV1, budget: RetryBudgetV1): RecoveryDecisionV1 {
  if (budget.deadlineExceeded) return { kind: 'EXHAUSTED', result: exhaustionResult(failure) }
  if (failure.kind === 'AUTH' || failure.kind === 'POLICY' || failure.kind === 'COMPILER_INTEGRITY') return { kind: 'FAIL', result: terminalFor(failure) }
  if (failure.kind === 'STALE_PLAN') return { kind: 'REPLAN', nextAttempt: budget.attempt + 1 }
  if (failure.kind === 'FOOTPRINT_COLLISION') return { kind: 'SPLIT_OR_SERIALIZE', nextAttempt: budget.attempt + 1 }
  return budget.providerAttemptsRemaining > 0 ? { kind: 'RETRY_SAME_EFFECT', nextAttempt: budget.attempt + 1 } : { kind: 'FALLBACK_OR_EXHAUST', result: exhaustionResult(failure) }
}
```

A process restart never blindly redispatches an effect in `DISPATCHED | UNKNOWN`. Reconcile it through a provider capability only when that provider offers a verified idempotency/status contract; otherwise settle the attempt as unknown/exhausted and preserve any stable checkpoint. A separately authorized retry is a new attempt/effect identity and is never triggered by browser reconnect.

- [ ] **Step 5: Fence every worker control transition**

Pause starts no new dispatch. Cancel increments `cancelEpoch` before worker notification. Steer creates a new intent revision, retains compatible stable checkpoints, and quarantines incompatible old results. Take-over waits for a verified durable checkpoint. Reconnect never creates new provider work.

- [ ] **Step 6: Verify and commit**

Run: `pnpm server:test -- frontier-candidate/adapters frontier-candidate/domain/retry-policy frontier-candidate/application/candidate-engine`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-candidate apps/server/package.json
git -C .private/crystal-server commit -m "feat(design-agent): stream provider tool workers"
```

**Completion criterion:** at least two production provider adapters satisfy one conformance suite; all retries preserve effect identity and budgets; pause/steer/cancel/reconnect/take-over fence workers correctly.

### Task B7: Candidate Engine and Portfolio Convergence

**Files:** `candidate-engine.ts`, `portfolio-convergence.ts`, module registration, tests.

**Interfaces:**
- Consumes: A bundle, intent, strategy, injected planner/scheduler/provider/compiler/branch/renderer/reservation seams.
- Produces: frozen `CandidateSetResultV1` and checkpoint events.

- [ ] **Step 1: Write zero/one/many and freeze tests**

```ts
it.each([
  [0, 'FAILED'],
  [1, 'CANDIDATES'],
  [3, 'AWAITING_SELECTION'],
] as const)('maps %i eligible branches to %s', async (count, kind) => {
  expect(await converge(eligibleBranches(count))).toMatchObject({ kind })
})
```

- [ ] **Step 2: Implement event-driven branch execution**

`createCandidateEngine.generate` chooses strategy, builds directions/graphs, reserves branches, dispatches ready work, consumes control and worker events through one race loop, emits presence/checkpoints immediately, and freezes only after cleanup/settlement completes.

`CandidateRepairPort.repair` enters the same scheduler/provider-permit/compiler/DraftBranch machinery with `kind: VALIDATOR_REPAIR`, an immutable parent candidate, exact failed construct/diagnostic oracle, bounded repair scope, and attempt/deadline/cost fences. It cannot target canonical/existing project content. It emits a new child candidate revision/event stream to C and never validates, approves, or commits it itself.

- [ ] **Step 3: Implement meaningful portfolio convergence**

Use `resolvePresentationDiversity` and `orderPortfolioForPresentation` for distance/order only. Do not reuse scalar `qualifyForDisplay` as a hidden decision oracle. Zero differentiated eligible branches yields typed failure/partial truth; one bypasses fake selection; many emit a frozen candidate summary and wait for selection.

- [ ] **Step 4: Enforce CandidateSet immutability and no commit authority**

Candidate artifacts, evaluation-ready refs, source maps, direction axes, branch/checkpoint hashes, cost/usage, and provenance are deep-frozen. The module imports no canonical commit port and has no `RunOutcome` constructor.

- [ ] **Step 5: Export B coverage registrations**

Map every executable B node/edge/loop/passive contract to exact Candidate Engine symbols and B scenario/property test IDs. All required joins, complete fences, reservation/reassembly/retry/recovery loops, and six result routes must resolve.

- [ ] **Step 6: Verify and commit**

Run: `pnpm server:test -- frontier-candidate && pnpm server:check-types`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-candidate apps/server/__tests__/features/frontier-candidate
git -C .private/crystal-server commit -m "feat(design-agent): freeze candidate portfolios"
```

**Completion criterion:** B can produce stable greenfield CandidateSets with real parallelism and checkpoints, handles zero/one/many truthfully, and has no route to canonical mutation or final terminal ownership.

### Task B8: M Reducer, Commands, Presence, and Terminal Authority

**Files:** v2 M domain files and tests.

**Interfaces:**
- Consumes: A/B/C/RB events and commands.
- Produces: `RunSnapshotV1`, legal effects, exactly one `RunOutcomeV1`.

- [ ] **Step 1: Write reducer transition and terminal property tests**

```ts
fcTest.prop([legalRunTraceArb])('emits at most one terminal RunOutcome', (events) => {
  expect(events.map(reduceDesignRun).filter(hasTerminalOutcome)).toHaveLengthLessThanOrEqual(1)
})

it('increments cancel epoch before emitting worker cancellation', () => {
  expect(routeRunCommand(runningSnapshot(), cancelCommand())).toMatchObject({ nextCancelEpoch: 1 })
})
```

- [ ] **Step 2: Implement append-only v2 events and reducer**

Reuse event hashing/CAS patterns from `frontier-run/domain/events.ts` and `append-to-run.ts`, but create a versioned v2 algebra carrying sequence, event head, intent/cancel epochs, stage attempts, branches, WorkUnits, checkpoints, commands, acknowledgments, selection/approval/conflict state, and terminal truth.

- [ ] **Step 3: Implement exhaustive command routing**

Each command checks legal source states and exact fences, appends a durable accepted/rejected receipt, then returns explicit effects. `RECONNECT` performs replay/snapshot only; `CANONICAL_DEPENDENCY_CHANGED` routes to affected stage handling; review/approval/rollback commands route to C/RB without caller sequencing.

- [ ] **Step 4: Implement truthful presence scheduler**

`createPresenceScheduler` emits ephemeral `PresenceTickV1` immediately and at 750 ms while the run is nonterminal. Transport backpressure coalesces at most one newest tick and never blocks work. Presence carries the complete common event header and stale-result fences with `durable:false`, `classification:'TELEMETRY'`, and `sequence === observedRunSequence`; it repeats the latest durable head rather than allocating or advancing one. Its connection-local ordinal orders ticks, and neither field is ACK authority.

- [ ] **Step 5: Implement single terminal authority**

`resolveRunOutcome` alone maps frozen Module results and mandatory enabled obligation truth to one of the closed run outcomes. Replays return the existing terminal outcome; no submodule constructs one.

- [ ] **Step 6: Export M coverage and verify**

Run: `pnpm server:test -- frontier-run/v2 && pnpm server:check-types`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2 apps/server/__tests__/features/frontier-run/v2
git -C .private/crystal-server commit -m "feat(design-agent): orchestrate durable design runs"
```

**Completion criterion:** every legal/illegal command has a typed result; intent/cancel epochs fence effects; presence meets cadence without durable authority; exactly one M-owned terminal result is possible.

### Task B9: Four-Operation `DesignRunCore`, Delivery Support, Replayable SSE, DI, and Additive Route

**Files:** `design-run-core.ts`, `frontier-run-v2.http.ts`, existing module/router/compose files, tests.

**Interfaces:**
- Consumes: M reducer/store, A/B/C/RB ports, authenticated `ActorRefV1` authority.
- Produces: the frozen four-operation `DesignRunCore`, non-lifecycle `DesignRunDeliverySupport`, and shared `frontierRun` v2 transport.

- [ ] **Step 1: Write interface-level lifecycle tests**

Drive `DesignRunCore` only through `start`, `command`, `snapshot`, and `events`; separately drive delivery support through `locateResumable`, `authorizeRun`, `acknowledge`, and `readCheckpoint`. Prove start idempotency, active/recent-actionable lookup, `afterSequence` replay, gap-free replayable order, reconnect without work duplication, terminal replay, and owner/run authorization. A compile-time exact-shape test rejects any fifth member on `DesignRunCore`.

- [ ] **Step 2: Implement `createDesignRunCore`**

```ts
export function createDesignRunCore(deps: DesignRunCoreDeps): DesignRunCore {
  return Object.freeze({
    start: (request, actor) => startAuthorizedRun(deps, request, actor),
    command: (runId, command) => appendAuthorizedCommand(deps, runId, command),
    snapshot: (runId) => readReducedSnapshot(deps, runId),
    events: (runId, afterSequence) => streamRunEvents(deps, runId, afterSequence),
  })
}
```

Create a separate frozen `createDesignRunDeliverySupport` exposing only `locateResumable`, `authorizeRun`, `acknowledge`, and `readCheckpoint`. Callers never invoke stores or A/B/C/RB directly. Authenticated transport binds principal authority before the four-operation core call; the core obtains the bound request principal through its authorization seam rather than accepting browser actor fields.

- [ ] **Step 3: Implement shared-contract handlers**

`locateResumable`/`start`/`command`/`snapshot`/`acknowledge`/`readCheckpoint` are authenticated unary handlers. `locateResumable` reads the durable principal+workspace+document index and returns zero or one active or recent-actionable terminal run; the database constraint prevents ambiguous active ownership and a deterministic newest-actionable rule handles terminal records. `events` performs eager `authorizeRun`, then opens SSE from `afterSequence`; connection loss ends transport, not the durable run. Actor authority comes from the `authenticatedPrincipal` request-context seam completed in Plan 45. Before that cutover, tests may inject a principal only through an explicit test composition; no browser body/header field is accepted.

`acknowledge` advances a principal/run-scoped replay cursor monotonically and idempotently only through an existing processed `ReplayableRunEventV1.sequence`; it rejects a cursor beyond the durable event head or belonging to another run/actor. `PresenceTickV1` has no eligible sequence. Tests persist/restart the ACK store, ACK a `PREVIEW` checkpoint and a `DURABLE` commit, reject telemetry ordinals, and prove replay begins after the acknowledged run sequence.

- [ ] **Step 4: Register A, B, and v2 M in dependency order**

Call `registerFrontierContextModule`, `registerFrontierCandidateModule`, then register v2 run dependencies inside `registerFrontierRunModule`. Existing planning/realization/authoring implementations enter B through adapters, not direct orchestration in M.

- [ ] **Step 5: Mount additive v2 procedures without switching product traffic**

Keep legacy `frontierDraft` during this checkpoint. Extend the existing `frontierRun` router with shared v2 procedures while keeping old operator/compatibility procedures under an explicit legacy child key. Product cutover occurs in Plan 45 after C and the client are complete.

- [ ] **Step 6: Run server integration verification**

Run: `pnpm server:test -- frontier-run frontier-context frontier-candidate && pnpm server:check-types && pnpm server:lint && pnpm server:build`

- [ ] **Step 7: Commit server integration**

```bash
git -C .private/crystal-server add apps/server/src/main/compose.ts apps/server/src/features/frontier-run apps/server/src/features/frontier-context apps/server/src/features/frontier-candidate apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): expose replayable run core"
```

**Completion criterion:** the exact frozen four-operation deep interface drives a complete prompt→CandidateSet run; separate delivery support supplies active/recent-actionable recovery, authorization, ACK, and checkpoint reads without becoming a second lifecycle owner. Legacy product traffic is still unchanged pending C/client completion.

## Plan Verification

```bash
pnpm server:test -- frontier-context frontier-candidate frontier-run/v2
pnpm server:check-types
pnpm server:lint
pnpm server:build
pnpm design-agent:coverage:through-plan43
```

`pnpm design-agent:coverage:through-plan43` must report zero missing/duplicate/stale evidence for every exact Plan-43 delivery row. Complete mode remains red only for rows assigned to Plans 44–45.

## Completion Criterion

Through test adapters, one authenticated greenfield request can traverse M→A→B, stream truthful presence and stable semantic checkpoints, accept every control command, recover from provider/worker/connection faults, and freeze a correct CandidateSet. No project context, Memory, bridge, approval, canonical write, or final outcome leaks into B.
