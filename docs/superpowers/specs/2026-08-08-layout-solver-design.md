# Layout Solver — design

**Date:** 2026-08-08
**Status:** approved
**Consumes:** `2026-08-08-product-generation-path-design.md`,
`2026-08-08-per-section-realization-design.md`, and
`2026-08-08-gate-repair-edge-design.md`.
**Produces for:** `2026-08-08-presentation-and-edit-capture.md`.

---

## 1. Purpose

The model states layout intent. A deterministic solver produces the native geometry used by
placement, rendering, and qualification.

Today the compiler deliberately lowers `hug` and `fill` extents to zero. The renderer later runs
`SceneGeometryProjection`, but that geometry is transient: it is not returned as the candidate
snapshot and therefore cannot be the geometry inspected by Tier A/Tier B. Connecting the existing
gate-repair edge directly to that state would let qualification inspect compiler placeholders while
the canonical PNG depicts a later layout.

This slice closes that gap in two phases. A generated-only projection is promoted into canonical
candidate operations before placement, so compiler placeholders cannot determine placement. After
placement, a full-scene projection produces a separate derived layout artifact. The authored
post-placement snapshot remains replay and protected-node authority; the derived resolved snapshot
is the geometry rendered and inspected by layout-applicable gates.

The slice is a correctness projection, not a taste optimizer. It does not add Cassowary, integer
programming, collision-based aesthetic search, a visual judge, or any score. The evidence supports
separating relational intent from coordinates; it does not establish a new UI-specific optimizer.

---

## 2. Scope

### In scope

- one strict, hash-closed layout-solver policy;
- isolated materialization of compiler output against the frozen target;
- projection of generated candidate subtrees through the renderer's existing
  `SceneGeometryProjection` stages;
- fail-closed, bounded convergence;
- reification of the resulting generated-node transform patches as canonical candidate
  `updateComponent` operations;
- exact replay proving those operations reproduce the pre-placement solved candidate geometry;
- placement binding after the solved operations and before its terminal placement suffix;
- a second, full-scene derived projection after placement, hash-bound to the authored placement
  snapshot without representing derived host reflow as an authored operation;
- a hash-bound canonical-render transport that consumes pre-solved geometry without silently
  replacing it;
- a distinct prepublication evidence contract that carries no fabricated Tier A/Tier B outcome;
- explicit authored and resolved scene views for qualification;
- a concrete `CandidateGatePipelinePort` composition that calls the shared
  `evaluateCandidateGates` helper;
- typed failures, immutable evidence, exact hashes, deadlines, mutation tests, and offline
  integration tests.

### Out of scope

- changing the model-authored `DesignProgramV1`;
- inferring a different auto-layout structure from pixels or coordinates;
- optimizing aesthetics, overlap, alignment, density, or quality beyond existing engine semantics;
- candidate ranking, recommendation, or selection;
- modifying gate-repair targeting, eligibility, budget authority, or its one-round limit;
- copy-risk policy or decision making;
- P7, A13, or source repair;
- durable artifact publication or workspace commit;
- implementing a server/browser renderer transport that does not yet exist;
- visible editor mutation;
- changing renderer or engine layout semantics. Adding an explicit projection-environment injection
  boundary does not change the existing default behavior.

The composition adapter is production code, but it is registered only when every required runtime
port has a real binding. In particular, the current headless export skeleton is not represented as
a canonical candidate renderer.

---

## 3. Existing authority and mechanisms

The slice reuses the following authorities instead of duplicating them:

- `compileDesignProgram` produces `DesignProgramCompilationV1 { operations, sourceMap }`;
- compiler lowering emits explicit auto-layout intent and uses zero only for unresolved `hug`/`fill`
  geometry;
- `SceneGeometryProjection` owns intrinsic-text, auto-layout, constraint, group-resize, and auto-fit
  projection and already has a bounded multi-pass convergence model;
- `CandidateMaterializationPort` replays operations in an isolated workspace;
- `bindCandidatePlacement` owns placement derivation, cumulative replay, binding closure, and its
  independent second replay;
- canonical render readiness owns resource acknowledgement, render settling, and capture;
- `evaluateCandidateGates` is the only Tier A/Tier B report authority;
- `CandidateGatePipelinePort` is the one seam both initial and repaired programs already use.

The layout slice may adapt these mechanisms. It may not reimplement their semantics.

---

## 4. Core decisions

### D1 — solve generated subtrees only

The first materialization hydrates the frozen target and appends compiler operations under
`candidate-create` authority. The solver's read view contains only native ids proven to be generated
by the compiler source map. Its roots are the generated nodes whose generated parent is absent.

Frozen host nodes remain present so immutable resources and graph decoding are realistic, but they
are invisible to the projection read view and ineligible for patches. A projection that names a
foreign, frozen, missing, duplicated, or non-generated id is rejected.

This prevents layout solving from becoming an unreviewed workspace mutation or from reflowing the
user's existing document.

### D2 — use the existing geometry projection with an explicit environment

The solver uses `SceneGeometryProjection`; it does not reproduce `resolveAutoLayout`, text layout,
constraints, auto-fit, or stage ordering in the server feature.

`SceneGeometryProjection` currently accepts stages and a pass ceiling, while its default text stage
reads module-global Canvas measurement, `Intl.Segmenter`, and locale-sensitive id ordering. Those
ambient inputs cannot support a deterministic server claim. The renderer therefore gains an
explicit projection-environment boundary covering:

- text measurement;
- grapheme segmentation plus its Unicode/algorithm version;
- font-coverage and fallback-run resolution;
- auto-layout text-baseline resolution;
- code-unit id ordering;
- the exact default-stage set and order.

Existing renderer callers retain their current defaults. The frontier adapter must supply the
frozen deterministic environment and must refuse an ambient fallback.

The layout-solver policy binds only geometry semantics:

- solver version;
- exact maximum pass count;
- geometry-projection adapter binding;
- text-metric profile;
- font-coverage/fallback profile;
- baseline-oracle profile;
- grapheme and ordering profile;
- generated-only and full-scene projection stage ceilings;
- bound materialization adapter used for the pre-placement replay proof.

Placement, render, evidence, and factory context belong to the later gate-pipeline binding, not the
solver policy. This avoids invalidating a geometry solution when an unrelated downstream adapter
changes.

The first supported text-metric profile is an explicit deterministic server profile. It must never
silently switch to a DOM, `OffscreenCanvas`, platform-font, ambient ICU, or host-specific metric
source. Its coverage/fallback behavior must not depend on the mutable renderer font registry,
HarfBuzz load state, or an in-flight font load. If the runtime cannot provide the exact bound
environment, projection fails with a typed configuration failure. Its baseline oracle must use the
same explicit text environment and never read the renderer's global active text-layout source. A
future real-font profile is a new binding and policy, not an implementation detail.

### D3 — projection changes geometry, not intent

Every accepted projection patch must:

- name one generated native node;
- change only the `transform` component;
- carry a complete finite transform;
- preserve node id, type, name, parent, sibling order, layout config, text, visual components,
  resources, and source-map identity;
- stay within the native candidate coordinate and size bounds.

Patches are emitted in original generated-node insertion order. Each becomes one canonical
`updateComponent` operation. These operations are appended after the compiler's creation/text/style
operations. The placement binder later appends the terminal placement suffix.

The solver must not rewrite the `DesignProgramV1`, its source map, or the compiler diagnostics. It
returns a solved compilation view whose operations are the compiler operations plus geometry
operations and whose source map is byte-for-byte the compiler source map.

### D4 — replay is the proof

After projection, the solver re-materializes the solved operations from the original frozen target
under `candidate-create` authority. Success requires exact equality of:

- generated root order;
- generated node identities;
- canonical solved snapshot hash;
- generated-subtree hashes;
- source-map coverage;
- the normalized geometry patch set.

The in-memory projected graph is not itself authoritative. Only the independently replayed solved
operations are. A patch that cannot survive the shared operation interpreter is rejected.

The pre-placement solution hash closes over the solver-policy hash, projection and materialization
bindings, program hash, original compilation hash, frozen snapshot/resource hashes, ordered
generated ids and roots, ordered geometry operations, solved-operations hash, generated-subtree
hashes, pass count, and projection diagnostics. It does not include placement, render, or evidence
bindings. Removing or changing any member changes the solution hash.

### D5 — placement consumes pre-solved operations

`bindCandidatePlacement` receives the solved creation artifact, the original source map, frozen
target snapshot/resources, and the existing placement authorization. Its cumulative artifact is:

```
compiler creation/style/text operations
geometry updateComponent operations
terminal placeCandidateRoot operations
```

No geometry operation may appear after the first placement operation. The placement binding and
authored post-placement snapshot therefore close over the generated-only solution. The pipeline
verifies the returned cumulative artifact, placement binding, authored snapshot, and every
advertised hash before the second projection.

The placement integrity check follows the authorization kind. A top-level root must remain a page
root. A child-slot root must be a direct child of the authorized parent at the authorized terminal
slot/order; it must not be rejected merely because its `parentId` is non-null.

### D6 — post-placement projection is derived evidence

Generated-only solving cannot finalize a legal child-slot placement under horizontal or vertical
host auto-layout. The placement operation intentionally carries `position: null`; the host layout
determines the root's position and may derive new transforms for existing siblings or a hugging host
container.

After placement, the pipeline runs `SceneGeometryProjection` over the complete authored placement
scene with the same explicit projection environment. The projection boundary returns patches, not
a trusted resolved snapshot. The pipeline validates and normalizes those patches, independently
applies them to a fresh parsed clone of the authored snapshot, and constructs a strict
`ResolvedLayoutEvidenceV1` containing:

- the authored post-placement snapshot hash;
- native resource hash;
- solver-policy, projection-binding, and text/coverage/baseline/grapheme/ordering profile hashes;
- ordered transform patches for the complete scene;
- pass count and bounded diagnostics;
- resolved snapshot and resolved snapshot hash;
- a resolved-layout evidence hash.

The resolved snapshot is not a candidate operation replay and never replaces the authored snapshot.
Exact closure requires identical node order, ids, types, names, parents, sibling topology, and every
non-transform component between authored and resolved snapshots. Only transforms may differ. Every
patch names exactly one existing node, carries one complete finite transform, appears at most once,
and changes that transform. Every changed transform has exactly one patch, every patch has exactly
one changed transform, and independently applying the normalized ordered patch list to the authored
snapshot must produce the exact resolved snapshot and hash. Foreign, duplicate, no-op, partial, or
unapplied patches fail closed. A transform change on a frozen host node is derived reflow in this
ephemeral artifact; it must never appear in the candidate operation stream or placement binding.

The hash chain is:

```
compiler operations
  -> generated-only solution operations
  -> authored placement snapshot / placement binding
  -> resolved layout evidence
  -> canonical render binding
  -> prepublication gate report
```

### D7 — render may consume resolved geometry, never replace it

The current server has no honest server-callable canonical candidate renderer. This slice defines a
bound `PreSolvedCandidateRenderPort`; it does not label another renderer as equivalent.

The port receives the exact resolved snapshot and hash, its base authored snapshot hash, resources
and resource hash, ordered candidate roots, pre-placement solution hash, resolved-layout evidence
hash, a strict `PreSolvedCandidateRenderPolicyV1` and its hash, abort signal, and remaining deadline.
The render policy closes over scale, candidate-root viewport/crop and bounds, background, and PNG
output/color-space semantics. A successful response repeats every layout commitment and the exact
render-policy hash, then returns canonical PNG bytes plus its digest and renderer identity.

The port contract forbids geometry projection with a different metric profile. A host may verify
that the supplied geometry is settled under the bound environment, but it may not return a render
after changing the supplied snapshot. Hash/proof mismatch, hidden re-solve, invalid PNG, timeout,
cancellation, or renderer failure is terminal for that gate evaluation.

This contract is intentionally stronger than the current rasterizer API. The actual host transport
is deferred until it can meet the contract. The pipeline remains unregistered rather than falling
back to a screenshot, HTML renderer, editor canvas, or export skeleton.

### D8 — prepublication evidence is not commit qualification

The existing commit `QualificationEvidence` already contains a completed
`CandidateQualificationResultV1`, while `CandidateDecisionManifestV1` currently allows only
`gates: 'ok' | 'failed'`. It cannot honestly be constructed before the gate evaluator runs.

This slice introduces a distinct discriminated `PrepublicationQualificationEvidenceV1` and a
manifest gate state `not-evaluated`. A prepublication candidate seed carries policy, copy-risk,
lineage, and `floor: { kind: 'not-evaluated' }`, but no fabricated Tier A/Tier B pass booleans or
findings.

The shared evaluator accepts an explicit phase:

- `prepublication` requires `gates: 'not-evaluated'`, uses the prepublication seed, and skips only
  the self-referential A9/A12 predicate that asks whether gates already succeeded;
- `commit` retains the existing full candidate qualification result, requires terminal gate
  accounting, and preserves all current commit checks.

The returned `CandidateGateEvaluationV1` includes its phase. The Gate Repair edge accepts only a
`prepublication` report. A later publication step, outside this slice, records the real Tier A/Tier
B result and `gates: 'ok' | 'failed'`; placeholders are forbidden.

The prepublication evidence builder is concrete and hash-bound. Its factory closes over immutable candidate
context that cannot fit in `CandidateGatePipelinePort.evaluate`:

- principal and owner/run scope;
- task and task ref;
- context and context ref;
- discipline policy;
- frozen target snapshot and native resources;
- placement authorization and logical page id;
- candidate, lineage, copy-risk, plan, dependency, diversity, usage, and decision-manifest
  template data;
- artifact ids and expiry used for ephemeral content-addressed refs.

Per evaluation it receives the program, solved cumulative operations, source map, placement
binding, authored placement snapshot, resolved layout evidence, resources, canonical PNG,
pre-placement solution, render policy, and their hashes. It constructs strict content-addressed
commitments for the dynamic values and returns complete `PrepublicationQualificationEvidenceV1`.

The commitments are in-memory evidence for this evaluation, not durable publications. The builder
recomputes task/context/resource/dynamic digests and refuses mismatches. All carried refs must share
the principal's tenant/workspace/owner and the same run. Operations, placement, authored snapshot,
resolved layout, source map, decision manifest, and canonical render must describe the exact values
placed in evidence.

The builder does not decide copy risk, fabricate a human floor, or claim a gate outcome. Existing
copy-risk/lineage/template facts are inputs bound at factory construction.

The factory parses, clones, and freezes the complete context and computes one
`prepublicationContextHash` over every member. The evidence-builder binding includes that hash.
Changing principal, run scope, task, context, authorization, candidate seed, template fact, time,
expiry, frozen snapshot, or resources changes the binding.

### D9 — qualification opens authored and resolved scenes

Qualification exposes two named views; there is no ambiguous single `scene.graph`:

- `authored` hydrates the exact binder snapshot and supplies source-map, graph/placement integrity,
  operation bounds, protected-node, placement-chain, replay-closure, editability-topology, and
  authored round-trip evidence;
- `resolved` hydrates `ResolvedLayoutEvidenceV1.resolvedSnapshot` and supplies Tier B geometry,
  world-bounds, clipping, background ancestry, density, and image-dominance evidence.

Before any detector runs, qualification verifies both resource closures and round trips, the full
resolved-layout evidence hash, authored→resolved topology/non-transform equivalence, and canonical
render provenance to the resolved snapshot/evidence hash plus the exact
`PreSolvedCandidateRenderPolicyV1` hash carried by evidence. A new resolved-projection closure check
owns this proof; A6 remains an operation-only protected-node check.

### D10 — one concrete gate-pipeline composition

`createLayoutCandidateGatePipelineAdapter(context, dependencies)` returns the production
`CandidateGatePipelinePort` implementation. Its `bindingHash` is derived once from the parsed
layout-solver policy hash, placement/render/evidence bindings, stage ceilings,
`prepublicationContextHash`, and a versioned `PrepublicationGateEvaluatorBindingV1`. That evaluator
binding transitively names the gate-report contract version, authored/resolved scene contract,
prepublication phase-routing semantics, Tier A runner version, and Tier B runner/context/registry/
calibration/routing composition version. Tier B detector identities and versions remain closed by
the bound discipline policy; the evaluator binding closes the code that interprets them. It is not
derived from `GateRepairPolicy`, whose `gatePipelineBindingHash` stores this already-computed value;
this avoids a hash cycle.

The parsed render-policy hash is also a direct member of the top-level binding and of the dynamic
render/evidence commitments. Changing scale, viewport/crop, bounds, background, output, or color
space therefore changes the approved pipeline identity; it cannot change the PNG under the same
gate-pipeline binding.

The stage ceilings are a strict `CandidateGatePipelineStageCeilingsV1` with positive safe-integer
milliseconds for initial materialization, generated projection, solved replay, placement, resolved
projection, render, evidence construction, and qualification. The exact object and its hash are
members of the top-level binding. Solver pass ceilings remain geometry-policy members and are not
used as substitutes for wall-clock stage ceilings.

For each call it performs:

1. parse and snapshot `program`, `compilation`, and deadline;
2. solve and replay generated geometry;
3. bind solved placement through the existing two-replay binder;
4. project the complete authored placement scene into resolved layout evidence;
5. render the exact resolved snapshot;
6. construct complete prepublication evidence;
7. call the shared `evaluateCandidateGates(..., 'prepublication')` exactly once;
8. require, parse, freeze, and return the exact prepublication gate report.

The adapter itself never calls gate-repair targeting or a section generator. The existing repair
edge calls this same instance once for initial evaluation and, only when authorized, once for the
repaired full program.

No stage catches a failure and substitutes a partial snapshot, stale render, previous report, or
empty findings list.

### D11 — deadline and cancellation are monotonic

The caller supplies one positive safe-integer deadline budget. The pipeline snapshots a monotonic
start and passes only the floor of the remaining budget to each stage. Every async port call is raced
against the smaller of the remaining pipeline time and its frozen stage ceiling. Only a port whose
contract accepts an `AbortSignal` is actively aborted; the pre-solved render port does. Existing
local materialization, placement, and qualification calls are not falsely described as cancellable:
their late results are ignored and their own disposal still runs. Synchronous projection/evidence
steps are bounded by parsed node/patch/pass limits and check the monotonic deadline immediately
before and after execution.

The composition guards atomic sub-stages rather than treating generated solving as one opaque call.
After initial materialization succeeds, a post-stage checkpoint must pass before generated
projection starts; after projection, another checkpoint must pass before solved replay starts. The
same rule separates placement, resolved projection, render, evidence, and qualification. A timeout
or late ignored result therefore cannot start the next sub-stage.

A deadline that is already exhausted prevents the next stage from starting. Timers are cleared.
Late results are ignored. Cancellation and timeout do not publish evidence and do not become gate
findings. External messages are bounded before entering a typed failure.

### D12 — failures stay outside the gate report

Layout pipeline failures are operational failures, not Tier A/Tier B findings. The adapter throws a
bounded `CandidateGatePipelineError` carrying one exact reason; the existing gate-repair edge maps
that throw to its existing typed pipeline-failure outcome.

Reasons distinguish at least:

- invalid policy, context, program, or compilation;
- binding mismatch;
- materialization rejection;
- invalid generated-source mapping;
- metric-profile unavailable;
- projection non-convergence;
- illegal or out-of-bounds geometry patch;
- solved replay mismatch;
- placement rejection or binding mismatch;
- render timeout, cancellation, rejection, invalid result, or proof mismatch;
- evidence construction or binding failure;
- qualification evaluator failure;
- deadline exhausted.

No reason carries raw model content, artifact bytes, PNG bytes, stack traces, or unbounded host
messages.

---

## 5. Contract shape

The implementation adds strict contracts for:

- `LayoutSolverPolicyV1` and `hashLayoutSolverPolicy`;
- `LayoutSolutionV1` and `hashLayoutSolution`;
- `SolvedDesignProgramCompilationV1`;
- `ResolvedLayoutEvidenceV1` and `hashResolvedLayoutEvidence`;
- the frozen deterministic `ProjectionEnvironmentV1`, including metric, font-coverage/fallback,
  baseline-oracle, grapheme, ordering, and stage-profile identities;
- `CandidateGeometryProjectionPort` and its exact result/failure union;
- `CandidatePlacementPipelinePort` wrapping `bindCandidatePlacement`;
- `PreSolvedCandidateRenderPolicyV1` and its canonical hash;
- `PreSolvedCandidateRenderPort`;
- `PrepublicationQualificationContextV1`;
- `PrepublicationQualificationEvidenceV1`, whose decision manifest and floor are explicitly
  `not-evaluated`;
- `QualificationEvaluationPhaseV1`, including a phase discriminator in the returned gate report;
- `PrepublicationGateEvaluatorBindingV1`, covering report/scene/phase/Tier-A and Tier-B
  composition versions;
- `CandidateGatePipelineStageCeilingsV1` and its canonical hash;
- `CandidateGatePipelineErrorReasonV1`.

All serialized contracts reject unknown keys, accessors, sparse arrays, unsafe integers, non-finite
numbers, duplicate ids, invalid digests, invalid datetimes, and hash mismatches. Parse functions
return deep snapshots rather than caller-owned views.

The geometry projection and placement ports expose `bindingHash`. The existing materialization port
is wrapped in a bound adapter rather than treated as self-identifying. The render and evidence
builder bindings are required even though their factories close over context. The evidence-builder
binding closes over `prepublicationContextHash`; the top-level pipeline binding closes over the
layout policy plus placement, render, evidence, context, stage-ceiling, and prepublication-evaluator
bindings without reading or hashing `GateRepairPolicy`.

The contracts keep authored and resolved state visibly separate. No field named only `snapshot`,
`scene`, or `graph` may stand for both. `ResolvedLayoutEvidenceV1` always names its authored base and
its derived resolved result, and a qualification scene bundle always exposes `authored` and
`resolved` views.

---

## 6. Determinism and repeatability

For identical parsed policy, context, program, compilation, frozen snapshot/resources, explicit
projection environment, and port bindings:

- generated id/root order is identical;
- generated-only and full-scene projection pass counts and ordered transform patches are
  identical;
- solved operations and snapshot hashes are identical;
- placement operations, binding, and authored post-placement snapshot hashes are identical;
- resolved-layout evidence, resolved snapshot, and their hashes are identical;
- render request identity is identical;
- evidence commitments are identical because `nowIso` and expiry are frozen in factory context
  rather than reread during a call;
- the gate report is the shared evaluator's deterministic result over that evidence.

The frontier projection path never consults ambient Canvas, `OffscreenCanvas`, DOM fonts,
`Intl.Segmenter`, the mutable renderer font registry/HarfBuzz load state, locale collation, or
the global active text-layout source, or runtime default-stage discovery. Tests replace or perturb
those ambient facilities and must observe the same hashes. Existing non-frontier renderer callers
may continue to use the compatibility defaults.

Model-output determinism is neither assumed nor claimed. This slice is deterministic after one
recorded `DesignProgramV1` exists.

---

## 7. Security and mutation boundary

- Model-authored ids never select frozen host nodes for projection.
- Projection receives only an isolated graph hydrated from a parsed snapshot, never a write-capable
  workspace or page. Its output is treated as untrusted patches and validated before replay or
  evidence construction.
- Only the shared materializer and placement binder may interpret candidate operations.
- The pipeline never commits to the user's workspace and never publishes an artifact/event.
- All factory context is parsed, cloned, and frozen before the first async boundary.
- Returned port values are untrusted and reparsed before use.
- The pipeline does not log prompts, text content, artifact bytes, PNG bytes, or raw exceptions.
- Binding hashes prevent substituting a different solver, metric profile, materializer, placer,
  renderer, evidence builder, or frozen prepublication context under an approved gate policy.
- Derived full-scene host transforms can exist only inside resolved layout evidence. They cannot be
  converted into candidate operations or accepted as authored placement state.

---

## 8. Testing

Unit and property tests cover:

- policy and solution exactness, hash closure, deep snapshotting, and boundary values;
- projection-environment exactness and binding of metric, font-coverage/fallback, grapheme,
  baseline oracle, code-unit ordering, and exact stage-set identities;
- generated-source-map order permutations and duplicate/foreign/missing mappings;
- nested `hug`/`fill`, wrapping, `alignSelf`, constraints, auto-fit, and intrinsic text;
- deterministic repeat and a forced non-convergent projection;
- ambient Canvas, `OffscreenCanvas`, `Intl.Segmenter`, font-registry/HarfBuzz load-state, active
  text-layout source, and locale mutations that cannot affect the frontier projection result;
- refusal of host-node patches, non-transform patches, partial transforms, NaN/infinity, and bounds;
- geometry-operation order before placement and no operation after the terminal placement suffix;
- independent replay equality and mutations of every solution-hash member;
- top-level and child-slot placement under no-layout, horizontal, and vertical parents, including
  exact parent/slot/order validation and rejection of the former `parentId === null` assumption;
- placement result/hash validation and authored snapshot closure;
- full-scene projection closure, allowing derived host transform changes while rejecting every
  topology, order, identity, type, name, resource, or other non-transform change;
- independent application of normalized full-scene patches, exact changed-node/patch bijection,
  and rejection of duplicate, foreign, partial, no-op, or unapplied patches;
- renderer request identity and refusal of forged authored, resolved, solution, layout-evidence, or
  render-policy/render hashes;
- evidence ref scope, digest closure, dynamic-ref/candidate-field correlation, immutable time, and
  mutation of every frozen context member;
- prepublication evidence that contains no Tier A/Tier B outcome, accepts only
  `gates: 'not-evaluated'`, and rejects terminal or fabricated floor data;
- evaluator phase routing: prepublication skips only the self-referential A9/A12 terminal predicate,
  commit preserves the existing strict terminal checks, and reports carry the correct phase;
- authored/resolved qualification routing: operation, replay, placement, protection, source-map,
  and editability checks use authored state, while geometry, clipping, backgrounds, density, and
  image-dominance use resolved state;
- deadline before every stage, thrown/invalid/late port results, and bounded failures;
- strict positive-safe-integer millisecond stage ceilings, canonical hash closure, and checkpoint
  refusal between initial materialization → generated projection → solved replay.

The offline integration test uses the real compiler, real workspace materialization adapter, real
generated-only and full-scene geometry projection adapters, real placement binder adapter, real
evidence builder, and shared `evaluateCandidateGates`. It exercises both top-level and child-slot
authorizations. Only the unavailable canonical-render host transport is a strict fake.

High-value mutation proofs include:

- bypassing the solver lets compiler zeros reach placement and fails;
- widening the projection read to frozen host nodes fails;
- removing any patch-field/id/bounds guard fails;
- moving geometry operations after placement fails;
- accepting the in-memory graph without replay fails;
- using generated-only geometry as final child-slot geometry fails;
- persisting derived host reflow as candidate operations fails;
- mutating resolved topology or any non-transform component fails;
- changing the renderer's resolved snapshot, authored-base hash, solution hash, or layout-evidence
  hash fails;
- changing any scale, viewport/crop/bounds, background, output, or color-space render-policy member
  without changing the render-policy and pipeline hashes fails;
- building evidence from an unsolved, pre-placement, or ambiguously named snapshot fails;
- fabricating a successful qualification result before gate evaluation fails;
- accepting a commit-phase report at the Gate Repair edge fails;
- replacing `evaluateCandidateGates` with a local report fails;
- changing the report, authored/resolved scene, prepublication phase, or Tier A runner version
  without changing the evaluator binding fails;
- changing Tier B runner/context/registry/calibration/routing composition without changing the
  evaluator binding fails;
- omitting any policy, adapter, stage ceiling, frozen-context member, or evaluator binding from the
  applicable binding hash fails;
- allowing a second evaluation inside one port call fails.

No test asserts aesthetic quality, prose, or a renderer implementation that is not present.

---

## 9. Acceptance boundary

The slice is complete when:

1. Compiler placeholders cannot reach placement, canonical render, or qualification.
2. Existing `SceneGeometryProjection` semantics produce one bounded, replayable geometry suffix for
   generated nodes only under an explicit deterministic environment.
3. The solved operations reproduce the solved candidate snapshot exactly before placement.
4. The existing placement binder closes over solved operations and returns one exact authored
   post-placement snapshot, including legal child-slot parenting and terminal order.
5. A separate full-scene resolved-layout artifact is hash-bound to that authored snapshot, changes
   transforms only, is exactly reproduced by its normalized patch list, and supplies final geometry
   for child-slot host reflow.
6. Canonical render is bound to the resolved snapshot, its authored base, the solution, and the
   resolved-layout evidence plus exact render-policy hash and cannot silently re-solve geometry or
   vary scale/viewport/background/output under the same pipeline binding.
7. One complete prepublication evidence graph is built with `gates: 'not-evaluated'`, no fabricated
   qualification result, and exact content-addressed correlations.
8. Qualification opens explicit authored and resolved views and routes authority and geometry
   checks to the correct one.
9. The production `CandidateGatePipelinePort` composition calls the shared gate report helper in
   prepublication phase and can serve both initial and post-repair evaluations through one
   instance; its binding hash includes the exact `PrepublicationGateEvaluatorBindingV1`.
10. Its binding hash includes the exact `CandidateGatePipelineStageCeilingsV1` hash, and distinct
    guarded checkpoints separate initial materialization, generated projection, and solved replay.
11. All adapter substitutions, stale hashes, foreign mutations, non-convergence, timeouts, and
   invalid results fail closed with bounded typed reasons.
12. The existing Gate Repair Edge suite remains green without changing repair authority or trace
   semantics.
13. No ranking, quality score, copy-risk authority, P7/A13 behavior, workspace commit, durable
    publication, or fictitious renderer transport enters the slice.

---

## 10. Implementation dependency order

The implementation plan should use five reviewed tasks:

1. qualification-phase, manifest, evaluator binding, projection-environment, layout-policy,
   solution, resolved-evidence, and port contracts;
2. renderer environment injection plus generated-only projection, canonical operation reification,
   and replay proof;
3. solved placement, authorization-aware integrity, full-scene resolved-layout evidence, and the
   independent normalized-patch replay/exact changed-node bijection before the pre-solved
   canonical-render boundary;
4. authored/resolved qualification views and the concrete prepublication evidence builder;
5. production gate-pipeline composition, two-authorization integration tests, exports, and full
   regression verification.

Each task follows the same implementer → spec review → quality review → bounded fix loop used by the
preceding product slices. The whole slice then receives a fresh exact-range review.
