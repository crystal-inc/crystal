# Design Agent Algorithm v0.2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the incomplete v0.1 Excalidraw flowchart with a structurally validated v0.2 algorithm that has one lifecycle, one commit owner, exhaustive branches, recoverable sub-state-machines, and explicit creative-direction logic.

**Architecture:** Build a new isolated v0.2 canvas rather than patching ambiguous v0.1 arrows in place. The run orchestrator calls three deep modules: A returns `ContextResult`, B returns `CandidateSet`, and C alone owns validation, approval, canonical commit, audit/outbox, and `DecisionResult`. A manifest plus a Node validator mechanically checks graph structure before two independent semantic audits and publication.

**Tech Stack:** Excalidraw MCP, `.excalidraw` JSON v2, JavaScript/Node.js for structural validation, `jq` for read-only inspection, Markdown specifications.

**Spec:** `docs/superpowers/specs/2026-08-24-design-agent-algorithm-v0.2-design.md`

## Global Constraints

- Preserve the current full canvas with a named snapshot and local `.excalidraw` export before any replace operation.
- Build and publish an isolated algorithm-only canvas; never upload unrelated project material.
- Use `roughness: 0`, font family 3, minimum font size 14, bound arrows, stable custom IDs, and labelled decision/event edges.
- Only `alg2_c_cm100` may represent a canonical design mutation.
- Awaiting and paused nodes are resumable statuses; only `alg2_m_terminal` emits the single `RunOutcome`.
- No model token/partial frame may mutate a draft or canonical state.
- No inferred latent identity may become a formal fact without the configured authority transition.
- No repair path may use an aesthetic critique as a hard oracle.
- No stale, cancelled, unapproved, unvalidated, or unlicensed path may reach `alg2_c_cm100`.
- Memory, rollback, and bridges run through idempotent outbox/saga state machines after or alongside the authoritative transaction result.
- Every loop must show its counter/budget, deadline, and exhausted exit.
- Motion remains out of scope.

---

## File Map

- Create: `docs/research/design-frontier/algorithm-v0.2-graph-manifest.json` — machine-readable entries, decisions, required guards, terminals, joins, loops, and unique commit owner.
- Create: `docs/research/design-frontier/validate-algorithm-v0.2.mjs` — structural validator for exported Excalidraw JSON.
- Create: `docs/research/design-frontier/algorithm-v0.2-scenarios.md` — trace checklist and recorded outcomes.
- Create: `docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw` — full local v0.2 export.
- Create: `docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2-share.excalidraw` — isolated public-share payload.
- Preserve: `docs/research/design-frontier/frontier-design-agent-executable-algorithm.excalidraw` — v0.1 full backup; do not overwrite.
- Preserve: `docs/research/design-frontier/frontier-design-agent-executable-algorithm-share.excalidraw` — v0.1 isolated audit input; do not overwrite.

---

### Task 1: Structural manifest and failing validator

**Files:**
- Create: `docs/research/design-frontier/algorithm-v0.2-graph-manifest.json`
- Create: `docs/research/design-frontier/validate-algorithm-v0.2.mjs`
- Test input: `docs/research/design-frontier/frontier-design-agent-executable-algorithm-share.excalidraw`

**Interfaces:**
- Consumes: Excalidraw JSON `{ elements: ExcalidrawElement[] }`.
- Produces: process exit `0` only when all manifest invariants pass; JSON report on stdout.

- [ ] **Step 1: Create the manifest with canonical entries and ownership**

Use this top-level structure:

```json
{
  "version": "2.0.0",
  "entries": [
    "alg2_m_start",
    "alg2_a_n00",
    "alg2_b_n000",
    "alg2_c_va000",
    "alg2_async_router",
    "alg2_mm_start",
    "alg2_rb_start",
    "alg2_brf_start",
    "alg2_brr_start"
  ],
  "passiveDeadEnds": [
    "alg2_contract_run",
    "alg2_contract_context",
    "alg2_contract_candidate",
    "alg2_contract_patch",
    "alg2_contract_evaluation",
    "alg2_invariants"
  ],
  "terminalOwner": "alg2_m_terminal",
  "canonicalMutationNodes": ["alg2_c_cm100"],
  "requiredJoins": {
    "alg2_a_retrieval_join": 6,
    "alg2_b_apply_join": 1,
    "alg2_c_validation_barrier": 13
  }
}
```

Initialize `"decisions": []` and `"loops": []`. Tasks 2–7 append their exact nodes and guards as the corresponding executable sections are created; a section is not complete until its manifest entries exist in the same task.

- [ ] **Step 2: Write the validator**

Create the following executable module; keep these exported signatures unchanged when extending it in later tasks:

```js
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);

export function readScene(path) {
  const scene = JSON.parse(readFileSync(path, "utf8"));
  if (scene.type !== "excalidraw" || !Array.isArray(scene.elements)) {
    throw new Error(`Invalid Excalidraw scene: ${path}`);
  }
  return scene;
}

export function buildGraph(scene) {
  const byId = new Map(scene.elements.map((element) => [element.id, element]));
  const labels = new Map(
    scene.elements
      .filter((element) => element.type === "text" && element.containerId)
      .map((element) => [element.containerId, element.text.trim()]),
  );
  const nodes = new Map(
    scene.elements
      .filter((element) => SHAPES.has(element.type))
      .map((element) => [element.id, { ...element, label: labels.get(element.id) ?? "" }]),
  );
  const edges = scene.elements
    .filter(
      (element) =>
        element.type === "arrow" &&
        element.startBinding?.elementId &&
        element.endBinding?.elementId,
    )
    .map((element) => ({
      id: element.id,
      from: element.startBinding.elementId,
      to: element.endBinding.elementId,
      guard: labels.get(element.id) ?? "",
    }));
  const outgoing = new Map();
  const incoming = new Map();
  for (const edge of edges) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    outgoing.get(edge.from).push(edge);
    incoming.get(edge.to).push(edge);
  }
  return { byId, labels, nodes, edges, outgoing, incoming };
}

const issue = (code, detail) => ({ code, detail });

export function validateIds(graph, manifest) {
  const required = new Set([
    ...manifest.entries,
    ...manifest.passiveDeadEnds,
    manifest.terminalOwner,
    ...manifest.canonicalMutationNodes,
    ...manifest.decisions.map((decision) => decision.id),
  ]);
  return [...required]
    .filter((id) => !graph.nodes.has(id))
    .map((id) => issue("MISSING_NODE", id));
}

export function validateDecisionGuards(graph, manifest) {
  const issues = [];
  for (const decision of manifest.decisions) {
    const actual = new Set(
      (graph.outgoing.get(decision.id) ?? []).map((edge) => edge.guard.trim()),
    );
    for (const guard of decision.guards) {
      if (!actual.has(guard)) {
        issues.push(issue("MISSING_DECISION_GUARD", `${decision.id}:${guard}`));
      }
    }
    for (const guard of actual) {
      if (!guard) issues.push(issue("UNLABELLED_DECISION_EDGE", decision.id));
      else if (!decision.guards.includes(guard)) {
        issues.push(issue("UNDECLARED_DECISION_GUARD", `${decision.id}:${guard}`));
      }
    }
  }
  return issues;
}

export function validateReachability(graph, manifest) {
  const seen = new Set(manifest.entries);
  const queue = [...manifest.entries];
  while (queue.length) {
    for (const edge of graph.outgoing.get(queue.shift()) ?? []) {
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return [...graph.nodes.keys()]
    .filter((id) => id.startsWith("alg2_") && !seen.has(id) && !manifest.passiveDeadEnds.includes(id))
    .map((id) => issue("UNREACHABLE_NODE", id));
}

export function validateDeadEnds(graph, manifest) {
  const allowed = new Set([...manifest.passiveDeadEnds, manifest.terminalOwner]);
  return [...graph.nodes.keys()]
    .filter(
      (id) =>
        id.startsWith("alg2_") &&
        (graph.outgoing.get(id) ?? []).length === 0 &&
        !allowed.has(id),
    )
    .map((id) => issue("ILLEGAL_DEAD_END", id));
}

export function validateUniqueCommitOwner(graph, manifest) {
  const actual = [...graph.nodes.keys()].filter((id) =>
    id.includes("cm100"),
  );
  return JSON.stringify(actual.sort()) ===
    JSON.stringify([...manifest.canonicalMutationNodes].sort())
    ? []
    : [issue("CANONICAL_MUTATION_OWNER_MISMATCH", actual.join(","))];
}

export function validateJoins(graph, manifest) {
  return Object.entries(manifest.requiredJoins).flatMap(([id, required]) => {
    const actual = (graph.incoming.get(id) ?? []).length;
    return actual >= required
      ? []
      : [issue("JOIN_INPUTS_MISSING", `${id}:${actual}/${required}`)];
  });
}

export function validateLoops(graph, manifest) {
  return manifest.loops.flatMap((loop) => {
    const backEdge = (graph.outgoing.get(loop.from) ?? []).find(
      (edge) => edge.to === loop.to && edge.guard === loop.budgetLabel,
    );
    const exhaustedEdge = (graph.outgoing.get(loop.from) ?? []).find(
      (edge) => edge.to === loop.exhaustedTarget,
    );
    return [
      ...(backEdge ? [] : [issue("LOOP_BACK_EDGE_MISSING", `${loop.from}:${loop.to}`)]),
      ...(exhaustedEdge
        ? []
        : [issue("LOOP_EXHAUSTED_EXIT_MISSING", `${loop.from}:${loop.exhaustedTarget}`)]),
    ];
  });
}

export function validateBindings(scene) {
  const ids = new Set(scene.elements.map((element) => element.id));
  const issues = [];
  for (const element of scene.elements) {
    for (const target of [
      element.containerId,
      element.startBinding?.elementId,
      element.endBinding?.elementId,
    ]) {
      if (target && !ids.has(target)) {
        issues.push(issue("DANGLING_BINDING", `${element.id}:${target}`));
      }
    }
  }
  return issues;
}

export function validateShapeOverlaps(scene) {
  const shapes = scene.elements.filter(
    (element) => SHAPES.has(element.type) && !element.id.startsWith("alg2_zone_"),
  );
  const issues = [];
  for (let left = 0; left < shapes.length; left += 1) {
    for (let right = left + 1; right < shapes.length; right += 1) {
      const a = shapes[left];
      const b = shapes[right];
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > 2 && overlapY > 2) {
        issues.push(issue("SHAPE_OVERLAP", `${a.id}:${b.id}`));
      }
    }
  }
  return issues;
}

function isReachableWithout(graph, start, target, removed) {
  if (start === removed || target === removed) return false;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const edge of graph.outgoing.get(current) ?? []) {
      if (edge.to === removed || seen.has(edge.to)) continue;
      if (edge.to === target) return true;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return false;
}

export function validateNoBypassToCommit(graph, manifest) {
  const target = manifest.canonicalMutationNodes[0];
  const required = [
    "alg2_c_validation_barrier",
    "alg2_c_ev030",
    "alg2_c_ap_gate",
    "alg2_c_cm020",
    "alg2_c_cm030",
    "alg2_c_cm090",
  ];
  return required.flatMap((gate) =>
    isReachableWithout(graph, "alg2_m_start", target, gate)
      ? [issue("COMMIT_GATE_BYPASS", `required-dominator=${gate}`)]
      : [],
  );
}

export function run(scenePath, manifestPath) {
  const scene = readScene(scenePath);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const graph = buildGraph(scene);
  const issues = [
    ...validateIds(graph, manifest),
    ...validateDecisionGuards(graph, manifest),
    ...validateReachability(graph, manifest),
    ...validateDeadEnds(graph, manifest),
    ...validateUniqueCommitOwner(graph, manifest),
    ...validateJoins(graph, manifest),
    ...validateLoops(graph, manifest),
    ...validateBindings(scene),
    ...validateShapeOverlaps(scene),
    ...validateNoBypassToCommit(graph, manifest),
  ];
  const report = {
    ok: issues.length === 0,
    nodes: graph.nodes.size,
    edges: graph.edges.length,
    issues,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2], process.argv[3]);
}
```

`buildGraph` must map bound text by `containerId`, arrows by `startBinding.elementId`/`endBinding.elementId`, and edge labels by arrow-bound text. Decision validation compares trimmed, case-sensitive edge labels with every guard in the manifest. Reachability starts from all manifest entries. Commit-bypass validation enumerates all paths to `alg2_c_cm100` and requires the dominators `alg2_c_validation_barrier`, `alg2_c_ev030`, `alg2_c_ap_gate`, `alg2_c_cm020`, `alg2_c_cm030`, and `alg2_c_cm090`.

- [ ] **Step 3: Run the validator against v0.1 and confirm failure**

Run:

```bash
node docs/research/design-frontier/validate-algorithm-v0.2.mjs \
  docs/research/design-frontier/frontier-design-agent-executable-algorithm-share.excalidraw \
  docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
```

Expected: non-zero exit. Report must include missing `alg2_*` entries rather than treating v0.1 IDs as valid.

- [ ] **Step 4: Save a diagram checkpoint**

Use Excalidraw snapshot name `before-algorithm-v0.2-rebuild` and export the current scene to the preserved v0.1 full backup if its content hash changed.

---

### Task 2: New isolated canvas, canonical orchestrator, and state algebra

**Files:**
- Create/update: `docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw`
- Update: `docs/research/design-frontier/algorithm-v0.2-graph-manifest.json`

**Interfaces:**
- Consumes: `RunRequest` and async commands.
- Produces: exactly one `RunOutcome`; calls A, B, and C through typed results.

- [ ] **Step 1: Replace the working canvas with a blank isolated v0.2 scene**

After the Task 1 snapshot, clear the working canvas. Create zones:

- orchestrator: `(120,100,11600,2700)`;
- Context Engine A: `(120,3000,3600,15000)`;
- Candidate Engine B: `(3920,3000,3600,15000)`;
- Decision/Commit C: `(7720,3000,4000,15000)`;
- contracts/sub-state-machines: `(120,18300,11600,5200)`.

- [ ] **Step 2: Draw the single orchestrator**

Create these nodes in order:

`alg2_m_start → alg2_m_authorize → alg2_m_intent → alg2_m_call_a → alg2_m_context_gate → alg2_m_call_b → alg2_m_candidate_gate → alg2_m_call_c → alg2_m_result_gate → alg2_m_terminal`.

Required branches:

- context gate: `READY → call B`, `AWAITING → resumable status`, `ABSTAINED → terminal`, `BLOCKED → terminal`;
- candidate gate: `CANDIDATES → call C`, `AWAITING_SELECTION → resumable`, `PARTIAL_VALID → preview terminal`, `ABSTAINED/FAILED → terminal`;
- result gate: `COMMITTED`, `PREVIEW_READY`, `REJECTED`, `CANCELLED_NO_COMMIT`, `CONFLICT_OPEN`, `BLOCKED`, `FAILED_NO_COMMIT`, `INDETERMINATE`, `BRIDGE_PARTIAL` → one terminal owner.

Do not create an orchestrator commit node.

- [ ] **Step 3: Draw canonical status and outcome contracts**

Add separate passive boxes for the exact `RunStatus` and `RunOutcomeCode` unions from the approved spec. Draw resume commands back into `alg2_m_intent`, `alg2_m_call_b`, or `alg2_m_call_c` according to the status; do not point them to `alg2_m_terminal`.

- [ ] **Step 4: Draw the async command router**

Create `alg2_async_router` with independent external entries:

`STEER`, `PAUSE`, `RESUME`, `CANCEL`, `RECONNECT`, `TAKE_OVER`, `CANONICAL_DEPENDENCY_CHANGED`.

Each branch must show legal source states, epoch/fence effect, durable event, and successor. `CANCEL` has two guarded outputs: `before commit permit → CANCELLED_NO_COMMIT`; `after persisted → authoritative COMMITTED + rollback offered`.

- [ ] **Step 5: Export and run structural checks**

Export the partial scene to the v0.2 file. Run the validator. Expected failures are only missing later module IDs; there must be no duplicate commit owner, terminal owner, unlabeled orchestrator decision, or sequential async-command edge.

- [ ] **Step 6: Snapshot**

Save `algorithm-v0.2-orchestrator-complete`.

---

### Task 3: Context Engine A, authority/evidence, creative context, and greenfield bootstrap

**Files:**
- Update: `docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw`
- Update: `docs/research/design-frontier/algorithm-v0.2-graph-manifest.json`

**Interfaces:**
- Consumes: `ContextRequest { grant, intentRevision, selection, baseHeads, requestedPlatforms }`.
- Produces: `ContextResult = READY | READY_WITH_GAPS | AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED`.

- [ ] **Step 1: Draw intake, expansion, retrieval fan-out, and join**

Create `alg2_a_n00` through `alg2_a_n15`, preserving v0.1 responsibilities but replacing the sequential N08–N13 chain with six arrows from `alg2_a_n07` and an explicit `alg2_a_retrieval_join` requiring all required reads to terminate as `VALUE | GAP | ERROR | REDACTED`.

- [ ] **Step 2: Draw complete context decisions**

Add exact guarded outputs:

```text
alg2_a_d05: RESOLVED | AMBIGUOUS | STALE | FORBIDDEN
alg2_a_d16: CONFLICT | NO_CONFLICT
alg2_a_d19: CRITICAL_GAP | COVERED
alg2_a_d22: ENABLED | IRRELEVANT | FORBIDDEN
alg2_a_d31: DECLARED | NOT_DECLARED
alg2_a_d33: SAFE_CANDIDATE | UNSAFE_OR_UNCALIBRATED
alg2_a_d39: FITS | OPTIONAL_OVERFLOW | MANDATORY_OVERFLOW
alg2_a_d43: CHANGED | STABLE | UNVERSIONABLE
alg2_a_d45: READY | READY_WITH_GAPS | AWAITING | ABSTAINED | BLOCKED
```

Create real result/status nodes for every output. Do not encode a missing branch only in node text.

- [ ] **Step 3: Correct formal/latent DS flow**

Draw only:

- `D31 DECLARED → N32 formal fact → N36`;
- `D31 NOT_DECLARED → D33`;
- `D33 SAFE_CANDIDATE → N35 latent candidate → N36`;
- `D33 UNSAFE_OR_UNCALIBRATED → N34 suggestion/abstention → N36`.

Add occurrence collection, feature normalization, token/component clustering, independent evidence, circular-lineage removal, relation classification, risk/coverage, counterexamples, and exact dependency invalidation. Formal fact and latent candidate must use `EvidenceBackedRecord`.

- [ ] **Step 4: Add authority and freshness policy subflow**

Draw property-class authority resolution with outputs `AUTHORITATIVE`, `OBSERVATIONAL`, `CONFLICTING`, `UNDEFINED`, and `STALE`. Show that authority comes from configured source/policy, never from prose content. `UNDEFINED` on a normative requirement awaits input or abstains.

- [ ] **Step 5: Add CreativeContext and inspiration/IP subflow**

Create nodes for reference classification, role/scope assignment, owner/hash/licence/purpose/`doNotCopy`, near/far split, independent pre-reference branch requirement, attribute extraction, creative-direction evidence, similarity escalation, and transform log. Add design-debt assessment with separate `CONSISTENCY` and `QUALITY/DEBT` outputs.

- [ ] **Step 6: Add greenfield bootstrap**

Decision `alg2_a_ds_available` outputs `TRUSTWORTHY_DS`, `LATENT_ONLY`, or `NO_EXISTING_DS`. The last output creates only provisional, draft-local design-language proposals and never mutates the formal DS.

- [ ] **Step 7: Add privacy/licence/cache/retrieval exhaustion exits**

Every retrieval loop shows `contextRound/maxContextRounds`, deadline, cache key dependencies, and exhausted outcomes. Decision-critical redaction produces a coverage gap unless equivalent local typed extraction exists.

- [ ] **Step 8: Export, validate, and snapshot**

Expected: all A decisions and loops pass; no unsafe inference path reaches formal facts or reusable candidates. Save snapshot `algorithm-v0.2-context-complete`.

---

### Task 4: Candidate Engine B, wire protocol, serializable scheduler, streaming, and availability

**Files:**
- Update: v0.2 Excalidraw and manifest.

**Interfaces:**
- Consumes: `IntentContract`, `ContextResult.READY*`, `RunGrant`, `DraftBase`.
- Produces: `CandidateSet` without approval or canonical mutation.

- [ ] **Step 1: Draw strategy and creative-direction branching**

Create controller outputs `DIRECT`, `HIERARCHICAL`, `PORTFOLIO`, `TARGETED_REPAIR`, `ASK`, `ABSTAIN`. Portfolio creates N isolated hypothesis branches or explicitly degrades on zero differentiation. Include independent/reference-exposed direction lineage.

- [ ] **Step 2: Draw PlanGraph and predicted-footprint scheduler**

Create PlanGraph validation, dependency DAG, deadlock/cycle handling, priority ready set, atomic cost reservation, conservative footprint reservation, concurrency cap, and global deadline. Empty ready set while incomplete is a typed deadlock, not arbitrary order.

- [ ] **Step 3: Add the provider egress gate**

Create `alg2_b_egress` immediately before provider dispatch with outputs `ALLOWED`, `LOCAL_ONLY`, `AWAITING_EXPANSION_APPROVAL`, `DENIED`, `ABSTAINED`. Include ACL/tenant, data/instruction separation, injection isolation, secrets/PII, licence/purpose, residency/retention, asset/reference rules, and payload limits.

- [ ] **Step 4: Draw the versioned frame and compiler path**

Create frame states `BEGIN`, `DELTA`, `COMPLETE`, `ERROR`; complete-frame fence outcomes `CURRENT`, `DUPLICATE`, `STALE`, `GAP`, `MALFORMED`, `OVERSIZE`. Only `CURRENT` enters envelope validation.

Expand compiler nodes for schema migration, canonical parse, deterministic temp IDs, typed AST, stable target resolution, component/token contracts, protected scope, identity transition, exact sets, collisions, primitive op DAG, atomic groups, inverse/reversibility, validator plan, and canonical hash.

- [ ] **Step 5: Draw branch-MVCC apply and validation release**

Exact-set collision outputs `DISJOINT`, `SERIALIZE`, `SPLIT`, `REPLAN`, or `CONFLICT`. Atomic draft apply outputs `APPLIED`, `IDEMPOTENT_HIT`, `PRECONDITION_FAILED`, `TRANSIENT_UNKNOWN`, or `REJECTED`. Dependents release only from `APPLIED/IDEMPOTENT_HIT` followed by required group validation.

- [ ] **Step 6: Draw streaming and reconnect semantics**

Separate truthful presence clock from semantic checkpoint clock. Add durable ACK/replay, sequence-gap buffering with bounded window, replay request, snapshot synchronization, and last stable checkpoint. Heartbeat is ephemeral and cannot claim fake progress.

- [ ] **Step 7: Draw retry, fallback, circuit breaker, and crash recovery**

Use typed failure classification and explicit counters for provider attempt, format repair, context refresh, branch repair, and total calls. Add compatible provider fallback with data-route recheck, worker lease expiry, durable checkpoint restore, cost settle/release, and exhaustion outcomes.

- [ ] **Step 8: Draw portfolio zero/one/many and optional recombination**

Zero → failed/partial; one → frozen candidate unless policy requires review; many → shortlist and resumable selection. Recombination is a command creating a new branch and returning through planning/full validation.

- [ ] **Step 9: End B at CandidateSet**

Remove every B approval, final fence, canonical commit, and terminal-owner node. B may emit `CANDIDATES`, `AWAITING_SELECTION`, `PARTIAL_VALID`, `ABSTAINED`, `CONFLICT`, or `FAILED` to M/C.

- [ ] **Step 10: Export, validate, and snapshot**

Expected: B has no path to `alg2_c_cm100` except through M→C; async controls are event entries; all loops have exhausted targets. Save `algorithm-v0.2-candidate-engine-complete`.

---

### Task 5: Decision/Commit Engine C, validation barrier, approval, rebase, and atomic outbox

**Files:**
- Update: v0.2 Excalidraw and manifest.

**Interfaces:**
- Consumes: frozen `CandidateSet`, current grant/policy/dependency heads.
- Produces: `DecisionResult`; owns the sole canonical mutation node.

- [ ] **Step 1: Draw preflight and schema isolation**

Create `VA000`, dependency/read-set freeze, envelope/fence verification, `VA021 MIGRATE_SCHEMA_IN_ISOLATION`, overlay materialization, and impact-integrity decision with explicit failure/block exits.

- [ ] **Step 2: Draw validation DAG and explicit barrier**

Fan out to the 13 validators from v0.1. Each returns `PASS | FAIL | SKIPPED | UNKNOWN | ERROR`. `alg2_c_validation_barrier` waits for all required checks and turns required timeout/error/missing evaluator into blocking unknown/error, never pass.

- [ ] **Step 3: Draw EvaluationVector, oracle conflict, and manual review**

Coverage, hard/soft/unknown separation, circular oracle detection, manual requirements, review request, decision/reject/timeout/cancel/reauthorization, and hard gate must have explicit durable outputs.

- [ ] **Step 4: Draw bounded repair including forbidden paths**

Add repair eligibility `ELIGIBLE | INELIGIBLE`, minimal repair set, off-canon child, full revalidation, per-construct comparison, and `RP050` stops for no gain, regression, oscillation, scope growth, budget, or aesthetic-only critique. Best-known-good with unresolved hard failure can be preview/partial only.

- [ ] **Step 5: Draw candidate eligibility and selection**

Handle zero/one/many eligible candidates. Many uses Pareto and authorized pairwise selection. Tie and uncertain have durable legal outputs. Value-policy request is resumable and supports selection, steer, reject, timeout, and cancel.

- [ ] **Step 6: Draw preview and approval state machines**

Preview commands: accept all, partial dependency-closed accept, reject, steer, cancel, take over. Partial returns through impact calculation and full validation.

Approval commands: request, approve, reject, limits, expire, revoke, cancel. Decision reauthorizes approver. Limits change the hash and return through validation plus new approval requirements.

- [ ] **Step 7: Draw exhaustive concurrency classification**

`CM040` outputs `UNCHANGED`, `NONNORMATIVE_ALLOWED`, `DISJOINT_SAFE`, `OVERLAP_UNSAFE`, `AUTHORITY_OR_POLICY_CHANGED`, `SEMANTIC_UNCERTAINTY`, or `INDETERMINATE`. Safe rebase has one successor: full validation, preview, and applicable approval. Conflict cannot flow directly into safe rebase.

- [ ] **Step 8: Draw idempotency and commit linearization**

`CM000` outputs `HIT`, `IN_FLIGHT`, `MISS`. Final fences include cancel/supersession/grant/policy/approval/hash/read-set/expiry. `CM090` is the linearized permit. Draw cancel-before-permit and cancel-after-persist ordering.

Create exactly one canonical mutation node `alg2_c_cm100`. Its atomic write contains canonical version, transaction/idempotency record, terminal/audit event, and outbox. Then read-after-write verification and ambiguous reconciliation occur before result emission.

- [ ] **Step 9: Export, validate, and snapshot**

Expected: one canonical mutation node, no bypass path, idempotency HIT returns prior result, safe rebase passes full gates, and all required validator failures block. Save `algorithm-v0.2-decision-commit-complete`.

---

### Task 6: Memory, rollback, forward bridge, and reverse bridge state machines

**Files:**
- Update: v0.2 Excalidraw and manifest.

**Interfaces:**
- Consume idempotent outbox commands.
- Produce saga-specific results without changing the authoritative run outcome incorrectly.

- [ ] **Step 1: Draw Memory MM state machine**

Nodes cover outbox claim, authorized event extraction, proposed record, provenance/modality barrier, duplicate/independence, contradiction/supersession, promotion authority, persistence/cache invalidation, retry/dead-letter. Results: `CONFIRMED`, `PROPOSED`, `REJECTED`, `CONFLICT`, `SUPERSEDED`, `EXPIRED`, `PENDING_RETRY`, `NO_OP`.

- [ ] **Step 2: Draw Rollback RB state machine**

Nodes cover request/auth, transaction lookup, per-op reversibility, external effects, exact/conditional/compensating/lossy/irreversible, three-way causal inverse, later disjoint/overlap, full/selective/partial/impossible choices, validation, approval, new atomic commit, compensation recovery, and indeterminate result.

- [ ] **Step 3: Draw forward bridge saga**

Mapping outputs `CURRENT | STALE | CONFLICT | UNKNOWN`; ownership `DESIGN | CODE | SHARED | DETACHED`; transform `EXACT | APPROXIMATED | DROPPED | UNSUPPORTED`. Normative loss blocks or awaits explicit approval. Code resource commit and mapping update are distinct idempotent saga steps with `SUCCEEDED | PARTIAL | CONFLICT | FAILED | INDETERMINATE`.

- [ ] **Step 4: Draw reverse bridge saga**

Verify common base/ownership, semantic delta, exact/multiple/unsupported/conflict routing, reverse draft, full C validation/commit, then mapping update. A code change never writes directly to canonical design.

- [ ] **Step 5: Export, validate, and snapshot**

Expected: no descriptive subflow box is counted as an executable entry; every saga has retry exhaustion, partial success, and recovery options. Save `algorithm-v0.2-submachines-complete`.

---

### Task 7: Contracts, invariants, observability, and terminal legend

**Files:**
- Update: v0.2 Excalidraw and manifest.

**Interfaces:**
- Passive reference boxes consumed by all flow modules.

- [ ] **Step 1: Add complete typed contracts**

Include `RunState/EventHeader`, `EvidenceBackedRecord`, `ContextResult`, `CreativeContext`, `GenerationJob/EgressBundle`, model frame/tool envelope, `DesignAST/PatchSet`, `CandidateSet`, validator result/barrier, `EvaluationVector`, approval binding, transaction, `DecisionResult`, and `RunOutcome`.

- [ ] **Step 2: Add global invariants**

Include unique commit owner, no partial frame mutation, no stale/cancelled commit, no authority from content, no inferred identity laundering, no hard-fail scalar compensation, no provenance-free durable memory, no destructive rollback, no fake cross-system atomicity, no hidden loss, and human steer/pause/cancel/takeover.

- [ ] **Step 3: Add observability and security tripwires**

Show metrics for heartbeat gaps, checkpoint cadence, late quarantine, cancel latency, cost reservations, retry/exhaustion, validation coverage, conflicts/rebases, ambiguous commits, outbox backlog, stale approval, and bridge partials. Repeated integrity violations trip the write-adapter circuit breaker.

- [ ] **Step 4: Add the canonical status/terminal legend**

The legend must exactly match the spec unions. `AWAITING_*`, `PAUSED`, `CONFLICT`, and `RECONCILING` are statuses unless the run deliberately emits a corresponding terminal outcome such as `CONFLICT_OPEN` or `INDETERMINATE`.

- [ ] **Step 5: Export and run the full validator**

Expected: exit `0`; no missing/dangling IDs, no unlabeled decisions, no overlaps, and no extra terminal or commit owners.

---

### Task 8: Scenario traces and property checks

**Files:**
- Create: `docs/research/design-frontier/algorithm-v0.2-scenarios.md`
- Read: exported v0.2 `.excalidraw` and manifest.

**Interfaces:**
- Consumes graph paths and guards.
- Produces a table with scenario, path, expected canonical mutation, expected result/status, and pass/fail.

- [ ] **Step 1: Record the required scenarios**

Create rows for all scenarios in spec section 11. For each row list exact node IDs and guards. No row may say only “handled”; it must demonstrate a graph path.

- [ ] **Step 2: Add commit-safety property checks**

Programmatically assert:

- every path to `alg2_c_cm100` includes validation barrier, hard gate, approval gate, final fences, read-set validation, and commit permit;
- removing `commit` capability makes commit unreachable;
- cancel-before-permit makes commit unreachable;
- context `BLOCKED/ABSTAINED` makes B and C unreachable;
- latent unsafe branch cannot reach formal fact or reusable candidate;
- required validator `ERROR/UNKNOWN` cannot reach commit;
- semantic conflict cannot reach safe-rebase success without a new validated branch.

- [ ] **Step 3: Add liveness property checks**

Assert every resumable status has at least one command-driven resume/cancel path, every retry loop has an exhausted exit, every branch can reach a terminal or resumable status, and every outbox command reaches success/partial/failure/dead-letter.

- [ ] **Step 4: Run and record results**

Run the validator and paste its JSON summary plus scenario pass table into the scenario file.

---

### Task 9: Independent semantic audits and repair loop

**Files:**
- Audit: v0.2 share export, spec, manifest, scenario results.

**Interfaces:**
- Produces two independent verdicts and a reconciled blocking list.

- [ ] **Step 1: Perform the context-aware audit**

Review v0.2 against the approved spec, source algorithms 35–37, decision register, and red-team catalogue. Report P0–P3 with node IDs and counterexamples.

- [ ] **Step 2: Dispatch a clean-context audit**

Use a new agent with `fork_turns: none`. Give it only the v0.2 share file, spec, manifest, and scenario results. Require reconstruction from graph and a verdict `complete | conditionally complete | incomplete`.

- [ ] **Step 3: Repair every P0/P1 graph defect**

Modify the canvas and rerun structural/scenario checks after each repair batch. P2 conceptual parameters may remain versioned policy only when the graph explicitly represents that boundary.

- [ ] **Step 4: Repeat clean audit if any executable edge changed**

Do not reuse the earlier clean agent's conclusions as proof. The final clean review must target the final content hash.

---

### Task 10: Safe publication and restoration

**Files:**
- Finalize: `frontier-design-agent-executable-algorithm-v0.2.excalidraw`
- Finalize: `frontier-design-agent-executable-algorithm-v0.2-share.excalidraw`

**Interfaces:**
- Produces an algorithm-only Excalidraw URL and local backups.

- [ ] **Step 1: Export the final full isolated scene**

Save the exact audited scene and calculate SHA-256. Record the hash in the scenario/audit result.

- [ ] **Step 2: Build the public share payload**

Include only v0.2 algorithm elements and bound labels. Validate zero dangling bindings and zero unrelated elements.

- [ ] **Step 3: Publish the isolated URL**

Use Excalidraw URL export only while the isolated scene is active. Never publish the prior full project canvas.

- [ ] **Step 4: Restore the user's full private canvas if required**

Restore from `before-algorithm-v0.2-rebuild` after publication, or leave v0.2 active when the user explicitly prefers the clean algorithm canvas. In either case preserve both local exports.

- [ ] **Step 5: Final handoff**

Report URL, local file paths, scene hash, validator summary, scenario summary, both audit verdicts, remaining policy parameters, and whether the private canvas was restored.
