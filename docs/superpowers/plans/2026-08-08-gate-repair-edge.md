# Gate-Repair Edge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> task-by-task. The controller owns git and review. Steps use checkbox (`- [ ]`) syntax for
> tracking.

**Goal:** Turn exact blocking Tier A/Tier B findings into at most one bounded, section-local
prepublication repair round, then rebuild and re-evaluate the complete candidate from the beginning.

**Architecture:** Qualification exposes one frozen gate report used by commit and required of the
future production gate pipeline. A closed
registry maps only eligible blocking findings through the compiler source map into planned sections.
The existing section generator re-realizes those fragments under a separately hash-bound repair
budget, ordinary section validation accepts all replacements atomically, and an injected downstream
pipeline port runs again. Policy hashes bind that port and the run-ledger reservation verifier. The
later layout solver supplies the production pipeline implementation without changing this loop.

**Tech Stack:** TypeScript, zod strict schemas, vitest, `@fast-check/vitest`, existing
`SectionGeneratorPort`, `DesignProgramV1` compiler/source map, Tier A/Tier B runners,
`GenerationRequestPolicyV1`, canonical hashing, and bounded runtime timers. No new dependency.

## Global constraints

- The approved design is
  `docs/superpowers/specs/2026-08-08-gate-repair-edge-design.md`; do not rediscover or widen it.
- This is prepublication **section re-realization**, not P7 source repair. Do not send gate findings
  through `SourceRepairDiagnosticV1`, modify P7, or relax A13.
- V1 has exactly one repair round. No recursive call, loop counter above one, native refinement,
  steering, second direction, or whole-screen fallback can be expressed.
- Only derived `severity: 'blocking'` findings may trigger or enter a repair prompt. Tier B `major`
  findings remain diagnostics and have no automated design authority.
- The repairable code registry is closed. A policy narrows it; a string not in the registry cannot
  be admitted by configuration.
- Copy-risk is never repairable. It does not enter the target mapper or prompt.
- Every node-targeted finding must map completely and unambiguously native id → source id → planned
  section. Never repair a partial subset and never widen a mapping failure to all sections.
- Untargeted validated fragments are carried forward unchanged. All targeted replacements validate
  before composition; partial repair is not a result.
- The same direction, section plan, language contract, requirements, evidence, instructions,
  viewport, authorized context, capability profile, discipline policy, provider, measured model,
  and temperature bind both batches.
- Repair has its own hash-bound `GenerationRequestPolicyV1` and nested
  `SectionRealizationPolicyV1`. Both must cross-bind before initial paid work.
- Reserve the initial and repair output-token, cost, and deadline maxima before paid work. Initial
  realization cannot borrow the repair reserve. Cost authority comes only from a verified live
  run-ledger branch reservation, never a caller-provided remaining-cost number.
- Exact `QualificationFindingV1` values travel as user data. Do not format them into a binary verdict
  or place provider/finding material in system instructions.
- Provider output's first traversal remains the bounded `DesignProgramSectionV1` parser. No adapter
  retry.
- The post-repair path recomposes, validates, compiles, rebuilds every downstream artifact, and runs
  the same gates from the beginning. A remaining blocker is terminal.
- No layout solver implementation, aesthetic score, quality ordering, candidate presentation,
  workspace mutation, or live provider call in this plan.
- Comments explain only verified WHY. Do not claim model determinism, aesthetic improvement, or that
  a hash proves byte identity.
- Tests below are assertion contracts. Write their code in the running test tool and execute every
  named mutation.
- Run `pnpm --filter server check-types` explicitly; test output's `Type Errors` line is not the
  project typecheck.
- Per-task verification: scoped tests, explicit `check-types`, and lint with direct exit codes.
- Git: controller only; stage exact submodule paths with `source scripts/sub-git.sh`; never stage
  `apps/server/.private/`, `.private/glaze-ai`, or the superproject submodule pointer.

---

## Scope check

The product dependency slices remain:

1. Direction planner — complete.
2. Per-section realization — complete.
3. **This plan** — detailed blocking findings drive one bounded section repair.
4. `2026-08-08-layout-solver.md` — deterministic geometry inside the downstream gate port.
5. `2026-08-08-presentation-and-edit-capture.md` — diversity-only ordering and edit capture.

This plan ends at a final program/compiler result plus a downstream gate pass and trace. It does not
publish a durable candidate or insert anything into the document.

## File structure

| File | Responsibility |
|---|---|
| `src/contracts/frontier-qualification/gateEvaluation.ts` | strict serializable Tier A/Tier B report and blocking projection |
| `src/features/frontier-qualification/domain/evaluateCandidateGates.ts` | the one shared invocation of existing gate runners |
| `src/contracts/frontier-realization/gateRepairPolicy.ts` | closed eligible codes and frozen repair authorities/budgets |
| `src/features/frontier-realization/domain/gateRepairTargets.ts` | complete fail-closed native→source→section targeting |
| `src/features/frontier-realization/domain/gateRepairAllocation.ts` | combine original additive shares with repair token shares |
| `src/features/frontier-realization/domain/ports/candidate-gate-pipeline.port.ts` | hash-bound future layout/materialize/place/render/gate composition seam |
| `src/features/frontier-realization/domain/ports/gate-repair-cost-reservation.port.ts` | hash-bound verification of an existing run-ledger branch reservation |
| `src/features/frontier-realization/adapters/outbound/frontier-run-gate-repair-cost-reservation.adapter.ts` | production CAS-projection verifier for a live `realize` branch |
| `src/features/frontier-realization/domain/ports/section-generator.port.ts` | optional, batch-bound repair call context |
| `src/features/frontier-realization/adapters/outbound/section-realization-prompt.ts` | exact findings and prior fragment in user data |
| `src/features/frontier-realization/adapters/outbound/llmSectionGenerator.ts` | immutable repair context under the existing one-call adapter |
| `src/contracts/frontier-realization/gateRepairTrace.ts` | bounded canonical audit of initial gate and optional one attempt |
| `src/features/frontier-realization/application/realizeDesignProgramWithGateRepair.ts` | reserve, realize, gate, target, repair, rebuild, re-gate |

Consumed unchanged: P7 source repair, copy-risk authority, qualification detectors and calibration,
the design-program compiler, section parser/validator/composer, frozen instruction registry, and
provider port.

---

### Task 1: Expose one gate report used by commit and the downstream pipeline

**Files:**

- Create: `apps/server/src/contracts/frontier-qualification/gateEvaluation.ts`
- Modify: `apps/server/src/contracts/frontier-qualification/index.ts`
- Create: `apps/server/src/features/frontier-qualification/domain/evaluateCandidateGates.ts`
- Modify: `apps/server/src/features/frontier-qualification/domain/tier-b/runner.ts`
- Modify: `apps/server/src/features/frontier-qualification/application/qualify-candidate-for-commit.ts`
- Test: `apps/server/__tests__/contracts/frontier-qualification/gateEvaluation.test.ts`
- Test: `apps/server/__tests__/features/frontier-qualification/domain/evaluateCandidateGates.test.ts`
- Modify: `apps/server/__tests__/features/frontier-qualification/domain/tier-b/detectors.test.ts`
- Modify: `apps/server/__tests__/features/frontier-qualification/frontier-qualification.composition.test.ts`

**Interfaces:**

- Consumes: `QualificationFindingSchema`, `QualificationEvidence`, `openQualifiedScene`,
  `resolveTierBChecks`, `runTierA`, `runTierB`, and existing derived-state/floor checks.
- Produces: `CandidateGateEvaluationSchema`, `CandidateGateEvaluationV1`,
  `parseCandidateGateEvaluation`, `BlockingGateFindingV1`,
  `blockingGateFindings(report)`, and
  `evaluateCandidateGates(evidence)`.

**Required report:**

```ts
const FindingListSchema = z.array(QualificationFindingSchema).max(1_024)
const CheckIdListSchema = z.array(StableCodeSchema).max(1_024)

export const CandidateGateEvaluationSchema = z
  .object({
    schemaVersion: z.literal(1),
    tierA: z
      .object({
        runnerVersion: VersionSchema,
        failures: FindingListSchema,
      })
      .strict(),
    tierB: z
      .object({
        findings: z
          .array(
            z
              .object({
                checkId: StableCodeSchema,
                finding: QualificationFindingSchema,
              })
              .strict(),
          )
          .max(1_024),
        blockingCheckIds: CheckIdListSchema,
        failedApplicableBlockingCheckIds: CheckIdListSchema,
        evaluatedCheckIds: CheckIdListSchema,
      })
      .strict(),
  })
  .strict()
```

The schema/refinements require unique check-id arrays, failed blocking ids to be a subset of both
blocking and evaluated ids, every Tier A failure to have `tier === 'A'` and
`severity === 'blocking'`, and every Tier B entry's finding to have `tier === 'B'` plus severity
`blocking | major`. `minor` and `info` refuse because the current runner cannot emit them. Every Tier
B entry check id must be evaluated. A blocking finding's check id must occur in both blocking and
failed-applicable-blocking ids; every failed id must have at least one blocking entry; a major
finding's check id may not occur in blocking ids. Do not infer a check id from finding code or prose.

`runTierB` retains `{ checkId, finding }` for every detector finding while still exposing the existing
plain finding projection to current callers. The two projections are built from one entry array;
they are not accepted as independent inputs.

`blockingGateFindings` returns a new frozen array of `BlockingGateFindingV1`: Tier A failures become
`{ checkId: null, finding }` in runner order, followed by the exact blocking Tier B
`{ checkId, finding }` entries in runner order. It never discards the Tier B check id and never reads
`tierB.passed`, a transported boolean, finding code/prose, or policy action text.

`evaluateCandidateGates` first resolves all policy check ids through `resolveTierBChecks`, then opens
one scene, runs Tier A and Tier B once against that scene, converts sets to frozen arrays in their
insertion order, parses the report through its own contract, and disposes in `finally` on success or
failure.

Refactor `qualifyCandidateForCommit` to call this function after evidence resolution. Recreate sets
from the report only where the existing derived-state helper requires sets. Keep stage order,
transported-state comparison, floor verification, exception types/messages, diagnostics result, and
public adapter output unchanged.

- [ ] **Step 1: Write failing tests from these assertion contracts**

| Must assert | Mutation that must break it |
|---|---|
| strict report parses the real Tier A/Tier B result and rejects an extra field at every object level | replace any `.strict()` |
| 1,024 findings/check ids are admitted and 1,025 refuse at the bounded artifact parser | remove each max |
| duplicate check ids and failed ids outside blocking/evaluated refuse | remove each cross-field refinement |
| Tier A nonblocking/non-A and Tier B non-B/minor/info findings refuse | remove tier/severity refinement |
| injected Tier B severity cannot spend unless its explicit check id is evaluated, blocking, failed, and represented by a blocking entry | trust severity alone or infer check id from code |
| blocking projection preserves A-then-B runner order, exact Tier B wrappers, and excludes `major` | project to findings, concatenate all Tier B entries, or sort |
| unknown Tier B detector refuses before scene hydration | move registry resolution after `openQualifiedScene` |
| one scene is shared by both runners and disposed exactly once | hydrate separately or remove `finally` |
| a thrown Tier A/Tier B runner still disposes the scene | move disposal after the return |
| commit qualification returns the same diagnostics/check ids and rejects the same gate failures after refactor | bypass `evaluateCandidateGates` or alter its report before commit checks |

- [ ] **Step 2: Run the scoped tests; confirm missing symbols fail**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-qualification/gateEvaluation.test.ts \
  __tests__/features/frontier-qualification/domain/evaluateCandidateGates.test.ts \
  __tests__/features/frontier-qualification/frontier-qualification.composition.test.ts
```

- [ ] **Step 3: Implement the strict report, shared evaluator, and commit-path refactor**

Do not export `QualificationEvidence` through a public HTTP/module boundary. The report is a
server-private contract used by injected composition.

- [ ] **Step 4: Run every named mutation, record its failing assertion, revert, and return green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-qualification \
  __tests__/features/frontier-qualification
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-qualification/gateEvaluation.ts \
  apps/server/src/contracts/frontier-qualification/index.ts \
  apps/server/src/features/frontier-qualification/domain/evaluateCandidateGates.ts \
  apps/server/src/features/frontier-qualification/domain/tier-b/runner.ts \
  apps/server/src/features/frontier-qualification/application/qualify-candidate-for-commit.ts \
  apps/server/__tests__/contracts/frontier-qualification/gateEvaluation.test.ts \
  apps/server/__tests__/features/frontier-qualification/domain/evaluateCandidateGates.test.ts \
  apps/server/__tests__/features/frontier-qualification/domain/tier-b/detectors.test.ts \
  apps/server/__tests__/features/frontier-qualification/frontier-qualification.composition.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "refactor(frontier): expose one qualification gate report"
```

---

### Task 2: Freeze repair authority and map blockers to exact sections

**Files:**

- Create: `apps/server/src/contracts/frontier-realization/gateRepairPolicy.ts`
- Modify: `apps/server/src/contracts/frontier-realization/index.ts`
- Create: `apps/server/src/features/frontier-realization/domain/gateRepairTargets.ts`
- Test: `apps/server/__tests__/contracts/frontier-realization/gateRepairPolicy.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/gateRepairTargets.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/invariants/gateRepairTargets.invariants.test.ts`
- Modify: `apps/server/__tests__/features/frontier-realization/invariants/_arbitraries.ts`

**Interfaces:**

- Consumes: `SectionRealizationPolicySchema`, `CandidateGateEvaluationV1`,
  `BlockingGateFindingV1`,
  `blockingGateFindings`, `SectionPlanV1`, `DesignProgramSourceMapV1`, `ArtifactDigestSchema`,
  `MAX_RUNTIME_TIMER_MS`, and canonical hashing.
- Produces: `REPAIRABLE_GATE_FINDING_CODES`, `REPAIRABLE_GATE_RULES`,
  `RepairableGateFindingCodeV1`, `GateRepairRuleV1`,
  `GateRepairPolicySchema`, `GateRepairPolicyBodyV1`, `GateRepairPolicyV1`,
  `hashGateRepairPolicy`, `parseGateRepairPolicy`,
  `GATE_REPAIR_TARGET_REFUSAL_REASONS`, `GateRepairTargetRefusalReasonV1`,
  `GateRepairTargetRefusalSchema`, `parseGateRepairTargetRefusal`,
  `GateRepairTargetV1`, `GateRepairTargetPlanV1`, `GateRepairTargetRefusalV1`, and
  `planGateRepairTargets(input)`.

**Closed code registry:**

Use the exact 13 codes and complete rule table from design §4. Associate only the exact
`(tier: 'A', checkId: null, finding.code: 'tier-a:flattened-substitute')` tuple with
`all-planned-sections`. Every Tier B rule explicitly names its exact check id and finding code and
uses `finding-node-sections`. Keep the
`satisfies Readonly<Record<RepairableGateFindingCodeV1, GateRepairRuleV1>>` exhaustiveness check next
to the constant. Matching the tuple is a registry lookup, never reconstruction of a lost check id.

```ts
export type GateRepairRuleV1 =
  | {
      readonly tier: 'A'
      readonly checkId: null
      readonly targetingStrategy: 'all-planned-sections'
    }
  | {
      readonly tier: 'B'
      readonly checkId: string
      readonly targetingStrategy: 'finding-node-sections'
    }
```

**Required policy body:**

```ts
const GateRepairPolicyBodyShape = z
  .object({
    schemaVersion: z.literal(1),
    policyId: StableCodeSchema,
    gatePipelineBindingHash: ArtifactDigestSchema,
    costReservationBindingHash: ArtifactDigestSchema,
    initialSectionPolicyHash: ArtifactDigestSchema,
    initialGenerationPolicyHash: ArtifactDigestSchema,
    repairSectionPolicy: SectionRealizationPolicySchema,
    repairGenerationPolicyHash: ArtifactDigestSchema,
    maxRepairRounds: z.literal(1),
    maxRepairSections: PositiveSafeIntegerSchema.max(MAX_SECTIONS_PER_SCREEN),
    perGateEvaluationDeadlineMs: PositiveRuntimeDeadlineSchema,
    totalDeadlineMs: PositiveRuntimeDeadlineSchema,
    allowedFindingCodes: z
      .array(z.enum(REPAIRABLE_GATE_FINDING_CODES))
      .min(1)
      .max(REPAIRABLE_GATE_FINDING_CODES.length),
  })
  .strict()
```

Define a file-local
`PositiveRuntimeDeadlineSchema = z.number().int().positive().safe().max(MAX_RUNTIME_TIMER_MS)`;
do not import or invent a schema name that the repository does not export.

Reject duplicate allowed codes. Require `maxRepairSections <= repairSectionPolicy.maxSections` and
`repairSectionPolicy.totalDeadlineMs + 2 * perGateEvaluationDeadlineMs <= totalDeadlineMs` without
unsafe integer arithmetic; all terms remain at or below the runtime timer ceiling. Hash the complete
body canonically and verify `policyHash`.

**Target output:**

```ts
export interface GateRepairFindingAssignmentV1 {
  readonly findingIndex: number
  readonly checkId: string | null
  readonly finding: QualificationFindingV1
  readonly targetingStrategy: 'finding-node-sections' | 'all-planned-sections'
  readonly sourceNodeIds: readonly string[]
}

export interface GateRepairTargetV1 {
  readonly sectionId: string
  readonly ordinal: number
  readonly assignments: readonly GateRepairFindingAssignmentV1[]
}

export type GateRepairTargetPlanV1 =
  | { readonly kind: 'not-needed'; readonly blockingFindings: readonly [] }
  | {
      readonly kind: 'repair'
      readonly blockingFindings: readonly BlockingGateFindingV1[]
      readonly targets: readonly GateRepairTargetV1[]
    }
  | {
      readonly kind: 'terminal'
      readonly blockingFindings: readonly BlockingGateFindingV1[]
      readonly refusals: readonly GateRepairTargetRefusalV1[]
    }
```

Refusal reasons and their type live in the contract file so the trace contract can consume them
without importing a feature layer:

```ts
export const GATE_REPAIR_TARGET_REFUSAL_REASONS = [
  'source-map-program-mismatch',
  'finding-authority-not-registered',
  'finding-code-not-authorized',
  'finding-node-missing',
  'native-node-unmapped',
  'native-node-ambiguous',
  'source-node-outside-section',
  'repair-section-limit-exceeded',
] as const
```

`GateRepairTargetRefusalSchema` is a strict discriminated union and
`GateRepairTargetRefusalV1 = z.infer<typeof GateRepairTargetRefusalSchema>`. Its reason-specific
members are:

- `source-map-program-mismatch`: global, with `findingIndex: null`, expected and actual program
  digests;
- `repair-section-limit-exceeded`: global, with `findingIndex: null`, scope
  `full-plan | selected-targets`, actual count, and limit;
- `finding-authority-not-registered`, `finding-code-not-authorized`, and `finding-node-missing`:
  finding-scoped, with `findingIndex`, exact `checkId`, and exact finding, but no unrelated ids;
- `native-node-unmapped`: the finding-scoped base plus one bounded native node id;
- `native-node-ambiguous`: the finding-scoped base plus one bounded native node id and 2–1,024 unique
  bounded source node ids;
- `source-node-outside-section`: the finding-scoped base plus one bounded native and one bounded
  source node id.

All objects are `.strict()` and use `BoundedIdSchema` for native/source ids. The parser runs through
the same bounded artifact entry and deep-freezes a clone. A terminal result therefore does not
discard or reconstruct authority evidence, while global authority failures do not invent a finding
association.

The planner receives the expected canonical program hash and first requires
`sourceMap.effectiveSourceHash` equality. It considers only `blockingGateFindings(report)` and never
reads messages. Before policy authorization or targeting, it matches every wrapper's exact
`(finding.tier, checkId, finding.code)` tuple against `REPAIRABLE_GATE_RULES`; a substitution is
`finding-authority-not-registered`. For node strategy, every node id must have exactly one source-map
entry and exactly one section namespace. For all-sections strategy, target every plan entry without
examining node ids. If one blocking finding refuses, return all refusals and no repair targets.
Otherwise merge assignments per section, preserve `checkId` plus the exact finding, deduplicate
source ids inside each assignment, and emit assignments in initial blocking-finding order and targets
in plan order. A section selected by both the all-sections A14 rule and a node-targeted Tier B finding
retains two assignments with their own strategies.

The repair target ceiling is `policy.maxRepairSections`; the all-sections rule refuses when the full
plan is larger. Independently, the complete plan must fit
`policy.repairSectionPolicy.maxSections`, because the batch request carries the plan even though only
the selected targets receive calls.

- [ ] **Step 1: Write failing contract and target-mapper tests**

| Must assert | Mutation that must break it |
|---|---|
| policy admits only registry codes, rejects duplicates/empty/unknown, and every field changes its hash | widen enum to string, remove uniqueness, omit a hash field |
| max rounds can only be 1; deadline sum is admitted exactly at equality and refuses one below | use a positive integer or `<` instead of `<=` |
| a report with no blockers is `not-needed` even when it has `major` findings | target all findings |
| one unknown or policy-disallowed blocker makes the whole result terminal and preserves every blocker | filter it out or repair the authorized subset |
| swapping a legal blocking Tier B `checkId` onto another finding code is terminal and the wrapper remains intact through target assignments | authorize from `finding.code` after discarding `checkId` |
| every refusal member is strict and admits only its reason-specific global or finding-scoped ids; extra/cross-reason fields refuse | use one loose object with optional fields |
| every native id must map once; zero/two mappings refuse | take first or ignore missing |
| wrapper and foreign source ids refuse; exact section root and descendants map | prefix-match without the `id === sectionId` case or add fallback |
| A14 targets all planned sections only by its registered strategy | infer all-sections from empty/unmapped nodes |
| one section selected by A14 and a node-local blocker keeps two ordered assignments with separate check ids/strategies/source ids | collapse to one target-level strategy or drop the wrapper |
| target/finding/source-node order is stable under source-map and finding node permutation | preserve map traversal order |
| targets always follow section-plan order | sort lexically or by finding order |
| target count at `maxRepairSections` repairs; one above refuses before provider work | use `<` or omit the ceiling |

Property generators must include duplicate mappings, shuffled entries/node ids, screen-wrapper ids,
section-root ids, descendants, and unrelated stable ids. The property is about output/refusal
invariance, not messages.

- [ ] **Step 2: Run the scoped tests and confirm the missing contract/domain fail**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-realization/gateRepairPolicy.test.ts \
  __tests__/features/frontier-realization/gateRepairTargets.test.ts \
  __tests__/features/frontier-realization/invariants/gateRepairTargets.invariants.test.ts
```

- [ ] **Step 3: Implement policy, registry, full mapping, and fail-closed target plan**

Snapshot/freeze returned findings, source ids, refusals, and targets. Do not expose mutable arrays from
the report or source map.

- [ ] **Step 4: Run every mutation/property row, record the failing assertion, revert, and green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-realization/gateRepairPolicy.test.ts \
  __tests__/features/frontier-realization/gateRepairTargets.test.ts \
  __tests__/features/frontier-realization/invariants/gateRepairTargets.invariants.test.ts
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-realization/gateRepairPolicy.ts \
  apps/server/src/contracts/frontier-realization/index.ts \
  apps/server/src/features/frontier-realization/domain/gateRepairTargets.ts \
  apps/server/__tests__/contracts/frontier-realization/gateRepairPolicy.test.ts \
  apps/server/__tests__/features/frontier-realization/gateRepairTargets.test.ts \
  apps/server/__tests__/features/frontier-realization/invariants/gateRepairTargets.invariants.test.ts \
  apps/server/__tests__/features/frontier-realization/invariants/_arbitraries.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): target gate repairs to planned sections"
```

---

### Task 3: Carry exact repair feedback through the existing section generator

**Files:**

- Modify: `apps/server/src/features/frontier-realization/domain/ports/section-generator.port.ts`
- Modify: `apps/server/src/features/frontier-realization/adapters/outbound/section-realization-prompt.ts`
- Modify: `apps/server/src/features/frontier-realization/adapters/outbound/llmSectionGenerator.ts`
- Modify: `apps/server/src/features/frontier-realization/application/realizeDesignProgramBySection.ts`
- Modify: `apps/server/src/features/frontier-realization/index.ts`
- Modify: `apps/server/__tests__/features/frontier-realization/adapters/section-realization-prompt.test.ts`
- Modify: `apps/server/__tests__/features/frontier-realization/adapters/llmSectionGenerator.test.ts`
- Modify: `apps/server/__tests__/features/frontier-realization/application/realizeDesignProgramBySection.test.ts`

**Interfaces:**

- Consumes: `DesignProgramSectionV1`, `QualificationFindingV1`, `ArtifactDigestSchema`, canonical
  fragment hashing, and the current batch-scoped generator.
- Produces: `SectionGateRepairContextV1`; optional
  `SectionGeneratorBatchRequestV1.repairPolicyHash`; optional
  `SectionGeneratorCallRequestV1.repair`; and successful realization's
  `validatedSections: readonly ValidatedSectionV1[]`.

**Required call context:**

```ts
export interface SectionGateRepairContextV1 {
  readonly round: 1
  readonly previousFragment: DesignProgramSectionV1
  readonly previousFragmentHash: string
  readonly assignments: readonly GateRepairFindingAssignmentV1[]
  readonly repairPolicyHash: string
}
```

Initial batches omit `repairPolicyHash` and every initial call omits `repair`. Repair batches require
a digest-shaped `repairPolicyHash`; every call requires repair context with the same hash. A repair
context in an initial batch, or a missing/mismatched context in a repair batch, returns
`policy-mismatch` before `generateObject`.

Before the provider call, snapshot the context without trusting getters and require:

- `round === 1`;
- recomputed canonical previous-fragment hash equals `previousFragmentHash`;
- 1–1,024 assignments with unique, nonnegative finding indexes; every finding parses through
  `QualificationFindingSchema` and is `severity: 'blocking'` with Tier A or Tier B;
- every Tier A assignment has `checkId: null`; every Tier B assignment has a bounded stable
  check id string, and snapshotting preserves it verbatim rather than deriving it from finding code;
- at most 1,024 bounded, unique source node ids inside each assignment;
  `finding-node-sections` requires at least one, while `all-planned-sections` requires an empty list;
- repair policy hashes agree.

Do not reproduce the eligible-code registry in the adapter. The target planner owns eligibility and
supplies per-finding strategies; the adapter owns shape, blocking severity, strategy/source-id
consistency, and batch/call correlation.

`buildSectionRealizationPrompt` adds a `repair` member to the existing user JSON only when supplied.
It includes the previous fragment, exact per-finding assignments, round, and policy hash
verbatim from the immutable snapshot. System messages remain byte-equivalent to an initial call
under the same instruction registry. Do not add a prose summary as a substitute for findings.

`llmSectionGenerator` otherwise preserves the same catalogue check, structured schema, provider
identity checks, token/deadline handling, and one `generateObject` call. It still parses the response
through `parseDesignProgramSection` first.

On a successful initial realization, return the already ordered, frozen `ValidatedSectionV1[]` next
to the program/compiler result. Do not reconstruct fragments from the composed program. Existing
trace output and failure unions remain unchanged.

- [ ] **Step 1: Write failing tests from these assertion contracts**

| Must assert | Mutation that must break it |
|---|---|
| initial call request/user payload remains unchanged and has no `repair` key | always emit a nullable repair member |
| exact finding assignments and prior fragment occur in repair user JSON; none occur in system messages | send codes/boolean only or change the system channel |
| prior fragment hash, round, assignment indexes, check-id/tier correlation, finding severity, source-id uniqueness, and batch/call policy hash are all checked before provider work | remove each guard and assert provider call count stays zero |
| per-assignment all-sections carries no source ids and node-section carries at least one, including one target with both strategies | validate only a target-level strategy |
| one repair call still makes exactly one structured provider call | add retry or preflight per call |
| repair response still reaches bounded section parse before any custom walk | move parse after validation/helper traversal |
| successful initial result exposes validated fragments in plan order under reversed completion | return completion order or reconstruct from program |
| caller mutation of the original repair context after `generate()` starts cannot change provider messages | keep references instead of snapshotting |

- [ ] **Step 2: Run scoped tests and confirm the new behavior fails**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-realization/adapters/section-realization-prompt.test.ts \
  __tests__/features/frontier-realization/adapters/llmSectionGenerator.test.ts \
  __tests__/features/frontier-realization/application/realizeDesignProgramBySection.test.ts
```

- [ ] **Step 3: Implement correlated repair context and expose validated initial sections**

Use one helper for repair-context snapshot/validation. Report measured mutations; do not write a
comment claiming a defensive copy is necessary until its mutation test demonstrates the change.

- [ ] **Step 4: Run every named mutation, revert, and return green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-realization/adapters \
  __tests__/features/frontier-realization/application/realizeDesignProgramBySection.test.ts \
  __tests__/features/frontier-realization/application/per-section-realization.integration.test.ts
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-realization/domain/ports/section-generator.port.ts \
  apps/server/src/features/frontier-realization/adapters/outbound/section-realization-prompt.ts \
  apps/server/src/features/frontier-realization/adapters/outbound/llmSectionGenerator.ts \
  apps/server/src/features/frontier-realization/application/realizeDesignProgramBySection.ts \
  apps/server/src/features/frontier-realization/index.ts \
  apps/server/__tests__/features/frontier-realization/adapters/section-realization-prompt.test.ts \
  apps/server/__tests__/features/frontier-realization/adapters/llmSectionGenerator.test.ts \
  apps/server/__tests__/features/frontier-realization/application/realizeDesignProgramBySection.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): carry exact findings into section repair"
```

---

### Task 4: Define the bounded repair allocation and immutable trace

**Files:**

- Create: `apps/server/src/contracts/frontier-realization/gateRepairTrace.ts`
- Modify: `apps/server/src/contracts/frontier-realization/index.ts`
- Create: `apps/server/src/features/frontier-realization/domain/gateRepairAllocation.ts`
- Test: `apps/server/__tests__/contracts/frontier-realization/gateRepairTrace.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/gateRepairAllocation.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/invariants/gateRepairAllocation.invariants.test.ts`
- Modify: `apps/server/__tests__/features/frontier-realization/invariants/_arbitraries.ts`

**Interfaces:**

- Consumes: `CandidateGateEvaluationSchema`, `QualificationFindingSchema`,
  `GateRepairTargetRefusalSchema`,
  `SectionRealizationPolicyV1`, `GateRepairPolicyV1`, `allocateSectionBudgets`, resolved bounds,
  artifact digests, and canonical hashing. The trace contract defines its own strict nonnegative
  usage record; contracts must not import the feature-layer `SectionUsageV1`.
- Produces: `GATE_REPAIR_ATTEMPT_FAILURE_REASONS`,
  `GateRepairAttemptFailureReasonV1`, `GateRepairTraceSchema`, `GateRepairTraceBodyV1`, `GateRepairTraceV1`,
  `hashGateRepairTrace`, `parseGateRepairTrace`, `GateRepairSectionAllocationV1`, and
  `allocateGateRepairSections(input)`.

**Allocation rule:**

For the full planned section count, recompute the original allocation under the initial section
policy and its exact reserved totals. These values are the additive `maxNodes`, `maxTextBytes`,
`maxDeclaredStates`, and `maxDecisionRecords` each ordinal originally owned. Separately allocate
repair output tokens across only the selected target count under
`gatePolicy.repairSectionPolicy`, using target plan order. Combine each selected target's repair
`maxOutputTokens` with its original ordinal's four additive limits.

Do not call the ordinary allocator with only target count and keep its additive fields: that would
give a repaired section budget that belongs to several unchanged siblings. Do not allocate repair
tokens across all planned sections: untargeted sections are not paid work in this batch.

Require target ordinals unique, in bounds, and target count at most `maxRepairSections`. Emit
allocations in target order. The sum of repair output tokens never exceeds the
repair total; each value never exceeds the repair per-section cap.

**Trace body:**

```ts
interface GateRepairTraceBaseV1 {
  readonly schemaVersion: 1
  readonly policyHash: string
  readonly gatePipelineBindingHash: string
  readonly costReservationBindingHash: string
  readonly costReservationHash: string
  readonly initialSectionPolicyHash: string
  readonly repairSectionPolicyHash: string
  readonly initialGenerationPolicyHash: string
  readonly repairGenerationPolicyHash: string
  readonly initialProgramHash: string
  readonly initialGate: CandidateGateEvaluationV1
}

interface GateRepairTraceTargetBaseV1 {
  readonly sectionId: string
  readonly ordinal: number
  readonly assignments: readonly {
    readonly findingIndex: number
    readonly checkId: string | null
    readonly targetingStrategy: 'finding-node-sections' | 'all-planned-sections'
    readonly sourceNodeIds: readonly string[]
  }[]
  readonly beforeFragmentHash: string
  readonly usage: {
    readonly inputTokens: number | null
    readonly outputTokens: number | null
    readonly latencyMs: number
  }
}

type GateRepairTraceTargetV1 = GateRepairTraceTargetBaseV1 &
  (
    | {
        readonly outcome: 'not-run'
        readonly failureReason: null
        readonly observedFragmentHash: null
        readonly afterFragmentHash: null
      }
    | {
        readonly outcome: 'failed'
        readonly failureReason: 'section-budget-exhausted' | 'section-provider-failed'
        readonly observedFragmentHash: null
        readonly afterFragmentHash: null
      }
    | {
        readonly outcome: 'failed'
        readonly failureReason: 'section-validation-failed'
        readonly observedFragmentHash: string
        readonly afterFragmentHash: null
      }
    | {
        readonly outcome: 'failed'
        readonly failureReason: 'unchanged-fragment'
        readonly observedFragmentHash: string
        readonly afterFragmentHash: null
      }
    | {
        readonly outcome: 'validated'
        readonly failureReason: null
        readonly observedFragmentHash: string
        readonly afterFragmentHash: string
      }
  )
```

The attempted-failure vocabulary is closed next to the trace contract:

```ts
export const GATE_REPAIR_ATTEMPT_FAILURE_REASONS = [
  'deadline-before-repair-batch',
  'batch-open-failed',
  'section-budget-exhausted',
  'section-provider-failed',
  'section-validation-failed',
  'unchanged-fragment',
  'composition-invalid',
  'final-compile-failed',
] as const
```

The top-level discriminant is:

```ts
type GateRepairTraceBodyV1 = GateRepairTraceBaseV1 &
  (
    | { readonly outcome: 'not-needed'; readonly attempt: null }
    | {
        readonly outcome: 'not-repairable'
        readonly attempt: null
        readonly refusals: readonly GateRepairTargetRefusalV1[]
      }
    | {
        readonly outcome: 'repair-failed'
        readonly attempt: GateRepairAttemptV1 & {
          readonly repairedProgramHash: null
          readonly finalGate: null
        }
        readonly failureReasons: readonly [
          Exclude<GateRepairAttemptFailureReasonV1, 'final-compile-failed'>,
          ...Exclude<GateRepairAttemptFailureReasonV1, 'final-compile-failed'>[],
        ]
      }
    | {
        readonly outcome: 'repair-failed'
        readonly attempt: GateRepairAttemptV1 & {
          readonly repairedProgramHash: string
          readonly finalGate: null
        }
        readonly failureReasons: readonly ['final-compile-failed']
      }
    | {
        readonly outcome: 'post-repair-gate-failed'
        readonly attempt: GateRepairAttemptV1 & {
          readonly repairedProgramHash: string
          readonly finalGate: null
        }
      }
    | {
        readonly outcome: 'still-failing' | 'succeeded'
        readonly attempt: GateRepairAttemptV1 & {
          readonly repairedProgramHash: string
          readonly finalGate: CandidateGateEvaluationV1
        }
      }
  )
```

`GateRepairAttemptV1` has `round: 1`, the repair batch-open `usage`, a non-empty target array in plan
order, `repairedProgramHash: string | null`, and
`finalGate: CandidateGateEvaluationV1 | null`. Batch-open failure records the failure outcome's
measured usage while target usages remain zero because no section provider call ran.
It admits at most 12 targets. Each target admits 1–1,024 assignments; each assignment admits at most
1,024 source node ids. Refusal arrays admit 1–1,024 full bounded `GateRepairTargetRefusalV1` values.
Attempt failure-reason arrays contain 1–8 unique entries. Usage token fields are nullable nonnegative
safe integers. Latency is a finite nonnegative number no greater than the runtime timer
ceiling; fractional milliseconds from the existing `performance.now()` clock are valid evidence and
must not be rounded. These limits are schema bounds, not only application checks.

Refinements require:

- target ordinals and section ids unique; assignment finding indexes are unique per target,
  nonnegative, and in range of `blockingGateFindings(initialGate)`;
- each assignment's `checkId` exactly equals the indexed blocking wrapper's check id; Tier A is null
  and Tier B is retained;
- every finding-scoped terminal refusal's finding index, check id, and exact finding equal its indexed
  initial blocking wrapper; swapping associations refuses. Global source-map/limit refusals require
  `findingIndex: null` and their reason-specific authority fields;
- every assignment strategy and source-id list agree (`finding-node-sections` is non-empty;
  `all-planned-sections` is empty);
- `not-run` has zero usage and no observed/adopted hash; provider/budget failure has no observed hash;
  validation failure has an observed hash but no adopted hash; `unchanged-fragment` has an observed
  hash equal to before; validated has equal observed/after hashes different from before;
- `not-needed` iff the initial report has no blockers;
- `not-repairable` only with initial blockers and at least one refusal;
- successful/still-failing final reports agree with their names (`succeeded` has zero blockers,
  `still-failing` has at least one);
- only attempted outcomes carry an attempt; only outcomes after complete composition carry a
  repaired program hash; only settled second gate evaluations carry a final report;
- for section failures, `failureReasons` is the ordered-unique projection of failed target reasons in
  plan order, independent of promise completion order; deadline/batch/composition/compiler failures
  carry their one exact stage reason. Batch/deadline failure leaves every target `not-run`, while
  composition/compiler and every post-repair gate outcome require every target `validated`.
- `final-compile-failed` is the only `repair-failed` member with a non-null repaired program hash,
  because composition already produced the exact program passed to the compiler. Deadline, batch,
  section, and composition failures require it to be null; the implication is checked both ways.

A provider result whose validated replacement hash equals `beforeFragmentHash` is the ordinary
`unchanged-fragment` target failure. It records the returned usage and equal
`observedFragmentHash`, while `afterFragmentHash` remains null because no replacement was adopted.
The coordinator does not compose and does not run the second gate.

The trace parser deep-freezes a clone. `hashGateRepairTrace` hashes the body without `traceHash`; the
schema verifies the field. Program/fragment payloads do not appear in the trace. Cross-policy hash
agreement and target-to-section relevance are proven by Task 5 before construction; this schema can
validate only the digest values and evidence it actually contains.

- [ ] **Step 1: Write failing allocation and trace tests**

| Must assert | Mutation that must break it |
|---|---|
| a single selected target keeps its original additive share but receives the selected-target repair token share | use one allocator result for every field |
| repair token sums/per-section caps hold for arbitrary target subsets/order | allocate across full plan or ignore cap |
| duplicate/out-of-range targets refuse before allocation | index without validation |
| every trace field and nested gate finding changes the hash; canonical object key order does not | omit a field or use `JSON.stringify` |
| wrong discriminant/null combinations refuse | weaken the union/refinements |
| finding index and check id must resolve to the exact initial blocking wrapper | index all findings, drop the wrapper, or skip correlation |
| every terminal refusal preserves and correlates its full wrapper; swapping two refusal associations refuses and changes the hash | store only reason strings or trust array position |
| nested refusal members reject extra fields and global/finding-scoped shape swaps | duplicate a loose refusal shape inside trace |
| not-needed/succeeded/still-failing are pinned to blocker count | trust outcome prose |
| every per-target not-run/failed/validated discriminant pins its hashes and usage | flatten targets back to nullable hashes |
| two different target failures settling in reverse order remain distinct; attempt reasons are ordered-unique by plan order | choose one reason or order by completion |
| `final-compile-failed` requires the composed program digest, while every earlier repair failure requires null; both reverse mutations refuse | enforce only one implication |
| a valid but unchanged provider fragment becomes `unchanged-fragment`, with no composition or second gate | adopt it or report generic prose |
| fractional finite latency from `performance.now()` parses and hashes; negative, nonfinite, and above-timer values refuse | require an integer or drop the bound |
| mutation after parse cannot change nested gate/target/usage evidence | shallow-freeze only |

Property tests generate full section counts, nonempty target subsets, permutations, and safe additive
bounds. Assert additive values equal the full-plan original allocation by ordinal and token values
equal the selected-target repair allocation by target position.

- [ ] **Step 2: Run scoped tests and confirm missing modules fail**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-realization/gateRepairTrace.test.ts \
  __tests__/features/frontier-realization/gateRepairAllocation.test.ts \
  __tests__/features/frontier-realization/invariants/gateRepairAllocation.invariants.test.ts
```

- [ ] **Step 3: Implement exact allocation and trace contract**

Reuse `allocateSectionBudgets`; do not copy its quotient/remainder arithmetic. Validate authority
inputs before either allocation call.

- [ ] **Step 4: Execute each mutation/property row, revert, and green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-realization \
  __tests__/features/frontier-realization/gateRepairAllocation.test.ts \
  __tests__/features/frontier-realization/invariants/gateRepairAllocation.invariants.test.ts
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-realization/gateRepairTrace.ts \
  apps/server/src/contracts/frontier-realization/index.ts \
  apps/server/src/features/frontier-realization/domain/gateRepairAllocation.ts \
  apps/server/__tests__/contracts/frontier-realization/gateRepairTrace.test.ts \
  apps/server/__tests__/features/frontier-realization/gateRepairAllocation.test.ts \
  apps/server/__tests__/features/frontier-realization/invariants/gateRepairAllocation.invariants.test.ts \
  apps/server/__tests__/features/frontier-realization/invariants/_arbitraries.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): bind one gate repair attempt"
```

---

### Task 5: Orchestrate one atomic repair and full gate rerun

**Files:**

- Create: `apps/server/src/features/frontier-realization/domain/ports/candidate-gate-pipeline.port.ts`
- Create: `apps/server/src/features/frontier-realization/domain/ports/gate-repair-cost-reservation.port.ts`
- Create: `apps/server/src/features/frontier-realization/adapters/outbound/frontier-run-gate-repair-cost-reservation.adapter.ts`
- Create: `apps/server/src/features/frontier-realization/application/realizeDesignProgramWithGateRepair.ts`
- Modify: `apps/server/src/features/frontier-realization/index.ts`
- Test: `apps/server/__tests__/features/frontier-realization/application/realizeDesignProgramWithGateRepair.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/application/gate-repair-edge.integration.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/adapters/frontier-run-gate-repair-cost-reservation.adapter.test.ts`

**Interfaces:**

- Consumes: the complete initial realization input/dependencies, initial and repair generation
  policies, `GateRepairPolicyV1`, target planner, repair allocator, section generator/validator/
  composer/compiler, gate trace, canonical hashing, `RunEventStorePort`,
  `FrontierRunProjectionSchema`, `ClockPort`, the existing integer micro-USD helpers, and a bounded
  timer helper.
- Produces: `CandidateGatePipelinePort`, `GateRepairCostReservationPort`,
  `GateRepairCostReservationOutcomeSchema`, `parseGateRepairCostReservationOutcome`,
  `GateRepairEdgeFailureReasonV1`,
  `RealizeDesignProgramWithGateRepairInputV1`,
  `RealizeDesignProgramWithGateRepairDependenciesV1`, `GateRepairEdgeOutcomeV1`, and
  `realizeDesignProgramWithGateRepair(input, dependencies)`.

`RealizeDesignProgramWithGateRepairInputV1` contains the existing realization input plus the initial
and repair generation policies, gate policy, `runId`, and `branchId`. Existing
`remainingMaxOutputTokens` is the outer token reserve, not a value forwarded unchanged to the initial
adapter. Omit the existing raw `remainingDeadlineMs`: verified run/branch deadlines supply that
authority. There is no raw `remainingMaxCostUsd` input.

**Downstream port:**

```ts
export interface CandidateGatePipelinePort {
  readonly bindingHash: string
  evaluate(input: {
    readonly program: DesignProgramV1
    readonly compilation: DesignProgramCompilationV1
    readonly deadlineMs: number
  }): Promise<CandidateGateEvaluationV1>
}
```

The current plan defines and tests this seam but has no production materialize/place/render
implementation. The layout-solver plan must supply a port whose `bindingHash` matches policy, builds
complete `QualificationEvidence`, and calls Task 1's `evaluateCandidateGates`. Both the initial and
post-repair evaluations go through the same injected port instance.

Treat a returned report as untrusted at the port boundary and parse it with
`parseCandidateGateEvaluation`. Race each call against
`min(policy.perGateEvaluationDeadlineMs, remainingEdgeDeadline)`. A timeout/throw/invalid report is a
typed gate-pipeline failure, not an exception and not a repair finding.

**Cost authority port:**

```ts
export interface GateRepairCostReservationPort {
  readonly bindingHash: string
  verify(input: {
    readonly runId: string
    readonly branchId: string
    readonly boundManifestHash: string
    readonly initialGenerationPolicyHash: string
    readonly repairGenerationPolicyHash: string
    readonly requiredCostMicros: number
    readonly requiredDeadlineMs: number
  }): Promise<
    | {
        readonly kind: 'verified'
        readonly reservationHash: string
        readonly reservedCostMicros: number
        readonly availableDeadlineMs: number
      }
    | {
        readonly kind: 'unavailable'
        readonly reason:
          | 'run-not-found'
          | 'projection-invalid'
          | 'run-not-live'
          | 'branch-not-found'
          | 'branch-ambiguous'
          | 'branch-kind-mismatch'
          | 'branch-not-live'
          | 'manifest-mismatch'
          | 'stale-branch-authority'
          | 'reservation-invalid'
          | 'insufficient'
          | 'clock-invalid'
          | 'run-deadline-expired'
          | 'branch-deadline-expired'
          | 'deadline-insufficient'
        readonly availableCostMicros: number
        readonly availableDeadlineMs: number
      }
  >
}
```

Task 5 implements `createFrontierRunGateRepairCostReservationAdapter` over the existing
`RunEventStorePort`. It exports one versioned canonical binding hash, parses the returned
`FrontierRunProjectionSchema`, requires `projection.runId === input.runId`, a running run, exactly one
matching branch, `branch.kind === 'realize'`, branch state `reserved | running`, exact requested =
projection = branch manifest equality, current branch epoch/context relative to the projection, a
valid branch micro-USD amount at least as large as required, and both projection-ledger and branch
deadlines at least `requiredDeadlineMs` beyond one finite clock reading. Its `reservationHash` binds
run/branch ids, projection revision and event-head hash, manifest, epoch and complete context ref,
branch state/reserved micro-USD, both absolute deadlines and verification time, both generation-policy
hashes, and required cost/deadline. Task 5 treats even this result as untrusted and validates its
closed shape, safe integers, digest, cost inequality, and deadline inequality. A thrown or invalid
result is typed as reservation unavailable. Coordinator tests may use a verifier double; adapter
tests use the real port contract and projections.

**Preflight, before initial `openBatch`:**

1. Parse the gate, initial-section, initial-generation, and repair-generation policies through their
   contracts; parsing the gate policy also parses its nested repair-section policy.
2. Require both injected ports' `bindingHash` values to be digest-shaped and equal the corresponding
   hashes in `gatePolicy`.
3. Require `gatePolicy.initialSectionPolicyHash === initialSectionPolicy.policyHash`,
   `gatePolicy.initialGenerationPolicyHash === initialGenerationPolicy.policyHash`, and
   `gatePolicy.repairGenerationPolicyHash === repairGenerationPolicy.policyHash`.
4. Require initial and repair section policies to match provider, measured model, and optional
   temperature exactly.
5. Require the complete direction section plan to fit both section policies, then require each
   section policy to match its generation policy on provider/model/total output tokens/
   total deadline.
6. Require initial and repair generation policies to match `boundManifestHash`, ordered authorized
   materials/tools, `retrievalScopeHash`, `outputSchemaHash`, and `instructionRegistryHash`.
7. Require initial section total tokens plus repair section total tokens at or below input remaining
   tokens. Compute initial total deadline plus gate edge total deadline with safe integer arithmetic;
   do not compare it to caller-authored remaining time.
8. Convert both generation-policy cost maxima with the existing `usdToMicros`. Require each result
   and the `addMicros` sum to be finite nonnegative safe integers; refuse before the verifier on any
   overflow. Then require the cost authority port to verify that cost, the common
   `boundManifestHash`, and the complete required deadline for the named live branch. Preserve the
   returned `reservationHash` in every gate-repair trace and use only the frozen policy shares for
   the initial and gate-edge timers.

Any issue returns `policy-invalid`/`repair-reserve-unavailable` with zero provider and gate calls.
Pass only the initial policy's reserved token/deadline values to
`realizeDesignProgramBySection`; the existing adapter rejects a wider remaining value.

**Closed outcomes:**

```ts
export const GATE_REPAIR_EDGE_FAILURE_REASONS = [
  'policy-invalid',
  'repair-reserve-unavailable',
  'initial-realization-failed',
  'initial-gate-pipeline-failed',
  'not-repairable',
  'repair-allocation-failed',
  'repair-batch-open-failed',
  'repair-section-failed',
  'repair-composition-invalid',
  'repair-final-compile-failed',
  'post-repair-gate-pipeline-failed',
  'still-failing',
  'deadline-exceeded',
] as const
```

Success and failure are a closed union:

```ts
type GateRepairEdgeOutcomeV1 =
  | {
      readonly kind: 'program'
      readonly repair: 'not-needed' | 'succeeded'
      readonly program: DesignProgramV1
      readonly compilation: DesignProgramCompilationV1
      readonly validatedSections: readonly ValidatedSectionV1[]
      readonly gates: CandidateGateEvaluationV1
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'policy-invalid'
      readonly detail: { readonly issues: readonly GateRepairAuthorityIssueV1[] }
      readonly trace: null
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'repair-reserve-unavailable'
      readonly detail:
        | {
            readonly resource: 'output-tokens'
            readonly required: number
            readonly available: number
          }
        | {
            readonly resource: 'branch-reservation'
            readonly failure:
              | 'run-not-found'
              | 'projection-invalid'
              | 'run-not-live'
              | 'branch-not-found'
              | 'branch-ambiguous'
              | 'branch-kind-mismatch'
              | 'branch-not-live'
              | 'manifest-mismatch'
              | 'stale-branch-authority'
              | 'reservation-invalid'
              | 'insufficient'
              | 'clock-invalid'
              | 'run-deadline-expired'
              | 'branch-deadline-expired'
              | 'deadline-insufficient'
              | 'verifier-threw'
              | 'invalid-verifier-result'
            readonly requiredCostMicros: number
            readonly availableCostMicros: number
            readonly requiredDeadlineMs: number
            readonly availableDeadlineMs: number
          }
      readonly trace: null
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'initial-realization-failed'
      readonly detail: {
        readonly outcome: Extract<SectionRealizationOutcomeV1, { readonly kind: 'failed' }>
      }
      readonly trace: null
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'initial-gate-pipeline-failed'
      readonly detail: {
        readonly failure: 'deadline-exceeded' | 'threw' | 'invalid-report'
        readonly message: string
      }
      readonly trace: null
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'post-repair-gate-pipeline-failed'
      readonly detail: {
        readonly failure: 'deadline-exceeded' | 'threw' | 'invalid-report'
        readonly message: string
      }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'not-repairable'
      readonly detail: { readonly refusals: readonly GateRepairTargetRefusalV1[] }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'repair-allocation-failed'
      readonly detail: { readonly message: string }
      readonly trace: null
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'repair-composition-invalid'
      readonly detail: { readonly message: string }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'repair-batch-open-failed'
      readonly detail: { readonly failure: SectionGeneratorBatchOpenFailureV1 }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'repair-section-failed'
      readonly detail: { readonly sections: readonly GateRepairSectionTraceV1[] }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'repair-final-compile-failed'
      readonly detail: { readonly diagnostics: readonly CompilerDiagnosticV1[] }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'still-failing'
      readonly detail: { readonly gates: CandidateGateEvaluationV1 }
      readonly trace: GateRepairTraceV1
    }
  | {
      readonly kind: 'failed'
      readonly reason: 'deadline-exceeded'
      readonly detail: {
        readonly stage: 'before-repair-batch'
      }
      readonly trace: GateRepairTraceV1
    }
```

`GateRepairAuthorityIssueV1` contains only `{ readonly code: GateRepairAuthorityIssueCodeV1 }`, where
the closed codes are:

```ts
export const GATE_REPAIR_AUTHORITY_ISSUE_CODES = [
  'gate-policy-invalid',
  'initial-section-policy-invalid',
  'initial-generation-policy-invalid',
  'repair-generation-policy-invalid',
  'gate-pipeline-binding-mismatch',
  'cost-reservation-binding-mismatch',
  'initial-section-policy-hash-mismatch',
  'initial-generation-policy-hash-mismatch',
  'repair-generation-policy-hash-mismatch',
  'section-provider-mismatch',
  'section-model-mismatch',
  'section-temperature-mismatch',
  'section-plan-exceeds-initial-policy',
  'section-plan-exceeds-repair-policy',
  'initial-provider-mismatch',
  'initial-model-mismatch',
  'initial-output-token-mismatch',
  'initial-deadline-mismatch',
  'repair-provider-mismatch',
  'repair-model-mismatch',
  'repair-output-token-mismatch',
  'repair-deadline-mismatch',
  'manifest-mismatch',
  'authorized-materials-mismatch',
  'authorized-tools-mismatch',
  'retrieval-scope-mismatch',
  'output-schema-mismatch',
  'instruction-registry-mismatch',
  'initial-cost-micros-invalid',
  'repair-cost-micros-invalid',
  'combined-cost-micros-invalid',
] as const
```

`GateRepairSectionTraceV1` is derived from failed target trace members and is a closed union over
`budget-exhausted`, `provider`, `validation`, and `unchanged-fragment`; the last member carries
section id, ordinal, before hash, measured equal output hash, and usage. It never uses a free-form
reason or independently reconstructs target evidence. `still-failing.trace` is non-null. Bound every
free-form external error message to 1,024 characters before returning it.

**Execution:**

1. Run preflight and initial realization.
2. Start the gate-edge deadline clock after initial realization and evaluate initial gates.
3. On no blockers, build `not-needed` trace and return the exact initial program/compile/sections.
4. Plan targets. On terminal, build `not-repairable` trace with the full correlated refusals and
   return without repair batch.
5. Allocate repair budgets; open one batch with the repair generation and nested section policies,
   the same instructions/evidence/requirements/direction/context/profile/viewport, and the outer
   repair policy hash.
6. Run a worker pool bounded by `repairSectionPolicy.maxParallelSections`. Every target calls
   `generate` once with its prior validated fragment and exact assigned findings, then passes the
   result through `validateSectionProgram` with the combined allocation from Task 4.
7. Canonically hash each validated replacement. If it equals the prior fragment hash, record the
   ordinary `unchanged-fragment` failure; no replacement is adopted.
8. Use `Promise.allSettled`; record every scheduled target's closed outcome in target order and
   derive attempt `failureReasons` as ordered unique first occurrences in that order. Rethrow only
   unexpected programming/configuration exceptions after all workers settle.
9. If any ordinary target fails, build `repair-failed` trace. Do not compose any replacement.
10. Replace all targeted validated sections in a copy indexed by original ordinal, leave every other
   `ValidatedSectionV1` object untouched, compose in plan order, and compile under the original
   authorized context/profile.
11. Evaluate the repaired program through the downstream port with remaining edge deadline.
12. Build `succeeded` only with zero blockers. Otherwise build `still-failing`; never open another
    batch.

No candidate source refs are published in this slice. A future publisher serializes only the final
successful program and therefore keeps `originalRef === effectiveRef` and `sourceRepairRef === null`.

- [ ] **Step 1: Write failing application and integration tests**

| Must assert | Mutation that must break it |
|---|---|
| every preflight mismatch/reserve boundary returns before generator/gate calls | defer checks to either adapter |
| initial pass calls gates once, opens no repair batch, and returns exact initial program/sections | always open repair or rebuild needlessly |
| one terminal blocker plus one repairable blocker spends nothing and records both | repair partial authorized subset |
| repair prompt receives exact findings and only selected prior fragments | send boolean/codes or siblings |
| selected calls obey target-order output despite reversed completion and concurrency never exceeds policy | append on completion or launch all |
| two different ordinary target failures settling in reverse order wait for siblings, remain distinct in target trace, derive plan-ordered unique reasons, and adopt no successful replacement | fail fast, choose one reason, or order by completion |
| untargeted `ValidatedSectionV1` identities and hashes are unchanged | reconstruct every section |
| repaired program is composed and compiled once, then the gate port receives that exact program/compilation | reuse initial compile or gate before compile |
| repaired pass makes exactly two gate calls and one repair call per target | duplicate/downstream retry |
| remaining blocker returns still-failing with exactly two gate calls and no second repair batch | loop or recurse |
| post-repair gate throw/timeout/invalid report is typed and retains repaired program hash without claiming a final report | throw or synthesize pass/fail findings |
| a valid but canonically unchanged target is `unchanged-fragment`; no composition or second gate occurs | accept it or reduce the result to prose |
| initial and repair token maxima fit the outer token reserve at equality and refuse one below | unsafe addition or borrow reserve |
| cost verifier binding must match policy; exact summed micro-USD at equality passes, one micro below refuses before provider/gate calls | trust a remaining-cost number or add floats |
| non-safe `usdToMicros` operands and an overflowing `addMicros` sum refuse before verifier work; exact `MAX_SAFE_INTEGER` boundary is pinned | omit explicit safe-integer checks |
| invalid/thrown cost-verifier results are typed and cannot produce a trace reservation hash | trust the port result or synthesize authority |
| the real frontier-run adapter refuses missing/invalid/non-running projections, duplicate/wrong-kind/non-live branches, manifest mismatch, stale epoch/context, expired/insufficient run or branch deadline, and insufficient/non-safe cost | trust the store's static type, first matching branch, or caller deadline |
| the real adapter's binding hash is stable and every bound projection/branch/policy/manifest/epoch/context/cost/deadline field changes `reservationHash` | return an opaque constant or omit live authority state |
| full integration uses the real section validator/composer/compiler and reports no P7/sourceRepairRef interaction | stub all local validation or call source repair |

The integration fixture has three sections. Initial gates flag sections 0 and 2 with two different
blocking findings and include one Tier B major diagnostic. Repair completions settle 2 then 0; only
0 and 2 are regenerated, section 1's object/hash remains unchanged, the real compiler consumes the
composed result, and the second gate report passes while preserving the major diagnostic as
nonblocking evidence.

Add a second integration row whose post-repair report contains one blocker. It must stop with
`still-failing`, two gate evaluations, and one repair batch.

- [ ] **Step 2: Run scoped tests and confirm the entry point is missing**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-realization/adapters/frontier-run-gate-repair-cost-reservation.adapter.test.ts \
  __tests__/features/frontier-realization/application/realizeDesignProgramWithGateRepair.test.ts \
  __tests__/features/frontier-realization/application/gate-repair-edge.integration.test.ts
```

- [ ] **Step 3: Implement the ports, production run-ledger verifier, preflight, bounded coordinator, and closed outcomes**

Keep timeout helpers local unless an identical helper already has a safe reusable contract. Do not
copy an adapter's provider error classification into the application; consume its closed outcome.

- [ ] **Step 4: Run all named mutations and the two integration paths, revert, and green**

- [ ] **Step 5: Verify the complete slice and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-qualification/gateEvaluation.test.ts \
  __tests__/contracts/frontier-realization \
  __tests__/features/frontier-qualification \
  __tests__/features/frontier-realization
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-realization/domain/ports/candidate-gate-pipeline.port.ts \
  apps/server/src/features/frontier-realization/domain/ports/gate-repair-cost-reservation.port.ts \
  apps/server/src/features/frontier-realization/adapters/outbound/frontier-run-gate-repair-cost-reservation.adapter.ts \
  apps/server/src/features/frontier-realization/application/realizeDesignProgramWithGateRepair.ts \
  apps/server/src/features/frontier-realization/index.ts \
  apps/server/__tests__/features/frontier-realization/adapters/frontier-run-gate-repair-cost-reservation.adapter.test.ts \
  apps/server/__tests__/features/frontier-realization/application/realizeDesignProgramWithGateRepair.test.ts \
  apps/server/__tests__/features/frontier-realization/application/gate-repair-edge.integration.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): revalidate one bounded gate repair"
```

---

## Final slice verification

After all five task reviews are clean:

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-qualification \
  __tests__/contracts/frontier-realization \
  __tests__/features/frontier-qualification \
  __tests__/features/frontier-realization
pnpm --filter server check-types
pnpm --filter server lint
```

Then run the full server suite, explicit typecheck, and lint with direct exit codes. One whole-slice
review covers the exact submodule range from the pre-Task-1 base through Task 5 and asks separately:

1. Does the implementation satisfy the approved gate-repair design without widening P7, copy-risk,
   layout, ranking, or workspace scope?
2. Is the implementation robust, bounded, maintainable, and free of duplicate qualification or
   budget authority?

Repair whole-slice findings under the same maximum-five-round discipline. The next plan starts only
after both verdicts are clean and the complete server verification passes.
