# Design Agent v0.2 — `GREENFIELD_NO_CONTEXT` Product Implementation Design

**Status:** approved and frozen

**Date:** 2026-08-30

**Approved:** 2026-08-30

**Decision:** implement the executable Design Agent v0.2 generation system as the sole product flow, with three explicitly disabled capabilities: project context, long-term Memory, and design↔code bridges. Rollback remains enabled.

## 1. Purpose

Replace the current product draft generator with the executable v0.2 control loop for greenfield prompt-to-design work. The implementation must follow the algorithm node-by-node and edge-by-edge. It may reuse verified code from the current system, but current behavior does not override the algorithm.

The result is a production flow that can:

- turn a request-local prompt and user-supplied inputs into one or more isolated design candidates;
- plan and execute dependency-aware work through bounded parallel workers;
- stream truthful activity and stable draft checkpoints;
- accept steering, pause, resume, cancel, reconnect, take-over, selection, approval, partial acceptance, rejection, and rollback;
- validate and repair measurable failures without treating aesthetic self-critique as an oracle;
- commit exactly once through the canonical transaction owner;
- resume safely after disconnect, retry, worker loss, or ambiguous persistence.

This is not an MVP profile. A capability is either implemented according to the algorithm, or named in the closed disabled-capability set below.

## 2. Authority order

When sources disagree, use this order:

1. this document controls product scope and the `GREENFIELD_NO_CONTEXT` profile;
2. [`36-algorithm-generation-streaming-flow.md`](36-algorithm-generation-streaming-flow.md) controls generation, tool use, scheduling, streaming, steering, retry, rebase, and run completion;
3. [`2026-08-24-design-agent-algorithm-v0.2-design.md`](../../superpowers/specs/2026-08-24-design-agent-algorithm-v0.2-design.md) controls lifecycle, ownership, validation, commit, rollback, observability, and security invariants;
4. [`frontier-design-agent-executable-algorithm-v0.2.excalidraw`](frontier-design-agent-executable-algorithm-v0.2.excalidraw), after it passes the repository validator, supplies the physical graph node IDs, arrow edge IDs, guards, and topology;
5. [`algorithm-v0.2-graph-manifest.json`](algorithm-v0.2-graph-manifest.json) supplies the decision, loop, join, machine-boundary, passive-contract, and immutable-oracle expectations used to validate that physical graph;
6. [`algorithm-v0.2-human-readable-node-catalog.md`](algorithm-v0.2-human-readable-node-catalog.md) explains individual graph nodes;
7. current product code supplies reusable implementations and adapters only.

The diagram-construction plan is evidence that the algorithm artifact was built and checked; it is not a product implementation plan.

## 3. Closed execution profile

```ts
type DesignAgentExecutionProfileV1 = {
  readonly id: "GREENFIELD_NO_CONTEXT"
  readonly projectContext: "DISABLED"
  readonly longTermMemory: "DISABLED"
  readonly designCodeBridge: "DISABLED"
  readonly rollback: "ENABLED"
}
```

Only these three capabilities may use `DISABLED_BY_PROFILE`:

1. project context acquisition and retrieval;
2. long-term Memory consumption and promotion;
3. forward and reverse design↔code bridges.

No other algorithm node, decision, edge, loop, failure result, command, validator barrier, commit fence, or recovery path may be omitted under this profile.

The coverage manifest applies the capability decision mechanically:

- Module A retrieval, authority/freshness resolution, formal-DS indexing, latent-DS discovery, project precedent, and project-memory nodes are `DISABLED_BY_PROFILE`;
- `alg2_m_call_a`, the explicit `NO_EXISTING_DS` greenfield bootstrap represented by `alg2_a_no_existing_ds` and `alg2_a_greenfield_seed`, `ContextResult.READY_WITH_GAPS`, the M context gate, and the call to B remain executable through the profile adapter;
- every `alg2_mm_*` Memory node is `DISABLED_BY_PROFILE`;
- every `alg2_brf_*` and `alg2_brr_*` bridge node is `DISABLED_BY_PROFILE`;
- every `alg2_rb_*` rollback node remains executable;
- M outcomes, async commands, observability rows, and outbox obligations that exist only for a disabled machine inherit the same profile disposition; shared M/C behavior remains executable.

The implementation plan must generate the exact node/edge allowlist from the validated Excalidraw graph and its manifest oracle. Prefix rules in this document describe the decision; they are not a substitute for the generated exhaustive list.

Motion remains outside the product's design capability and is not added by this implementation.

The execution profile is not a UX persona and does not collapse per-run autonomy. All three request modes remain executable:

- `SUGGEST`: produce evidence-bound candidates and preview; never write canonical design;
- `DRAFT`: produce and retain an interactive draft/transaction for explicit user action; never infer permission to commit from generation alone;
- `DELEGATED_SCOPED`: may pass the commit fence without an extra user action only inside its exact authorized scope and only when policy says no separate approval is required.

Any policy-required approval overrides autonomy. Professional/beginner presentation differences may change explanation depth and default controls, but cannot create a second lifecycle or weaken validation and commit fences.

## 4. Meaning of “no context”

### 4.1 Included request-local evidence

The following inputs belong to the current request and remain available:

- user text;
- explicit constraints and protected scope declared in the request;
- attachments supplied for this request;
- references explicitly supplied or named by the user for this request;
- requested platform, viewport, states, content, autonomy, latency, diversity, and budget;
- organization, security, legal, provider-egress, and authorization policy required to execute safely.

These inputs must carry provenance and request scope. They do not become project facts or long-term preferences.

### 4.2 Excluded project evidence

The generator must not retrieve, infer, or inject:

- existing project components, instances, variables, tokens, styles, assets, or usage examples;
- visual or structural neighbors from the current document;
- project decisions, exceptions, history, precedents, or prior accepted runs;
- formal design-system indexes;
- latent design-system candidates;
- project RAG, embeddings, graph retrieval, or memory retrieval;
- inferred project taste or reusable preference records.

### 4.3 Safety state is not generation context

The commit path must still read the minimum canonical state required for safety:

- document and destination identity;
- authoritative base version and current head;
- stable destination IDs;
- destination occupancy needed for non-overlapping placement;
- authorization and protected-scope fences;
- concurrent edits, read/write sets, and commit preconditions.

This data is a `CommitPreconditionSnapshot`. It may decide whether a patch can be placed, rebased, or committed. It must not influence style, composition, components, tokens, or creative direction.

### 4.4 Context adapter result

The Run Orchestrator retains the Context Engine seam. Module A still processes request-local evidence: it resolves only the attachments and references explicitly supplied for this request, binds provenance and allowed use, applies security/legal/provider-egress policy, detects missing required input, and produces a bounded `requestEvidenceRef`. It performs no project search or project-style inference.

Inside Module A, this profile supplies a `NoProjectContextAdapter` for the project-evidence branch. The complete A result returns the existing `ContextResult.READY_WITH_GAPS` rather than adding a sixth ContextResult kind or bypassing Module A:

```ts
type NoProjectContextBundleV1 = {
  readonly result: "READY_WITH_GAPS"
  readonly profileId: "GREENFIELD_NO_CONTEXT"
  readonly existingDesignSystem: "NO_EXISTING_DS"
  readonly requestEvidenceRef: ArtifactRef
  readonly commitPreconditionRef: ArtifactRef
  readonly allowedChangeModes: readonly ["GREENFIELD"]
  readonly unavailableCapabilities: readonly [
    "PROJECT_RETRIEVAL",
    "FORMAL_DS_INDEX",
    "LATENT_DS",
    "PROJECT_MEMORY",
  ]
}
```

The adapter materializes the algorithm's existing explicit-absence greenfield path: `NO_EXISTING_DS → draft-local bootstrap seed → READY_WITH_GAPS`. Request-local evidence gates must finish before that result is released. The adapter must not return an empty object that downstream code can misinterpret as complete context.

### 4.5 Mode gate

`GREENFIELD` is allowed when the result can live in a new isolated artboard or an explicitly empty destination. `EXTEND`, `LOCAL_EDIT`, `REPAIR`, `REDESIGN`, and `MIGRATE` require existing-design context and terminate as `NEEDS_CONTEXT` before planning or provider dispatch.

A selected existing entity, a gesture targeting existing content, or a request to match/reuse current project properties also produces `NEEDS_CONTEXT`. The system must not silently reinterpret such a request as greenfield.

## 5. Disabled post-commit consumers

Long-term Memory and both design↔code bridges are independent post-commit consumers. Their absence must not change generation, validation, commit, or rollback.

The canonical transaction still writes its normal audit facts. Consumer-specific obligations for disabled consumers settle as `DISABLED_BY_PROFILE`, so they cannot create an outbox backlog or an apparent partial failure. Future Memory can be rebuilt from accepted audit facts; future bridges begin from their activation point unless a separate migration is authorized.

Disabled consumers must have no executable worker, provider call, cache, projection, or user-facing recovery action in this profile.

## 6. Target module architecture

### 6.1 Run Orchestrator

The Run Orchestrator is the sole lifecycle owner. Its external interface is intentionally small:

```ts
interface DesignRunCore {
  start(request: RunRequestV1, actor: ActorRef): Promise<RunAcceptedV1>
  command(runId: RunId, command: RunCommandV1): Promise<CommandReceiptV1>
  snapshot(runId: RunId): Promise<RunSnapshotV1>
  events(runId: RunId, afterSequence: number): AsyncIterable<RunEventV1>
}
```

The implementation owns authorization, intent revisions, calls to Modules A/B/C, durable statuses, command routing, terminalization, and the one `RunOutcome`. Callers must not sequence internal stages themselves.

### 6.2 Request Evidence Gate and No-Project Context Adapter

This scoped Module A implementation owns request-local input normalization, attachment/reference integrity, provenance, rights and provider-egress decisions, reference-use classification, required-input gaps, and the explicit `NO_EXISTING_DS` result. It must preserve the algorithm's distinct awaiting-input, abstained, and blocked outcomes.

It may fetch a reference only when that reference was explicitly supplied or named in the current request and policy permits the fetch. It cannot query the project, nearest visual neighbors, historical runs, a design-system index, embeddings, or preference memory. Reference observations become scoped direction hypotheses or element-level constraints; they do not authorize whole-design copying unless the user explicitly requested exact reproduction and the corresponding policy/approval path permits it.

### 6.3 Candidate Engine

The Candidate Engine owns:

- strategy selection: `DIRECT | HIERARCHICAL | PORTFOLIO | TARGETED_REPAIR | ASK | ABSTAIN`;
- request-local creative directions and provisional draft-local tokens/components;
- PlanGraph construction and validation;
- dependency-ready work scheduling;
- branch and worker reservations;
- provider jobs and the framed tool loop;
- typed AST compilation;
- isolated DraftBranches and semantic checkpoints;
- bounded provider, format, source, worker, and persistence recovery;
- portfolio differentiation, viability, and convergence;
- production of a frozen `CandidateSet`.

It never approves or mutates canonical design.

### 6.4 Decision and Commit Engine

The Decision and Commit Engine owns:

- immutable validation DAG and exact barrier;
- evaluation vectors without scalar compensation;
- repair eligibility and bounded repair children;
- zero/one/many candidate handling and Pareto selection;
- preview, dependency-closed partial acceptance, rejection, and take-over;
- durable approvals and approval reauthorization;
- current-head reload, concurrency classification, safe rebase, and conflict workspace;
- idempotency lookup, final fences, commit permit, atomic canonical commit, audit, and outbox;
- ambiguous-persistence lookup and reconciliation;
- production of `DecisionResult`.

It is the only module allowed to mutate canonical design.

### 6.5 Rollback Engine

Rollback remains enabled as a separate durable state machine. It creates a new transaction, classifies reversibility, computes a three-way causal inverse against the current head, preserves unrelated later edits, validates and approves the rollback draft, and returns committed, partial compensation, conflict, impossible, or indeterminate.

Rollback must call the same Decision and Commit Engine interface used by ordinary candidates. It cannot create a second canonical mutation path.

### 6.6 Internal seams and adapters

The deep modules accept these internal dependencies rather than constructing them:

- run event store;
- artifact and draft stores;
- provider gateway;
- compiler;
- renderer and validator runners;
- canonical document reader and writer;
- clock, entropy, cost authority, and authorization authorities;
- event transport and durable outbox.

Every remote or persistent seam requires a production adapter and an in-memory/local adapter used by tests. Tests exercise the deep module interfaces, not transport handlers or internal helpers.

## 7. Current code reuse and replacement

### 7.1 Reuse as internal implementation

The implementation should preserve or adapt verified mechanisms already present in:

- `frontier-run`: event reduction, artifact references, branch ledger, idempotent acceptance/commit, materialization, reconciliation, and workspace commit;
- `frontier-authoring`: DesignProgram contracts, parsing, validation, compiler, source maps, and stable candidate operations;
- `frontier-realization`: section composition, budget allocation, generator adapter, and measurable gate repair;
- `frontier-layout`: candidate layout, materialization, geometry projection, and prepublication gates;
- `frontier-planning`, `frontier-portfolio`, `frontier-qualification`, `frontier-refinement`, and `frontier-copy-risk` where their contracts match the v0.2 algorithm;
- product `live-draft`: LocalScene draft overlay, page/slot placement, candidate resource preparation, Keep/Reject plumbing, and revision checks;
- `crystal-ai` JSX-like authoring, tool adapters, and agent-loop logic only through isolated draft adapters.

Reuse is permitted only behind the v0.2 module interfaces. Existing functions do not become competing orchestrators.

### 7.2 Replace as top-level behavior

The current `frontier-draft` use case must stop being the product lifecycle owner. The new flow must remove these product behaviors:

- selecting `directionSet.members[0]` as the answer;
- serial generation fixed to `maxParallelSections: 1`;
- collecting section completions and emitting them only after realization finishes;
- using the development generation profile as the product policy;
- process-only run and artifact durability;
- applying a candidate without the complete v0.2 decision/commit path.

During migration, the legacy route may remain behind an operator-only rollback switch. It may not receive normal product traffic after the new flow passes acceptance.

## 8. End-to-end execution

```text
RunRequest
→ authorize and persist run
→ normalize IntentRevision
→ NoProjectContextAdapter
→ GREENFIELD gate
→ choose strategy
→ create and validate PlanGraph
→ reserve budget, footprint, branch, and worker capacity
→ dispatch dependency-ready WorkUnits
→ framed apply_design_patch tool loop
→ parse typed envelope / constrained JSX-like subtree
→ compile DesignProgram / typed AST
→ calculate readSet, writeSet, touchedClosure, dependency groups, blast radius
→ branch MVCC/CAS apply
→ required group validation
→ publish stable semantic checkpoint
→ repeat until CandidateSet freezes
→ immutable validation DAG and exact barrier
→ bounded measurable repair where eligible
→ Pareto/selection/manual review where required
→ draft preview and acceptance
→ reload authoritative heads
→ classify unchanged / disjoint-safe / overlap / uncertainty / policy change
→ safe rebase and full revalidation, or conflict
→ idempotency lookup and final fences
→ acquire commit permit
→ atomically persist canonical version + transaction + terminal/audit + outbox
→ reconcile ambiguous persistence before any retry
→ emit exactly one RunOutcome
```

Every asynchronous control enters the command router; controls are alternatives, not sequential stages.

## 9. Parallel work and workers

PlanGraph nodes become `WorkUnit`s. A scheduler may dispatch a unit only when:

- every dependency is satisfied;
- predicted footprint does not conflict with in-flight work;
- branch, budget, provider, and worker capacity are atomically reserved;
- the run, intent, context profile, cancel epoch, and base fences are current.

Independent units and portfolio branches may run concurrently. Conflicting units are serialized, split, or replanned. Each dispatched unit has a lease, generation, idempotency key, deadline, and stable checkpoint restore target. A stale worker cannot write, ACK, commit, or publish a preview.

The scheduler must support the policy values defined by the generation algorithm, including up to three parallel branches and four parallel units per branch. These are versioned policy defaults, not hard-coded architecture limits.

## 10. LLM tool protocol

The model emits framed, versioned typed JSON carrying schema version, run and intent fences, frame and operation IDs, base/context-profile hashes, branch identity, temporary-ID namespace, preconditions, dependencies, and bounded payloads.

The semantic operations are:

```text
InsertSubtree | SetProps | Move | Bind | Replace | Remove
```

`InsertSubtree` and `Replace` may contain the constrained JSX-like Design DSL. Partial arguments never mutate a draft. Complete frames return exactly one of:

```text
ACCEPTED | BUFFERED | QUARANTINED | RETRYABLE | REPLAN_REQUIRED | FAILED
```

The compiler is the sole translator from model-authored structures to dependency-closed primitive candidate operations. Direct model writes to LocalScene, workspace state, or canonical design are invalid.

## 11. Streaming and user control

The product exposes three independent channels:

1. `visual heartbeat`: truthful stage/scope activity with `visualHeartbeatMs=750` and no visible silence over 1,000 ms after a session is established;
2. `semantic checkpoint`: a validated dependency-closed draft update published immediately when ready, with coalescing to avoid flicker but no false one-second design-mutation promise;
3. `canonical commit`: the durable atomic document change after validation and required acceptance/approval.

The event protocol includes monotonic sequence, event ID, causal predecessor, run/intent/cancel epochs, branch and checkpoint IDs, and classification as telemetry, preview, or durable fact.

Reconnect supplies the client's last acknowledged sequence. The server performs gap detection, replay, current-state snapshot, and last-stable-checkpoint recovery without repeating completed provider work.

The product transport reuses the repository's contract-first oRPC boundary: start, command, snapshot, and acknowledgment are ordinary authenticated RPC operations; events use its server-stream/SSE encoding with `afterSequence` resume. A broken stream is re-opened from the last durable acknowledgment. The agent protocol is not coupled to a permanently open request, and a second WebSocket control plane is not introduced for this flow. Existing document collaboration may continue to use its separate realtime/Yjs transport.

The command router implements:

```text
STEER | PAUSE | RESUME | CANCEL | RECONNECT | TAKE_OVER |
CANONICAL_DEPENDENCY_CHANGED
```

Every command has legal source states, epoch changes, in-flight behavior, checkpoint behavior, durable events, and exhaustive results. Steering quarantines incompatible late results. Cancel increments its fence before notifying workers. Pause starts no new work and permits no canonical write.

The client must expose stage, affected scope, draft-versus-committed state, stable preview, and available controls. Diagnostic operation logs, validators, conflicts, provenance, and budget use progressive disclosure. Motion is not introduced.

## 12. Design quality, validation, repair, selection, and approval

Visual quality is primarily a generation and selection problem, not a claim produced by a generic critique pass. Before authoring, the Candidate Engine turns the intent and allowed request evidence into an explicit direction contract covering information hierarchy, layout model, density, typography roles, color roles, spacing/radius/elevation scales, component grammar, content realism, required states, responsive targets, and protected constraints. Draft-local tokens and reusable components are created once per branch and referenced thereafter; repeated raw values that belong to one role are normalized before a branch becomes previewable.

When taste is genuinely open, portfolio branches must differ on named, task-relevant direction axes rather than superficial color or radius changes. Within one branch, the system reuses its own provisional grammar consistently. Request-local inspirations are decomposed into scoped observations such as hierarchy, button treatment, density, or layout; they guide a direction without silently copying an entire source. Exact reproduction remains an explicit request class with separate policy and approval.

The generator may use learned model priors and retrieved request-local references, while deterministic checks verify measurable properties. An aesthetic predictor or critique can rank or annotate candidates only as uncertain advisory evidence. It cannot certify beauty, turn an unknown into pass, trigger an unbounded same-model self-polish loop, or override user selection.

The exact validator set and required joins come from the graph manifest. Each required validator returns:

```text
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
```

with applicability, evidence, version/hash bindings, diagnostics, and retry metadata. Required missing, timeout, unsupported, unknown, skipped, or error results never become pass.

The evaluation remains a vector of named constructs, hard failures, regressions, unknowns, review requirements, and uncertainty. There is no overall score that lets aesthetics compensate for a safety or integrity failure.

Repair is allowed only when the failed construct has a measurable diagnostic oracle and the repair child is scope-bounded. It must show strict improvement without regression, oscillation, hidden scope growth, or scalar compensation. Same-model aesthetic self-polish without new independent evidence is not a repair path.

Open-taste portfolios remain available. Zero differentiated eligible candidates fails or degrades explicitly; one proceeds without fake selection; many use the algorithm's Pareto and authorized pairwise/human policy. Recombination creates a new branch and repeats full validation.

Preview supports accept-all, dependency-closed partial accept, reject, steer, cancel, and take-over. Partial acceptance recomputes impact and reruns all applicable validation. Approval binds exact transaction, patch, preview, diff, evaluation, dependencies, read set, policy, grant, revision, destination, reversibility, authority, and expiry.

## 13. Concurrency, commit, and durability

Immediately before commit, reload authoritative heads and classify:

- unchanged or permitted nonnormative change;
- disjoint-safe normative change;
- overlap unsafe;
- semantic uncertainty;
- authority or policy change;
- indeterminate dependency state.

Only disjoint-safe change may rebase automatically, followed by full validation and preview/approval again. Overlap and semantic uncertainty open a conflict workspace. There is no silent overwrite.

The successful commit-permit/CAS acquisition is the linearization point. Cancel before it yields no commit. Cancel after persistence reports the authoritative commit and offers causal rollback.

Canonical commit atomically writes the document version, transaction/idempotency record, terminal/audit event, and enabled outbox obligations. In this repository, that authoritative bundle must be stored inside the same `WorkspaceDoc` transaction as the canonical node mutation; the existing candidate commit ledger is the starting seam, not the complete v0.2 record. A server event-store or analytics projection may catch up afterward, but it cannot be the authority for deciding whether the canonical commit happened. Ambiguous persistence first reads the workspace transaction/idempotency ledger and reconciles projections before retry.

Process-memory stores are test adapters only. Product acceptance requires:

- durable authoritative `WorkspaceDoc` persistence for the atomic canonical bundle;
- a transactional server event store for run/control history and projections;
- durable content-addressed object storage plus owner-scoped metadata for large artifacts and checkpoints;
- reconciliation workers that can rebuild projections from authoritative receipts without duplicating canonical writes.

The repository currently lacks complete production wiring for these seams. Adding it is part of this implementation, not a future placeholder. The implementation plan must choose the concrete adapter from deployable repository infrastructure; a class named `postgres-*`, `s3-*`, or `object-store-*` whose implementation is process memory or a skeleton does not satisfy this requirement.

## 14. Observability and security

Privacy-safe traces cover run, revision, branch, work unit, frame, patch, validator, approval, transaction, rollback step, and command. Required measurements follow the algorithm: heartbeat gaps, checkpoint cadence, late quarantine, cancel-to-stop latency, provider TTFT, tool validity, retries, exhaustion, cost truth, validation coverage, conflicts, rebases, commit latency, ambiguous outcomes, outbox backlog, and stale approvals.

Telemetry classification is monotonic. Raw prompts, design content, model reasoning, secrets, PII, and reference bytes are not copied into logs.

Repeated compiler-integrity, protected-scope, identity-laundering, or commit-invariant violations trip the write-adapter circuit breaker. Open and half-open states allow lookup, reconciliation, audit, and safe reads while denying domain writes.

## 15. Mechanical implementation coverage

Product implementation introduces a generated or mechanically checked coverage manifest. Its inventory is derived by the same graph builder used by the algorithm validator: every bound rectangle, ellipse, or diamond is a node; every bound arrow is an edge; decision, loop, join, machine, and passive-contract metadata is joined from the manifest oracle. It contains one row for every physical graph node, physical graph edge, loop, and passive contract:

```ts
type AlgorithmImplementationCoverageV1 = {
  readonly algorithmId: string
  readonly kind: "NODE" | "EDGE" | "LOOP" | "PASSIVE_CONTRACT"
  readonly disposition:
    | "EXECUTABLE"
    | "CONTRACT_ASSERTED"
    | "DISABLED_BY_PROFILE"
  readonly module: "M" | "A" | "B" | "C" | "RB" | "PROFILE"
  readonly implementationSymbols: readonly string[]
  readonly testIds: readonly string[]
}
```

Rules:

- every `EXECUTABLE` row names at least one implementation symbol and one test;
- every physical edge is inventoried; every decision edge has a scenario or property test proving its guard and target, while deterministic connector edges may share a path/invariant test with their source node;
- every loop test proves counter, limit, deadline, stop condition, and exhausted result;
- every passive contract maps to a runtime schema, type-level assertion, or executable invariant test;
- only the closed disabled-capability set may use `DISABLED_BY_PROFILE`;
- a profile-disabled row names the profile rule that disables it;
- coverage generation fails on missing, duplicate, additive, stale, unbound, or topology-mismatched algorithm IDs;
- no `TODO`, prose-only box, or ignored test counts as coverage.

Many graph nodes may map to one deep implementation symbol, but every graph node and edge remains individually traceable.

## 16. Verification and acceptance

Implementation is complete only when all of the following hold:

1. `node docs/research/design-frontier/validate-algorithm-v0.2.mjs docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw docs/research/design-frontier/algorithm-v0.2-graph-manifest.json` reports `ok: true`, `nodes: 1313`, `edges: 3253`, and no issues for the frozen baseline; calling the helper-only `validate-algorithm-v0.2.cli.mjs` does not count as validation;
2. `node --test docs/research/design-frontier/validate-algorithm-v0.2*.test.mjs` passes the entire frozen oracle, mutation, runtime-contract, and scenario suite; the review baseline is 514 passed, zero failed, zero skipped, and zero todo;
3. coverage manifest validation reports no unexplained graph node, edge, loop, or passive contract;
4. every non-profile-disabled scenario from the algorithm passes through code, not only through the diagram simulator;
5. dedicated tests prove greenfield/no-DS, request-local references, every strategy, portfolio zero/one/many, parallel work, frame buffering/quarantine, semantic checkpoints, pause/resume/reconnect, steer with late result, cancel before/after permit, worker crash restore, validator timeout/missing/error, repair ineligible/exhausted, partial acceptance, approval expiry/revoke/change, safe rebase, semantic conflict, ambiguous commit, crash after commit, and causal rollback with later human edits;
6. slow-provider and unresolved-persistence tests prove a truthful first paint and every subsequent visual heartbeat occur within 1,000 ms after session establishment, while also proving presence cannot advance a durable ACK; checkpoint tests prove immediate publication after dependency-closed validation, and reconnect tests prove no duplicate provider work or canonical mutation;
7. negative tests prove every context-dependent mode terminates as `NEEDS_CONTEXT` before provider dispatch;
8. Memory and bridge workers never start under this profile and settle as `DISABLED_BY_PROFILE` without backlog;
9. full server, client, workspace, renderer, type, lint, and relevant end-to-end checks pass;
10. a clean reviewer compares the diff and coverage report against the frozen sources in the authority order;
11. the legacy product flow receives no normal traffic;
12. there is exactly one canonical commit owner and exactly one terminal run outcome.

Passing tests for an implementation subset is not completion of this profile.

## 17. Delivery structure

Implementation runs in a fresh task and isolated worktree created from the exact selected code baseline. The frozen dossier from the authority order is transferred into that worktree as an explicit, scoped input. Unrelated modified or untracked files from the current checkout must not be copied, committed, reset, or otherwise absorbed into the implementation branch merely because they share the checkout.

The implementation task records the source commit, dossier content hashes, execution-profile ID, and coverage-manifest generator version before changing product code. If any frozen input changes, implementation stops until the change is reviewed and the recorded hashes are updated deliberately.

One main agent owns integration and the coverage manifest. Parallel subagents receive disjoint module ownership and do not edit shared orchestration or contract files without coordination.

Recommended ownership:

- integrator: authoritative contracts, coverage manifest, Run Orchestrator, integration;
- worker B: Candidate Engine, scheduler, workers, tool protocol, DraftBranch;
- worker C: validation, selection, approval, concurrency, commit, rollback;
- worker UI/runtime: client stream, overlay, controls, reconnect, conflict and review surfaces;
- clean reviewers: specification compliance and code quality after each dependency-complete slice.

The implementation plan must order work by dependencies and give every task exact files, failing tests, implementation steps, verification commands, and completion criteria. No agent may replace the algorithm with a smaller architecture because of elapsed time or context pressure.

## 18. Rejected alternatives

### Delete disabled modules from the architecture

Rejected because it changes the orchestrator seam and forces a later rewrite. Typed profile results keep the architecture stable without pretending the disabled capabilities exist.

### Silently skip disabled nodes

Rejected because a jump cannot be distinguished from an accidental bypass. Every disabled node has a manifest disposition and a typed `DISABLED_BY_PROFILE` settlement.

### Patch the existing product draft use case until it resembles v0.2

Rejected because lifecycle ownership would remain distributed between the old serial generator, client preview code, and advanced frontier modules. The new Run Orchestrator becomes the sole top-level flow and reuses existing implementations internally.
