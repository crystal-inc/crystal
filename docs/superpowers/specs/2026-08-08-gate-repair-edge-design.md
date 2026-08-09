# Gate-repair edge — design

**Date:** 2026-08-08
**Depends on:** `2026-08-08-product-generation-path-design.md` and the completed
`2026-08-08-per-section-realization.md` plan.
**Produces for:** `2026-08-08-layout-solver.md`.

---

## 1. Scope

This slice makes the existing Tier A and Tier B findings operational before a candidate is
published. One successfully realized one-screen `DesignProgramV1` is built through the downstream
candidate pipeline, evaluated by the existing qualification runners, and either:

- accepted unchanged when no blocking finding exists;
- repaired once by re-realizing only the section or sections named by eligible blocking findings,
  then rebuilt and evaluated from the beginning; or
- refused without a provider call when any blocking finding is ineligible, ambiguous, outside a
  section, or over the frozen repair budget.

The slice owns:

- one serializable gate-evaluation report produced by the existing Tier A/Tier B runners;
- one frozen gate-repair policy and one immutable trace;
- deterministic mapping from native finding node ids through the source map into planned sections;
- one bounded section-repair batch carrying the exact structured findings;
- atomic section replacement, complete program validation and compile, and one complete downstream
  rebuild and gate re-evaluation;
- a composition port at the future layout-solver boundary.

It does not own:

- P7 source validity repair;
- recursive repair, native refinement, steering, or a second direction;
- copy-risk repair;
- the deterministic layout solver itself;
- candidate ranking, quality scoring, presentation, edit capture, or workspace mutation;
- a second Tier A or Tier B implementation.

The final successful program remains `design-program-v1`. A failed first candidate draft is not a
published `FrontierCandidateCommitView` and does not become lineage visible to the user.

---

## 2. The repair mechanism

### 2.1 Chosen: one section-local re-realization round

The repair model receives the previous fragment for one planned section plus the exact
`QualificationFindingV1` objects that target it. It returns the existing strict
`DesignProgramSectionV1` shape. The ordinary section validator checks the replacement under the same
section id, requirement/evidence authorities, additive allocation, capability profile, discipline
policy, and compiler. All targeted replacements must validate before any is composed.

Untargeted section fragments are carried forward unchanged and retain their canonical fragment
hash. Targeted fragments may change their internal structure: this is a new prepublication
realization under the
same frozen direction and section responsibility, not an edit of an accepted source. The section
namespace, plan, shared language contract, host viewport, requirements, evidence, authorized
materials, profile, and discipline policy cannot change.

After replacements validate, the server composes the whole program in plan order, parses it under
the original resolved bounds, compiles it, and calls the downstream candidate pipeline from its
beginning. The same gate evaluator then runs again. A remaining blocking finding is terminal; V1
does not recurse.

### 2.2 Rejected: send gate findings to P7

P7 is validity recovery. The still-authoritative §10.6a contract says its request contains source,
parser/schema/compiler diagnostics and diagnostic-derived patch scopes, and explicitly excludes a
render or visual critique. Its semantic inventory also forbids adding or removing the structure a
visual repair may need to change.

`SourceRepairDiagnosticV1.code` being a string does not widen that authority. Passing contrast,
clipping, off-artboard, or rendered-geometry findings through `precedingDiagnostics` would make the
types compile while violating the contract. P7 remains unchanged and continues to handle only the
validity path it owns.

### 2.3 Rejected: patch the native snapshot

A native patch would sever the repaired candidate from its `DesignProgramV1`, compiler result, and
source map, and would enter the accepted-candidate refinement contract before a candidate exists.
The product path promises editable source-derived native nodes, so repair stays above compile and
rebuilds every derived artifact.

### 2.4 Rejected: regenerate the whole screen or choose another direction

Whole-screen regeneration discards the section isolation just built, lets one local fault redesign
unrelated work, and pays for unaffected sections. Choosing another direction is portfolio selection,
not repair. The target mapper may select every section only for the one explicitly registered
candidate-root finding; it never falls back to all sections because mapping failed.

---

## 3. One gate report, shared by generation and commit

The qualification feature gains one internal serializable result:

```ts
interface CandidateGateEvaluationV1 {
  readonly schemaVersion: 1
  readonly tierA: {
    readonly runnerVersion: string
    readonly failures: readonly QualificationFindingV1[]
  }
  readonly tierB: {
    readonly findings: readonly QualificationFindingV1[]
    readonly blockingCheckIds: readonly string[]
    readonly failedApplicableBlockingCheckIds: readonly string[]
    readonly evaluatedCheckIds: readonly string[]
  }
}
```

`evaluateCandidateGates(evidence)` opens one qualified scene, invokes the existing `runTierA` and
`runTierB` exactly once, disposes the scene in `finally`, and freezes arrays in runner order. Sets
from the Tier B runtime result become arrays only at this boundary.

`qualifyCandidateForCommit` is refactored to consume this function. Its transported-state checks,
human floor, failure exceptions, and public authority result do not change. This makes the report
used by repair and the report re-derived at commit one implementation, rather than two evaluators
that must agree by convention.

`blockingGateFindings(report)` returns Tier A failures followed by Tier B findings whose derived
severity is `blocking`. A Tier B `major` finding is retained in the report but cannot trigger or
enter a repair prompt. That rule is load-bearing: an under-calibrated detector may inform later
human judgment, but it may not silently become an automated design authority through repair.

The gate-repair application consumes the report through an injected downstream port:

```ts
interface CandidateGatePipelinePort {
  evaluate(input: {
    readonly program: DesignProgramV1
    readonly compilation: DesignProgramCompilationV1
    readonly deadlineMs: number
  }): Promise<CandidateGateEvaluationV1>
}
```

The port owns every candidate-derived stage between compile and qualification. The current slice can
test it with an offline double. The layout-solver plan will put deterministic geometry inside this
port before materialization/placement/render/gates; the repair coordinator and its evidence format do
not change.

---

## 4. Frozen eligibility, not an open-ended code allowlist

V1 registers only findings for which a section regeneration can act without changing an external
authority:

```ts
const REPAIRABLE_GATE_FINDING_CODES = [
  'tier-a:flattened-substitute',
  'tier-b:content-zero-size',
  'tier-b:content-off-artboard',
  'tier-b:content-fully-clipped',
  'tier-b:text-contrast-below-policy',
  'tier-b:discipline-limit:maxgeneratedcolortokens',
  'tier-b:discipline-limit:maxfontfamilies',
  'tier-b:discipline-limit:maxtypographyroles',
  'tier-b:discipline-limit:maxgeneratedspacingvalues',
  'tier-b:discipline-limit:maxradiusvalues',
  'tier-b:discipline-limit:maxelevationstyles',
  'tier-b:discipline-limit:maxgradientstyles',
  'tier-b:discipline-limit:maxnestedsurfacedepth',
] as const
```

The Tier B discipline checks above are the calibrated blocking subset that currently names exact
contributing nodes. Re-realizing a fragment under the same frozen discipline policy is permitted;
the policy itself is not changed. This is distinct from P7 admitting a design-policy diagnostic as a
local source patch.

`tier-a:flattened-substitute` uses the closed `all-planned-sections` targeting strategy because its
finding names the candidate placement root, not a source section node. Every other registered code
uses `finding-node-sections`.

Notably excluded:

- provenance, authorization, hash-chain, source-map, graph-integrity, hydration, replay, render, and
  terminal-accounting Tier A failures: these indicate an invalid pipeline or authority, not a
  section design request;
- `tier-b:unresolved-image-placeholder`: selecting another material is an authorization/resource
  decision and the finding does not prove a legal replacement;
- uncalibrated Tier B diagnostics, which have severity `major`;
- copy-risk, which §10.6a and the A0 failure taxonomy keep never-repairable.

`GateRepairPolicyV1.allowedFindingCodes` is a non-empty subset of this closed registry. It can narrow
what one deployment spends on, never widen the registry. Adding another eligible code is a contract
change with a targeting rule and tests.

---

## 5. Finding-to-section targeting

For a `finding-node-sections` finding, targeting is derived without reading prose:

1. Build the inverse of `DesignProgramSourceMapV1.entries[].nativeNodeIds`.
2. Every reported native node id must map to exactly one source node id. Zero or multiple mappings
   refuse repair; no partial subset is used.
3. A source node belongs to a section when it equals the planned section id or begins with
   `<section-id>/`. The stable-code section ids contain no `/`, so section namespaces cannot nest.
4. Every source node must belong to exactly one planned section. A server-owned screen wrapper or an
   unknown namespace refuses repair.
5. Targets are deduplicated and emitted in section-plan order. If their count exceeds the policy,
   repair refuses before a provider call.

For `all-planned-sections`, the target is the complete section plan in plan order. There is no
heuristic fallback from an unmapped node to this strategy.

Each target carries:

- its section id and ordinal;
- the exact original `QualificationFindingV1` objects that selected it;
- the source node ids resolved for that section;
- the previous validated fragment and canonical fragment hash.

If the blocking set contains even one unregistered, policy-disallowed, unlocatable, ambiguous, or
over-budget finding, the whole candidate is terminal without repair. Spending on the remaining
findings cannot make such a candidate pass and would turn a fail-closed gate into wasted provider
work.

Non-blocking findings are neither targets nor terminal blockers. They remain intact in the initial
and final gate reports recorded by the trace.

---

## 6. Repair policy and budgets

`GateRepairPolicyV1` freezes:

- `initialSectionPolicyHash`, binding repair to the provider/model authority that made the original
  sections;
- one nested `repairSectionPolicy: SectionRealizationPolicyV1`, which is the exact policy the second
  batch adapter consumes;
- `repairGenerationPolicyHash`, binding the separate §11.5 policy whose budget authorizes that
  second paid batch;
- `maxRepairRounds: 1`;
- `perGateEvaluationDeadlineMs` and one total deadline for the complete gate-repair edge;
- the non-empty authorized subset of `REPAIRABLE_GATE_FINDING_CODES`;
- a canonical policy hash.

The nested repair section policy supplies the repair prompt version, maximum section count,
parallelism, output-token ceilings, and per-section/batch deadlines in the same contract the existing
adapter already enforces. Its maximum section count is the maximum repair target count.

The application receives the exact `repairGenerationPolicy` whose hash the gate policy names.
Before paid work it proves:

- initial and repair section policies name the same provider, measured model, and temperature;
- the repair generation policy agrees with the nested repair section policy on provider, model,
  output-token ceiling, and batch deadline;
- initial and repair generation policies agree on manifest, authorized materials/tools, retrieval
  scope, output schema, and instruction registry;
- the repair policy's total deadline can contain its repair batch and both bounded gate evaluations.

Instructions, evidence, requirements, direction, language, viewport, authorized context, and
capability profile are not copied into the gate policy. The application reuses the original runtime
inputs after the hash and cross-policy checks above.

Before initial paid work, the combined orchestrator reserves both slices:

```text
initialSectionPolicy.totalMaxOutputTokens
  + gateRepairPolicy.repairSectionPolicy.totalMaxOutputTokens
  <= remaining run output-token budget

initialSectionPolicy.totalDeadlineMs + gateRepairPolicy.totalDeadlineMs
  <= remaining run deadline
```

Failure to reserve is a typed preflight refusal. The repair reserve is released unused when the
initial gate pass succeeds; it is never borrowed by initial realization. Inside the repair slice,
the existing additive section allocator is reused with the selected target count and the repair
ceilings. Untargeted sections receive no allocation and no provider call.

All targeted calls settle under a bounded worker pool. Any provider, parse, section-validation,
program-validation, or compiler failure prevents every replacement from being adopted. There is no
partial repaired program.

---

## 7. Provider request and validation

`SectionGeneratorCallRequestV1` gains an optional repair context:

```ts
interface SectionGateRepairContextV1 {
  readonly round: 1
  readonly previousFragment: DesignProgramSectionV1
  readonly previousFragmentHash: string
  readonly findings: readonly QualificationFindingV1[]
  readonly sourceNodeIds: readonly string[]
  readonly repairPolicyHash: string
}
```

Initial section calls omit it. Repair opens a new batch under the same `SectionGeneratorPort`, the
nested repair section policy, and the separately hash-bound repair generation policy, and sends the
context only for selected calls. The batch still performs one provider-catalogue preflight. The
existing instruction registry and `assembleGenerationRequest` remain the only system-instruction
authority; previous fragment, structured findings, node mappings, and repair assignment are user
data.

The model is told to return one replacement for the assigned section under the unchanged plan and
language contract. It sees no sibling fragment and no portfolio comparison. The output passes first
through the same bounded `DesignProgramSectionV1` parser, then the same namespace, requirement,
evidence, budget, full-program, and compiler validation used on an initial fragment. There is no
adapter retry.

---

## 8. Orchestration and outcomes

`realizeDesignProgramWithGateRepair` is the product entry for this slice:

1. Refuse an unreservable, hash-mismatched, or cross-policy-inconsistent run before provider work.
2. Run the existing bounded per-section realization with only its reserved token/deadline share.
3. On an initial realization failure, return it unchanged; no gate call is possible.
4. Evaluate the complete initial program through `CandidateGatePipelinePort`.
5. If there are no blocking findings, return the initial program and `repair: 'not-needed'`.
6. Plan targets from the exact initial report and compile source map. If any blocker is terminal,
   return `not-repairable` without opening a repair batch.
7. Open one repair batch, generate and validate every selected replacement, and atomically compose
   the repaired program with unchanged siblings.
8. Compile the whole repaired program and call the complete downstream gate pipeline again.
9. Return `repair: 'succeeded'` only when the second report has no blocking finding. Otherwise return
   `still-failing`; never recurse.

The output union distinguishes initial realization failure, initial gate pipeline failure,
not-repairable findings, repair budget/deadline exhaustion, repair provider/validation/composition/
compile failure, post-repair gate pipeline failure, still-failing gates, initial pass, and repaired
pass. Exceptions remain for programming/configuration defects, not ordinary candidate outcomes.

Every successful result carries the exact final program, compilation, validated sections, gate
report, and trace. A repaired success is eligible to be published as one initial candidate whose
`source.originalRef === source.effectiveRef` and `sourceRepairRef === null`: the published source is
the final prepublication realization. P7's A13 path therefore remains fail-closed and unchanged.

---

## 9. Trace and durability

`GateRepairTraceV1` is strict, bounded, canonically hashed, and records:

- gate policy hash plus original and repair section/generation policy hashes;
- initial program hash and complete initial gate report;
- either no attempt, or exactly one attempt with targets in plan order, before/after fragment hashes,
  per-section usage, repaired program hash, and complete final gate report when one ran;
- one closed final outcome.

The trace records what the provider and gates returned; resumption never calls the repair model again
and assumes the same answer. Program and fragment payloads remain in their own artifacts or runtime
result; the trace binds them by canonical hash rather than duplicating large trees.

A trace with `not-needed` has no attempt. A successful repair has one attempt, positive changed
target count, every target's before and after hashes different, a repaired program hash, and a final
report with no blocker. A failed repair may retain after hashes only for replacements that actually
validated, but cannot name them as the effective program. Schema refinements close these
discriminant equalities.

---

## 10. Testing

The offline integration path uses the real section composer/compiler, the real gate target mapper,
the real gate-report helper, an injected section-generator double, and an injected downstream gate
pipeline double.

Required high-value proofs include:

- the commit path and repair path call the same gate-evaluation function;
- a `major` Tier B finding never opens a repair batch;
- one unrepairable blocker prevents spending even when another blocker is repairable;
- ambiguous, missing, wrapper, and foreign source-map mappings refuse rather than widening scope;
- target and output order follows the section plan under reversed promise completion;
- untargeted fragment hashes are unchanged;
- exact findings, not a boolean or formatted summary, appear in repair user data;
- changing/removing a finding, target, before/after hash, policy field, or final report invalidates the
  trace hash;
- one successful repair causes exactly two downstream gate evaluations, while initial pass causes
  one and terminal targeting causes one;
- remaining blockers never cause a second repair call;
- token/deadline reserve and repair section/concurrency ceilings hold at their boundaries;
- copy-risk and unknown future codes never enter the repair prompt;
- the final compile consumes the original authorized context/profile and the final gate call consumes
  only the repaired compile result.

Property tests cover source-map entry order, finding node order, duplicate native mappings, target
deduplication, plan-order stability, and budget sums. No test asserts prose or an aesthetic result.

---

## 11. Acceptance boundary

The slice is complete when:

1. Tier A/Tier B are evaluated once through a shared report function used by both repair and commit.
2. Only blocking, registry-eligible, policy-authorized, exactly targetable findings can spend repair
   budget.
3. One repair batch receives the exact findings and replaces only target sections.
4. The complete repaired program is validated, compiled, rebuilt, and re-gated from the beginning.
5. Success is impossible while any blocking finding remains, and no second round can be expressed.
6. P7, copy-risk authority, A13, layout solving, ranking, and workspace mutation remain outside the
   slice.

The next plan places deterministic geometry inside `CandidateGatePipelinePort` before the first and
second gate evaluations. It does not alter targeting, repair authority, or the one-round bound.
