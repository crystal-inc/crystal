# Design Agent Algorithm v0.2 — executable flowchart repair

Status: proposed for user review

## 1. Objective

Replace the v0.1 diagram's overlapping lifecycles and descriptive placeholders with one executable, implementation-oriented algorithm. The repaired Excalidraw must be translatable into code without inventing missing branches, ownership, statuses, retry behavior, or data contracts.

The result remains a north-star architecture rather than an MVP. It covers greenfield and existing design work for web and mobile, excluding motion.

## 2. Definition of complete

The diagram is complete only when all of the following hold:

1. Every decision has exhaustive, mutually exclusive, labelled outputs.
2. Every nonterminal node has at least one legal successor.
3. Every loop has a named counter, limit, deadline, stop condition, and exhausted result.
4. Awaiting and paused states are resumable statuses, not terminal outcomes.
5. Exactly one module owns canonical commit and terminalization.
6. No path can reach canonical commit without grant, current context, validation, applicable approval, final fences, and CAS.
7. Cancel before the commit linearization point cannot commit; cancel after it reports the authoritative commit and offers rollback.
8. Every parallel fan-out has an explicit join and missing/error/timeout semantics.
9. Every durable mutation has idempotency, audit, provenance, and recovery semantics.
10. Memory, rollback, and design-code bridges are state machines rather than prose boxes.
11. Creative direction, inspiration, preference, and greenfield bootstrap are explicit algorithmic inputs to generation.
12. The final graph passes structural linting and scenario traces before publication.

## 3. Single ownership model

There is one run orchestrator and three deep modules:

- `M — Run Orchestrator` owns authorization, intent revisions, module calls, async commands, durable status, and the final `RunOutcome`.
- `A — Context Engine` owns retrieval, authority/freshness resolution, formal DS indexing, latent DS candidates, creative/inspiration context, and returns `ContextResult`. It never plans, generates, validates candidates, or commits.
- `B — Candidate Engine` owns strategy, creative directions, PlanGraph, provider jobs, DSL compilation, isolated draft branches, checkpoint previews, portfolio convergence, and returns `CandidateSet`. It never mutates canonical design and never performs approval or commit.
- `C — Decision and Commit Engine` owns full validation, repair eligibility, Pareto selection, preview acceptance, approval, concurrency classification, safe rebase, canonical CAS commit, durable audit/outbox, and returns `DecisionResult`.

`M` calls `A`, then `B`, then `C`. Only `C.CM100` may mutate canonical design. `M` reports the result but does not perform a second commit. `B.N360` from v0.1 is removed; generation ends with a frozen `CandidateSet`.

## 4. Canonical status algebra

### 4.1 Resumable `RunStatus`

```ts
type RunStatus =
  | "CREATED"
  | "AUTHORIZING"
  | "NORMALIZING_INTENT"
  | "AWAITING_CLARIFICATION"
  | "ACQUIRING_CONTEXT"
  | "PLANNING"
  | "GENERATING"
  | "COMPILING"
  | "VALIDATING"
  | "PREVIEWING"
  | "AWAITING_SELECTION"
  | "AWAITING_MANUAL_REVIEW"
  | "AWAITING_APPROVAL"
  | "PAUSE_REQUESTED"
  | "PAUSED"
  | "REBASING"
  | "CONFLICT"
  | "READY_TO_COMMIT"
  | "COMMITTING"
  | "RECONCILING"
```

Statuses can emit durable events and resume. They never consume the run's single terminal emission.

### 4.2 Terminal `RunOutcome`

```ts
type RunOutcomeCode =
  | "COMMITTED"
  | "PREVIEW_READY"
  | "PARTIAL_VALID"
  | "REJECTED"
  | "ABSTAINED"
  | "CANCELLED_NO_COMMIT"
  | "CONFLICT_OPEN"
  | "BLOCKED"
  | "FAILED_NO_COMMIT"
  | "INDETERMINATE"
  | "BRIDGE_PARTIAL"
```

Every outcome carries `canonicalVersionChanged`, result and candidate IDs, conflict/diagnostic/review IDs, recovery options, audit event IDs, and an optional resume command for a new run or branch. `COMMITTED` remains authoritative when cancel arrives after persistence.

## 5. Module A — Context Engine repair

### 5.1 Exhaustive main decisions

- `D05 scope resolvable`: `YES → N06`; `NO → AWAITING_CLARIFICATION | ABSTAINED | BLOCKED`.
- `D16 normative conflict`: `YES → N17`; `NO → N18`. `N17 → N18` preserves the conflict object.
- `D19 critical gap`: `YES → N20`; `NO → N21`. `N20` may retrieve again, await input, abstain, or block after its bounded round budget.
- `D22 latent inference permitted`: `YES → N23`; `NO → N40` with an explicit reason.
- `D31 declared identity`: `YES → N32 → N36`; `NO → D33`.
- `D33 inference safe`: `YES → N35 → N36`; `NO → N34 → N36`. `N34` cannot flow into `N35`.
- `D39 mandatory context fits`: `YES → N40`; `NO → narrower safe scope | alternate provider | BLOCKED_CONTEXT_BUDGET`.
- `D43 normative dependency changed`: `YES → N44 → affected stage → N42`; `NO → D45`. It cannot both restart and release the old bundle.
- `D45 downstream allowed`: `READY`, `READY_WITH_GAPS`, `AWAITING_CONTEXT_INPUT`, `ABSTAINED`, or `BLOCKED`.

### 5.2 Common evidence contract

```ts
type EvidenceBackedRecord<T> = {
  recordId: ID
  value: T
  modality: "DECLARED" | "OBSERVED" | "INFERRED" | "PROPOSED"
  status: "CURRENT" | "STALE" | "CONFLICTING" | "REDACTED" | "UNKNOWN"
  sourceRef: SourceRef
  sourceVersion: VersionRef
  authority: AuthorityDecision
  freshness: FreshnessDecision
  applicableScope: ScopeRef
  dependencyHashes: ContentHash[]
  lineage: LineageRef[]
  evidenceRefs: EvidenceRef[]
  counterexamples: EvidenceRef[]
  confidence?: CalibratedInterval
}
```

This contract is shared by formal facts, latent candidates, conflicts, unknowns, and compressed projections. Compression may not remove any identity, modality, status, scope, authority, version, lineage, conflict, or unknown field.

### 5.3 Creative direction and inspiration context

Context acquisition adds a first-class `CreativeContext`:

- project/brand/domain constraints;
- explicit user style requests;
- scoped references with roles `LOCAL_ELEMENT`, `LAYOUT_STRUCTURE`, `VISUAL_LANGUAGE`, `DOMAIN_PRECEDENT`, `NEAR_FEASIBLE`, `FAR_EXPLORATORY`, `FIRST_PARTY_SYSTEM`, or `EXPLICIT_STYLE_REQUEST`;
- region/attribute scope and negative scope for every reference;
- source, owner, hash, licence status, allowed purposes, `doNotCopy`, and transform log;
- population prior, project preference, explicit personal preference, and ephemeral task preference as separate modalities;
- design-debt assessment separating consistency with the existing artifact from quality of that artifact.

For risky external references, at least one portfolio direction is created before strong reference exposure. Similarity checks are escalation signals, never legal or quality oracles.

### 5.4 Greenfield bootstrap

If no trustworthy formal or latent DS exists, A returns `NO_EXISTING_DS` rather than an empty implied system. B must then create versioned provisional creative directions and provisional token/component proposals. They remain draft-local until explicit governance promotion.

## 6. Module B — Candidate Engine repair

### 6.1 Strategy and portfolio

- controller outputs `DIRECT`, `HIERARCHICAL`, `PORTFOLIO`, `TARGETED_REPAIR`, `ASK`, or `ABSTAIN` with reason codes;
- `PORTFOLIO` creates independently named hypotheses, retrieval exposure sets, positive/negative constraints, and differentiation axes;
- zero differentiated directions fails or degrades explicitly; one direction becomes a single branch; many branches remain isolated;
- shortlist handles zero/one/many eligible candidates;
- recombination is an explicit user/policy request and always creates a new branch followed by full validation.

### 6.2 Serializable scheduling

Before dispatch, each `WorkUnit` declares a conservative predicted footprint and obtains branch-local reservations. After compilation, exact `readSet`, `writeSet`, and `touchedClosure` are compared with every in-flight and committed branch batch.

Conflicts are serialized, split, or replanned. Draft apply uses branch MVCC/CAS and a deterministic merge order. Dependencies are released only after atomic apply and required group validation succeed.

### 6.3 Provider egress gate

Immediately before dispatch, `BuildEgressBundle` performs:

- tenant/ACL filtering;
- data-versus-instruction separation;
- prompt-injection isolation;
- secret and PII redaction/tokenization;
- licence and purpose check;
- provider, residency, retention, and data-route policy check;
- asset/reference transform and `doNotCopy` enforcement;
- payload, depth, asset, and token limits.

Failure returns `DENIED`, `AWAITING_EXPANSION_APPROVAL`, `LOCAL_ONLY`, or `ABSTAINED`; it never silently drops decision-critical context.

### 6.4 Versioned LLM wire format

The model emits a framed, versioned tool protocol with `schemaVersion`, run fences, `frameId`, `opId`, base/context hashes, temp-ID namespace, preconditions, dependencies, and bounded payload sizes.

`InsertSubtree` may use the constrained JSX-like authoring DSL. The envelope remains typed JSON. The compiler uses canonical serialization, rejects unknown fields, deterministically maps `clientTempId` to stable draft IDs, and returns one of:

`ACCEPTED | BUFFERED | QUARANTINED | RETRYABLE | REPLAN_REQUIRED | FAILED`.

Partial or malformed frames never mutate the draft.

### 6.5 Event-driven async controls

`STEER`, `PAUSE`, `RESUME`, `CANCEL`, `RECONNECT`, `TAKE_OVER`, and `CANONICAL_DEPENDENCY_CHANGED` enter a single command router. They are alternatives, not a sequence.

Each command defines legal source statuses, required epoch increments, effect on dispatch/in-flight work/checkpoints, durable event, and result. Pause never permits canonical writes. Reconnect uses durable sequence ACK, gap detection, replay, current state snapshot, and last stable checkpoint.

### 6.6 Retry, stop, cost, and availability

All provider, source, render, compiler, and persistence failures use typed error classes. Loops carry attempt counters, per-stage limits, a global deadline, and explicit exhaustion outcomes.

A global cost ledger atomically reserves, settles, and releases budget for parallel jobs. The runtime includes backpressure, bounded reorder buffers, provider circuit breakers, compatible fallback policy, worker lease/crash recovery, and durable checkpoints. Same-model aesthetic self-polish without new independent evidence is not a legal repair loop.

### 6.7 Candidate Engine output

B ends at `CandidateSet`. It may return preview checkpoints, partial-valid branches, awaiting selection, conflict, abstention, or failure, but it cannot approve or commit.

## 7. Module C — Decision and Commit Engine repair

### 7.1 Validation barrier

`VA130` creates `ValidationBarrier(requiredCheckIds)`. Every validator returns `PASS`, `FAIL`, `SKIPPED`, `UNKNOWN`, or `ERROR` plus evidence and applicability. The barrier releases `EV000` only after all required checks reach terminal validator results.

Required `ERROR`, timeout, missing evaluator, unsupported schema, or unresolved manual review cannot become `PASS`. Add explicit `VA021 MIGRATE_SCHEMA_IN_ISOLATION` and `RP050 FORBIDDEN_REPAIR_PATHS`.

### 7.2 Repair and selection

- repair-ineligible hard failure returns blocked/partial preview, never releases dependents or commits;
- repair children must show per-construct strict improvement without regression, oscillation, scope growth, or hidden scalar compensation;
- zero eligible candidates returns `NO_ELIGIBLE_CANDIDATE`;
- one eligible candidate proceeds without unnecessary selection unless policy requires review;
- many candidates use task-scoped Pareto and authorized pairwise selection;
- tie and uncertainty are legal durable results;
- human/manual/value review states are resumable and support decision, reject, steer, cancel, timeout, and reauthorization.

### 7.3 Preview and approval

Preview supports accept-all, dependency-closed partial accept, reject, steer, cancel, and take over. Partial acceptance recomputes impact and runs full applicable validation.

Approval is a durable state machine. Decision time reauthorizes the approver. Approve-with-limits changes the transaction hash and returns through validation. Expiry, revoke, dependency change, reject, and cancel have distinct exits.

### 7.4 Concurrency and commit

`CM040` has exhaustive outputs:

- unchanged or permitted nonnormative change → commit permit;
- disjoint-safe normative change → safe rebase → full validation → preview/approval again;
- overlap or semantic uncertainty → conflict workspace;
- authority or policy change → context/plan re-evaluation;
- indeterminate dependency state → block.

`CM000` has `HIT`, `IN_FLIGHT`, and `MISS`. `HIT` returns the previous authoritative result. `IN_FLIGHT` observes/reconciles; it never starts a second commit.

The linearization point is the successful acquisition of a commit permit/CAS token. Cancel before it produces `CANCELLED_NO_COMMIT`; cancel after persistence produces `COMMITTED` and offers causal rollback.

`CM100` atomically writes canonical version, transaction/idempotency record, terminal/audit event, and outbox records. Memory and bridge consumers are idempotent. Ambiguous persistence always performs lookup and reconciliation before retry.

## 8. Separate durable sub-state-machines

### 8.1 Memory

Memory consumes only accepted/auditable events from an outbox. It has confirmed, proposed, rejected, conflict, superseded, expired, pending-retry, and no-op results. Promotion of inferred preference or latent identity requires the configured authority; repetition from common lineage does not count as independent evidence.

### 8.2 Rollback

Rollback is a new transaction. It classifies exact, conditional, compensating, lossy, and irreversible operations; computes a three-way causal inverse against the live head; preserves unrelated later edits; validates and approves the rollback draft; and returns committed, partial compensation, conflict, impossible, or indeterminate.

### 8.3 Design-code bridges

Forward and reverse bridges are sagas with idempotent steps. Each explicitly handles mapping current/stale/conflict/unknown, ownership design/code/shared/detached, exact/approximated/dropped/unsupported transformations, loss approval, resource commit, mapping update, compensation, and partial-success terminal outcomes. There is no global atomicity claim across design, code, and exports.

## 9. Observability and security invariants

The executable flow records privacy-safe traces for run, revision, branch, work unit, frame, patch, validator, approval, transaction, and saga step. Required metrics include heartbeat gaps, checkpoint cadence, late result quarantine, cancel-to-stop latency, retries, budget reservations, validation coverage, conflicts, rebases, unknown commit outcomes, outbox backlog, and stale approvals.

Repeated compiler integrity, protected-scope, identity-laundering, or commit invariant violations can trip a write-adapter circuit breaker. Audit and caches inherit the highest source classification; raw confidential data is not copied into telemetry.

## 10. Diagram construction

The v0.2 Excalidraw will use five independently traceable zones:

1. canonical orchestrator and state machine;
2. Context Engine including CreativeContext;
3. Candidate Engine including command router and provider egress;
4. Decision/Commit Engine including validation barrier;
5. memory, rollback, bridges, typed contracts, invariants, and terminal legend.

Every node gets a stable algorithm ID. Every arrow gets a guard or event label. Text that describes a branch without a corresponding arrow is prohibited.

## 11. Verification before publication

Automated structural checks over the exported `.excalidraw` JSON must verify:

- every decision has at least two labelled outputs unless explicitly marked as a multi-result terminal;
- all nodes are reachable from a module entry or an external command/event entry;
- only declared terminals and passive contract boxes are dead ends;
- no path from request to canonical commit bypasses required gates;
- no cancel-before-permit path reaches canonical mutation;
- no unsafe inference reaches formal facts or reusable latent candidates;
- every fan-out has a matching barrier/join;
- all loop back-edges name budget and exhaustion behavior;
- one canonical commit node and one terminal owner exist;
- enums and outcome labels match the contract exactly;
- there are no overlapping shapes and no dangling bindings.

Scenario traces must cover at minimum: greenfield/no DS, existing formal DS, latent DS false merge, critical context gap, privacy-redacted context, malformed frame, late frame after steer, pause/resume/reconnect, cancel before/after commit permit, portfolio zero/one/many, repair ineligible/exhausted, validator timeout, approval limits/expiry/revoke, safe rebase, semantic conflict, ambiguous commit, crash after atomic commit, memory poisoning attempt, causal rollback with later human edits, and bridge partial success.

## 12. Acceptance boundary

The repaired diagram may be called `v0.2 executable` only after the structural checks and scenario traces pass. Remaining research uncertainty may remain as versioned policy parameters, but missing control-flow or implicit safety behavior may not.
