# Design Agent v0.2 `GREENFIELD_NO_CONTEXT` Implementation Master Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this program task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the development-only prompt-to-design path with the complete executable Design Agent v0.2 product flow while disabling only project context, long-term Memory, and design↔code bridges.

**Architecture:** Four deep modules sit behind the small `DesignRunCore` interface: request evidence/profile A, Candidate Engine B, Decision and Commit Engine C, and Rollback RB. A generated runtime catalog and coverage manifest bind every validated algorithm node and edge to an executable handler, asserted contract, or exact `DISABLED_BY_PROFILE` rule. The server owns durable lifecycle and SSE replay; the client owns projection and controls; `WorkspaceDoc` remains the sole canonical mutation authority.

**Tech Stack:** TypeScript 5, Zod, oRPC server streams/SSE, Awilix, Yjs/`WorkspaceDoc`, Vitest, fast-check, PostgreSQL via `pg`, Redis for multi-instance ephemeral coordination/revocation, S3-compatible object storage via AWS SDK v3, OIDC Authorization Code + PKCE, React, Zustand, LocalScene overlays.

**Spec:** [`40-greenfield-no-context-implementation-design.md`](40-greenfield-no-context-implementation-design.md)

## Global Constraints

- Execution profile is exactly `GREENFIELD_NO_CONTEXT`: project context, long-term Memory, forward bridge, and reverse bridge are disabled; rollback is enabled.
- Request-local prompt, constraints, attachments, and explicitly supplied/named references remain executable evidence and retain provenance and policy checks.
- Existing-design modes terminate as `NEEDS_CONTEXT` before provider dispatch.
- The model emits framed typed JSON; only `InsertSubtree` and `Replace` may contain the constrained JSX-like Design DSL.
- The compiler is the sole translator to dependency-closed primitive candidate operations; model output never writes LocalScene, workspace state, or canonical design directly.
- Truthful visual presence starts and repeats within 1,000 ms after session establishment; semantic canvas checkpoints publish only after dependency-closed validation.
- Candidate branches remain off-canon. `WorkspaceDoc` commit is the one canonical mutation owner and the successful commit-permit/CAS acquisition is the linearization point.
- Required validator `ERROR`, timeout, missing, unsupported, `UNKNOWN`, or `SKIPPED` is never promoted to `PASS`.
- Same-model aesthetic critique without new independent evidence is advisory and cannot become a repair oracle.
- Process-memory stores are test adapters only. Production traffic requires durable run events, checkpoints/artifacts, transaction receipts, and enabled outbox obligations.
- Memory and bridge workers do not start and their obligations settle as `DISABLED_BY_PROFILE` without backlog.
- The legacy `frontier-draft` route receives no normal product traffic after cutover.
- No dossier source, algorithm ID, profile disposition, or baseline commit changes silently.

---

## Frozen Inputs

After creating the verifier but before its first commit, catalog generation, or any product implementation, the executor runs `pnpm design-agent:freeze:baseline` against [`design-agent-v0.2-greenfield-no-context-freeze.json`](design-agent-v0.2-greenfield-no-context-freeze.json). HEAD still equals the selected baselines at that point. Later verification uses the input-only `pnpm design-agent:freeze` mode so implementation commits do not invalidate the selected starting-point check. The selected baselines are:

```text
superproject: 581032d6925d97578f235da7904d63c2b25e2920
crystal-server: 4857349855108f8d3b04fc0985ffac74f3fa8069
superproject's old server gitlink: 7621d5faba09f7d001c0048e2f43a9b3191d1d00
profile: GREENFIELD_NO_CONTEXT
physical graph: 1313 nodes / 3253 edges
frozen validator suite: 514 passing tests
```

The newer server commit is deliberate and is an ancestor-compatible replacement for the older gitlink. Server changes are committed in the server repository first; the superproject records the final server commit only after server verification passes.

## Worktree and Ownership Model

At execution time, invoke `superpowers:using-git-worktrees` before editing. Create:

```text
superproject branch: codex/design-agent-v0.2
server branch:       codex/design-agent-v0.2-server
```

The superproject worktree starts at `581032d6925d97578f235da7904d63c2b25e2920`. Its server checkout starts at `4857349855108f8d3b04fc0985ffac74f3fa8069`. Transfer only the frozen dossier and freeze manifest; leave the original checkout's unrelated `package.json`, lockfile, Titlebar, and other dirty changes untouched.

File ownership during parallel execution:

| Owner | Exclusive paths |
|---|---|
| Integrator | shared wire contracts, generated algorithm catalog, coverage generator/manifest, root scripts, server `frontier-run/v2`, `main/compose.ts`, `main/router.ts`, final gitlink |
| Server B worker | server `frontier-candidate`, `frontier-context`, `frontier-planning`, `frontier-realization`, `frontier-authoring` adapters |
| Server C/RB worker | server `frontier-decision`, validation integration, and `frontier-rollback` |
| Platform durability worker | server `platform/persistence`, `documents`, `realtime`, production auth adapters/middleware, startup/lifecycle workers |
| Workspace worker | `packages/workspace/src/operations/candidate`, new atomic transaction ledger, causal inverse support |
| Client worker | `packages/client/product/src/features/design-agent` and editor UI integration |

Shared contract, generated, M, router, and composition files are integrator-owned. Subplan steps naming those files are integration handoffs executed by the integrator, not permission for another worker to edit them concurrently. Workers request a contract or M/composition change instead of touching those paths.

## Stable Module Interfaces

These interfaces are introduced in Plan 42 and remain stable for Plans 43–45:

```ts
export interface DesignRunCore {
  start(request: RunRequestV1, actor: ActorRefV1): Promise<RunAcceptedV1>
  command(runId: RunId, command: RunCommandV1): Promise<CommandReceiptV1>
  snapshot(runId: RunId): Promise<RunSnapshotV1>
  events(runId: RunId, afterSequence: number): AsyncIterable<RunEventV1>
}

export interface DesignRunDeliverySupport {
  locateResumable(scope: ResumableRunScopeV1, actor: ActorRefV1): Promise<ResumableRunLocatorResultV1>
  authorizeRun(runId: RunId, actor: ActorRefV1): Promise<AuthorizedRunRefV1>
  acknowledge(runId: RunId, throughSequence: number, actor: ActorRefV1): Promise<AcknowledgeResultV1>
  readCheckpoint(runId: RunId, checkpointId: CheckpointId, actor: ActorRefV1): Promise<CheckpointArtifactV1>
}

export interface ContextEnginePort {
  acquire(input: RequestEvidenceInputV1): Promise<ContextResultV1>
}

export interface CandidateEnginePort {
  generate(input: CandidateRequestV1): AsyncIterable<CandidateEngineEventV1>
}

export interface CandidateRepairPort {
  repair(input: CandidateRepairRequestV1): AsyncIterable<CandidateRepairEventV1>
}

export interface DecisionCommitEngine {
  execute(input: DecisionRequestV1): AsyncIterable<DecisionEngineEventV1>
}

export interface RollbackEngine {
  execute(input: RollbackRequestV1): AsyncIterable<RollbackEngineEventV1>
}
```

`DesignRunCore` stays byte-for-byte aligned with frozen Spec 40 §6.1: it is the only lifecycle owner and has exactly four operations. `DesignRunDeliverySupport` is a transport/recovery seam only; it may authorize reads, locate an active or recent actionable terminal run, advance delivery ACKs, and return immutable checkpoint artifacts, but it cannot call A/B/C/RB, append lifecycle commands, decide an outcome, or mutate canonical state. Authenticated handlers bind the current principal before invoking either seam; the browser never supplies actor authority.

Inbound transports receive a composed facade of the exact four-operation `DesignRunCore` plus the capability-limited `DesignRunDeliverySupport`. Only `DesignRunCore` may advance lifecycle state or invoke internal modules; the delivery seam cannot become an alternate orchestrator. The other interfaces are internal seams injected into the core.

## Program Dependency Graph

```text
Plan 42 contracts + catalog + coverage
├── Plan 43 M/A/B server core
├── Plan 44 C + durability + rollback
└── Plan 45 client transport foundation

Plan 43 stable checkpoints ─┐
Plan 44 decision protocol ──┼── Plan 45 review UI + integration + cutover
Workspace atomic bundle ────┘
```

Plans 43 and 44 may run in parallel after Plan 42 freezes their module contracts, including CandidateSet/checkpoint/decision/rollback messages. Plan 45 Tasks U1–U3 may begin after Plan 42, while U4–U8 wait for the implementations and any additive compatible details delivered by Plans 43 and 44.

## Executable Subplans

1. [`42-design-agent-contracts-runtime-coverage-plan.md`](42-design-agent-contracts-runtime-coverage-plan.md) — freeze verification, shared contracts, generated physical graph catalog, exact profile projection, handler registry, and coverage gate.
2. [`43-design-agent-server-core-plan.md`](43-design-agent-server-core-plan.md) — request evidence A, intent and strategy M, PlanGraph, scheduler/subagents, framed tool loop, draft MVCC, streaming checkpoints, CandidateSet.
3. [`44-design-agent-decision-durability-rollback-plan.md`](44-design-agent-decision-durability-rollback-plan.md) — validation/repair/selection, preview/approval, concurrency/rebase/conflict, atomic commit bundle, Postgres/object storage, authoritative WorkspaceDoc persistence/realtime sync, ambiguity reconciliation, causal rollback.
4. [`45-design-agent-client-integration-cutover-plan.md`](45-design-agent-client-integration-cutover-plan.md) — shared transport, replaying projection, LocalScene checkpoints, full controls/review/conflict UI, production routing, end-to-end verification, legacy cutover.

## Program Checkpoints

- [ ] **Checkpoint 1 — Frozen catalog:** Plan 42 passes graph validation, the 514 frozen tests, catalog generation, profile projection, and zero-gap coverage schema tests.
- [ ] **Checkpoint 2 — Server candidate core:** Plan 43 can execute greenfield prompt→CandidateSet with parallel workers, framed patches, stable checkpoints, commands, and crash/reconnect recovery through in-memory test adapters.
- [ ] **Checkpoint 3 — Durable canonical lifecycle:** Plan 44 can validate→approve→commit→reconcile→rollback using production persistence adapters, serves the same authoritative WorkspaceDoc to browser collaboration, and proves cancel-before/after-permit behavior.
- [ ] **Checkpoint 4 — Product vertical slice:** Plan 45 exposes the complete client experience through the shared production route and the legacy route has no normal traffic.
- [ ] **Checkpoint 5 — Coverage closure:** every physical graph node/edge, loop, passive contract, scenario, and profile-disabled row resolves to verified implementation/test evidence.

## Program Verification

Run from the superproject worktree after all subplans:

```bash
pnpm design-agent:freeze
node docs/research/design-frontier/validate-algorithm-v0.2.mjs \
  docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw \
  docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
node --test docs/research/design-frontier/validate-algorithm-v0.2*.test.mjs
pnpm design-agent:coverage
pnpm server:test
pnpm server:check-types
pnpm server:lint
pnpm workspace:test
pnpm workspace:check-types
pnpm web:test
pnpm web:check-types
pnpm renderer:test
pnpm renderer:check-types
pnpm lint
pnpm e2e:build:web
pnpm e2e:web -- --suite design-agent
```

Expected final evidence:

```text
algorithm validator: ok=true, nodes=1313, edges=3253, issues=[]
frozen validator tests: >=514 passed, 0 failed, 0 skipped, 0 todo
implementation coverage: 0 missing, 0 duplicate, 0 stale, 0 illegal-disabled
normal product route: frontierRun v2 only
canonical mutation owners: 1
terminal RunOutcome owners: 1
```

## Completion Criterion

The program is complete only when every subplan completion criterion and every program verification command passes, a fresh specification-compliance reviewer reports no uncovered executable row, and a separate code-quality reviewer reports no blocking finding. A partial vertical slice, green unit subset, process-memory production adapter, hidden legacy fallback, or prose-only coverage row is an incomplete program.
