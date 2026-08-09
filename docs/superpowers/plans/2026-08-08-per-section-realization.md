# Per-Section Realization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Realize one selected, sealed direction as a canonical one-screen `DesignProgramV1` and successful compiler result through bounded, independently validated section calls.

**Architecture:** Every direction-set member gains a small geometry-free section plan. A batch-scoped LLM session freezes provider, instructions, evidence, direction, language, and context once; a bounded worker pool generates strict section fragments, validates and compiles each under deterministic local allocations, and composes only an all-valid batch in plan order.

**Tech Stack:** TypeScript, zod (strict), vitest, `@fast-check/vitest`, existing `LlmProviderPort`, `parseBoundedArtifact`, `DesignProgramV1` validator/compiler, and `@repo/shared` canonical hashing. No new dependency.

## Global Constraints

- The approved design is `docs/superpowers/specs/2026-08-08-per-section-realization-design.md`; do not rediscover or widen it.
- Product representation is **only** `design-program-v1`. Do not touch the frozen HTML/native-DSL research arms.
- One screen only. No responsive variants, retries, repair, solver, render, placement, workspace mutation, ranking, or quality claim in this plan.
- `DirectionSetV1.setHash` is the one integrity authority for its direction, language contract, and section plan. Do not add a second section-plan hash.
- The viewport is host-authored. A model may not choose it or echo it as authority.
- Untrusted provider output's first traversal is `parseBoundedArtifact`; never call zod or an ad-hoc walk on `response.object` first.
- Untrusted evidence remains user-channel data through `assembleGenerationRequest`. Requirement prose also travels in user data, never as a system instruction.
- Provider/model identity must match a real `listModels()` descriptor. Read the catalogue once per batch.
- Timer inputs never exceed `2_147_483_647`. Temperature is optional and absent by default.
- Section calls never retry. All budgeted siblings settle; any failure prevents a partial `DesignProgramV1` result.
- Output arrays and composition follow section-plan order, never promise-completion order.
- Additive allocations may leave budget unused but their sums may never exceed the frozen whole-program ceiling.
- Comments explain verified WHY only. Do not claim semantic requirement satisfaction, model determinism, aesthetic quality, or that local compilation proves final composition without running the final compiler.
- Tests in this plan are assertion contracts, not prewritten test code. Implement assertions in the running test tool and report every specified mutation.
- Run `pnpm --filter server check-types` explicitly; the `Type Errors` line printed by `test` is not the project typecheck.
- Per-task verification: scoped tests, explicit `check-types`, and lint, all with direct exit codes before committing.
- Git: stage exact submodule paths with `source scripts/sub-git.sh; sub_git .private/glaze-server ...`; never stage `apps/server/.private/`, `.private/glaze-ai`, or the superproject submodule pointer.

---

## Scope check

The product path remains five dependency slices:

1. Direction planner — complete.
2. **This plan** — per-section realization and local validation.
3. `2026-08-08-gate-repair-edge.md` — detailed findings drive bounded repair.
4. `2026-08-08-layout-solver.md` — deterministic geometry.
5. `2026-08-08-presentation-and-edit-capture.md` — diversity-only ordering and edit capture.

This plan ends at a parsed program plus compiler result. The next plan consumes its detailed failures; it does not retroactively add a retry here.

## File structure

| File | Responsibility |
|---|---|
| `src/contracts/frontier-planning/sectionPlan.ts` | strict geometry-free section plan and contextual requirement-reference validation |
| `src/contracts/frontier-planning/directionSet.ts` | pair every direction and language contract with one section plan |
| `src/contracts/frontier-authoring/design-program-section.ts` | strict model-authored fragment shape only |
| `src/contracts/frontier-realization/sectionRealizationPolicy.ts` | frozen provider, concurrency, token, deadline, and prompt policy |
| `src/features/frontier-realization/domain/sectionAllocation.ts` | deterministic additive budget allocation |
| `src/features/frontier-realization/domain/sectionProgram.ts` | namespace checks, neutral shell, local validation/compile, final composition |
| `src/features/frontier-realization/domain/ports/section-generator.port.ts` | batch-scoped provider session and closed outcomes |
| `src/features/frontier-realization/adapters/outbound/section-realization-prompt.ts` | one shared user-data envelope plus one section assignment |
| `src/features/frontier-realization/adapters/outbound/llmSectionGenerator.ts` | one catalogue preflight and one bounded structured-output call per section |
| `src/features/frontier-realization/application/realizeDesignProgramBySection.ts` | bounded ordered orchestration and final compile |
| corresponding `index.ts` barrels | server-private exports only |

Consumed unchanged: the canonical design-language contract, capability profile, compiler-authorized context, generation request assembler, LLM provider port, compiler, and candidate bound registry.

---

### Task 1: Make section structure an explicit part of planning

**Files:**
- Create: `apps/server/src/contracts/frontier-planning/sectionPlan.ts`
- Modify: `apps/server/src/contracts/frontier-planning/directionSet.ts`
- Modify: `apps/server/src/contracts/frontier-planning/index.ts`
- Modify: `apps/server/src/features/frontier-planning/domain/ports/direction-planner.port.ts`
- Modify: `apps/server/src/features/frontier-planning/adapters/outbound/llmDirectionPlanner.ts`
- Modify: `apps/server/__tests__/contracts/frontier-planning/_fixtures.ts`
- Modify: `apps/server/__tests__/contracts/frontier-planning/directionSet.test.ts`
- Modify: `apps/server/__tests__/features/frontier-planning/adapters/llmDirectionPlanner.test.ts`
- Test: `apps/server/__tests__/contracts/frontier-planning/sectionPlan.test.ts`

**Interfaces:**
- Consumes: `StableCodeSchema`, `BoundedIdSchema`, `GenerationRequirementSchema`, `GenerationRequirementV1`, existing `DirectionSetMemberSchema`, and planner request/adapter.
- Produces: `MAX_SECTIONS_PER_SCREEN = 12`, `SectionPlanEntrySchema`, `SectionPlanSchema`, `SectionPlanV1`, `SectionPlanEntryV1`, `SectionPlanRequirementIssueV1`, `validateSectionPlanRequirements(plan, requirements)`, and `sectionPlanForDirection(set, directionId)`.
- Changes: `DirectionSetMemberV1` requires `{ direction, contract, sectionPlan }`; `DirectionPlannerRequestV1` requires `requirements: readonly GenerationRequirementV1[]`.

**Required contract shape:**

```ts
export const MAX_SECTIONS_PER_SCREEN = 12

export const SectionPlanEntrySchema = z
  .object({
    id: StableCodeSchema,
    role: z.string().min(1).max(128),
    intent: z.string().min(1).max(2_048),
    requirementRefs: z.array(BoundedIdSchema).max(256),
  })
  .strict()

export const SectionPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    screen: z
      .object({
        id: StableCodeSchema,
        name: z.string().min(1).max(256),
        intent: z.string().min(1).max(2_048),
      })
      .strict(),
    sharedRequirementRefs: z.array(BoundedIdSchema).max(256),
    sections: z
      .array(SectionPlanEntrySchema)
      .min(1)
      .max(MAX_SECTIONS_PER_SCREEN),
  })
  .strict()
  .superRefine((plan, ctx) => {
    // Emit one issue for every duplicate within a list, duplicate section id, and section id equal
    // to screen.id. Do not silently deduplicate: order and repeated responsibility are evidence.
  })
```

`validateSectionPlanRequirements` returns frozen issues with the closed rules
`unknown-requirement-ref` and `missing-required-requirement`. It validates every ref against the
supplied requirement ids and requires every `required: true` id to appear in the shared list or at
least one section. Reuse across sections is legal.

`DirectionSetMemberSchema` imports and requires `sectionPlan`. `sectionPlanForDirection` mirrors the
existing direction/contract lookups and returns `undefined` on a miss. The set hash automatically
covers the new field; no hash function changes beyond its input shape.

The planner adapter:

1. includes parsed requirements in the user JSON next to policy and evidence;
2. parses the expanded member shape through the existing bounded response parser;
3. runs contextual requirement validation on every member before building the direction-set body;
4. returns `invalid-output` with member id plus every issue when any plan is invalid;
5. makes no second provider call.

- [ ] **Step 1: Write failing tests from these assertion contracts**

| Must assert | Mutation that must break it |
|---|---|
| 1 and 12 sections parse; 0 and 13 refuse | relax either array bound |
| screen and section ids reject spaces/slashes; two equal section ids and a section equal to screen id refuse | replace `StableCodeSchema` or remove each refinement |
| duplicate refs inside shared or one section list refuse; the same ref in two different sections parses | global deduplication or no local duplicate check |
| unknown refs return `unknown-requirement-ref` with exact section/shared location | drop authorized-id validation |
| every required requirement must be shared or assigned; optional requirements may be absent | delete required coverage or require optional coverage |
| changing one section intent after sealing invalidates the direction-set hash | omit `sectionPlan` from the hashed member |
| lookup miss returns `undefined`, never first member | add fallback |
| planner user JSON contains requirements but system messages do not | place requirement text in the system channel |
| planner refuses a provider result with an unassigned required id before returning a set | remove contextual validation |
| existing structural diversity behavior is unchanged by section-plan differences alone | add `sectionPlan` to structural overlap fields |

- [ ] **Step 2: Run scoped tests; confirm they fail for missing contract/module behavior**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-planning/sectionPlan.test.ts \
  __tests__/contracts/frontier-planning/directionSet.test.ts \
  __tests__/features/frontier-planning/adapters/llmDirectionPlanner.test.ts
```

- [ ] **Step 3: Implement the strict contract, contextual validator, set integration, fixture update, and planner integration exactly above**

Keep requirement diagnostics structured until the adapter formats its external failure detail. Do
not infer requirements from evidence text.

- [ ] **Step 4: Run each named mutation, record the failing assertion, revert, and return to green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-planning \
  __tests__/features/frontier-planning
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-planning/sectionPlan.ts \
  apps/server/src/contracts/frontier-planning/directionSet.ts \
  apps/server/src/contracts/frontier-planning/index.ts \
  apps/server/src/features/frontier-planning/domain/ports/direction-planner.port.ts \
  apps/server/src/features/frontier-planning/adapters/outbound/llmDirectionPlanner.ts \
  apps/server/__tests__/contracts/frontier-planning/_fixtures.ts \
  apps/server/__tests__/contracts/frontier-planning/directionSet.test.ts \
  apps/server/__tests__/contracts/frontier-planning/sectionPlan.test.ts \
  apps/server/__tests__/features/frontier-planning/adapters/llmDirectionPlanner.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): plan one screen as bounded sections"
```

---

### Task 2: Define, isolate, validate, and compose section fragments

**Files:**
- Create: `apps/server/src/contracts/frontier-authoring/design-program-section.ts`
- Modify: `apps/server/src/contracts/frontier-authoring/design-program.ts`
- Modify: `apps/server/src/contracts/frontier-authoring/index.ts`
- Create: `apps/server/src/features/frontier-realization/domain/sectionProgram.ts`
- Test: `apps/server/__tests__/features/frontier-realization/sectionProgram.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/invariants/sectionProgram.invariants.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/invariants/_arbitraries.ts`

**Interfaces:**
- Consumes: exported `DesignContainerNodeSchema`, `DesignDeclaredStateSchema`, and `DesignDecisionRecordSchema`; `SectionPlanV1`; `parseDesignProgram`, `validateDesignProgram`; `DesignProgramCompiler`/`compileDesignProgram`; canonical hashing; resolved bounds, authorized context, capability profile, and host viewport.
- Produces: `DesignProgramSectionSchema`, `DesignProgramSectionV1`, `parseDesignProgramSection`; `SectionProgramIssueV1`; `SectionBudgetV1`; `ValidatedSectionV1`; `validateSectionProgram(input)`; `composeSectionProgram(input)`; `screenRootId(screenId)`.

Change only visibility of the three existing schemas in `design-program.ts`: add `export`. Do not
duplicate their shapes.

**Required fragment and namespace:**

```ts
export const DesignProgramSectionSchema = z
  .object({
    schemaVersion: z.literal(1),
    root: DesignContainerNodeSchema,
    declaredStates: z.array(DesignDeclaredStateSchema),
    decisions: z.array(DesignDecisionRecordSchema),
  })
  .strict()

export interface SectionBudgetV1 {
  readonly maxOutputTokens: number
  readonly maxNodes: number
  readonly maxTextBytes: number
  readonly maxDeclaredStates: number
  readonly maxDecisionRecords: number
}
```

The remaining interfaces are exact:

```ts
export const SECTION_PROGRAM_ISSUE_RULES = [
  'root-id-mismatch',
  'empty-root',
  'node-namespace-violation',
  'declared-state-namespace-violation',
  'declared-state-scope-outside-section',
  'decision-namespace-violation',
  'decision-scope-outside-section',
  'language-scope-forbidden',
  'unknown-requirement-ref',
  'unknown-evidence-ref',
  'section-budget-exceeded',
] as const

export type SectionProgramIssueRuleV1 = (typeof SECTION_PROGRAM_ISSUE_RULES)[number]

export type SectionProgramIssueV1 =
  | { readonly rule: Exclude<SectionProgramIssueRuleV1, 'section-budget-exceeded'>; readonly pointer: string; readonly detail: string }
  | { readonly rule: 'section-budget-exceeded'; readonly pointer: string; readonly budget: 'maxNodes' | 'maxTextBytes' | 'maxDeclaredStates' | 'maxDecisionRecords'; readonly value: number; readonly max: number }

export interface ValidatedSectionV1 {
  readonly sectionId: string
  readonly ordinal: number
  readonly fragment: DesignProgramSectionV1
  readonly fragmentHash: string
}

export interface ValidateSectionProgramInputV1 {
  readonly taskId: string
  readonly directionId: string
  readonly language: DesignLanguageContractV1
  readonly screen: SectionPlanV1['screen']
  readonly viewport: DesignViewportV1
  readonly section: SectionPlanEntryV1
  readonly ordinal: number
  readonly fragment: DesignProgramSectionV1
  readonly authorizedRequirementIds: readonly string[]
  readonly authorizedEvidenceIds: readonly string[]
  readonly budget: SectionBudgetV1
  readonly resolvedBounds: Readonly<Record<CandidateBoundKeyV1, CandidateBoundRange>>
  readonly authorizedContext: CompilerAuthorizedContextV1
  readonly capabilityProfile: CandidateCapabilityProfileV1
  readonly compiler: DesignProgramCompiler
}

export interface ComposeSectionProgramInputV1 {
  readonly taskId: string
  readonly directionId: string
  readonly language: DesignLanguageContractV1
  readonly sectionPlan: SectionPlanV1
  readonly viewport: DesignViewportV1
  readonly sections: readonly ValidatedSectionV1[]
  readonly resolvedBounds: Readonly<Record<CandidateBoundKeyV1, CandidateBoundRange>>
}

export class SectionValidationAuthorityError extends Error {
  readonly key: CandidateBoundKeyV1
  readonly expected: CandidateBoundRange
  readonly received: CandidateBoundRange | undefined

  constructor(
    key: CandidateBoundKeyV1,
    expected: CandidateBoundRange,
    received: CandidateBoundRange | undefined,
  ) {
    const expectedSnapshot = Object.freeze({ min: expected.min, max: expected.max })
    const receivedSnapshot = received === undefined
      ? undefined
      : Object.freeze({ min: received.min, max: received.max })
    const renderedReceived = receivedSnapshot === undefined
      ? 'missing'
      : `${receivedSnapshot.min}..${receivedSnapshot.max}`
    super(
      `section validation authority mismatch for "${key}": expected ${expectedSnapshot.min}..${expectedSnapshot.max}, received ${renderedReceived}`,
    )
    this.name = 'SectionValidationAuthorityError'
    this.key = key
    this.expected = expectedSnapshot
    this.received = receivedSnapshot
  }
}
```

`validateSectionProgram(input): Promise<SectionProgramValidationV1>` and
`composeSectionProgram(input): DesignProgramV1`. Add a dedicated `SectionCompositionError` for a
missing, extra, duplicate, or id/ordinal-mismatched validated result. The final composer accepts any
input array order, indexes results by their claimed ordinal, and emits plan order. It does not accept
a result whose `(sectionId, ordinal)` pair disagrees with the plan.

`parseDesignProgramSection` uses `parseBoundedArtifact`. `validateSectionProgram` returns a closed
union, not exceptions:

```ts
type SectionProgramValidationV1 =
  | { readonly kind: 'valid'; readonly section: ValidatedSectionV1 }
  | { readonly kind: 'invalid'; readonly stage: 'section'; readonly issues: readonly SectionProgramIssueV1[] }
  | { readonly kind: 'invalid'; readonly stage: 'program'; readonly report: DesignProgramValidationReportV1 }
  | { readonly kind: 'invalid'; readonly stage: 'compiler'; readonly diagnostics: readonly CompilerDiagnosticV1[] }
```

The section-stage rules are closed and cover root-id mismatch, empty root, node/state/decision
namespace violation, state/decision scope outside the section subtree, language-scoped decision,
unauthorized requirement ref, unauthorized evidence ref, and exceeded local additive allocation.
Walk the fragment once, iteratively, to measure node and UTF-8 text totals and inspect every id and
scope. Root id must equal the section id; descendant, state, and decision ids must begin with
`${sectionId}/`. Every `declaredState.scopeNodeId` and every subtree decision `scope.nodeId` must
equal the section root id or begin with `${sectionId}/`; the server-owned screen wrapper is not an
authorized section scope.

`screenRootId('home')` is exactly `home/root`. `composeSectionProgram` creates the neutral wrapper,
inserts roots/states/decisions in plan order, sets empty responsive variants, and calls
`parseDesignProgram` with resolved bounds. The wrapper is exactly:

```ts
{
  kind: 'container',
  base: {
    id: `${screen.id}/root`,
    name: screen.name,
    role: 'screen-root',
    decisionRefs: [],
    sizing: { width: { kind: 'fill' }, height: { kind: 'hug' } },
    placement: { kind: 'flow' },
    visual: {
      visible: true,
      opacity: 1,
      fills: [],
      strokes: [],
      radii: {
        topLeft: { kind: 'px', value: 0 },
        topRight: { kind: 'px', value: 0 },
        bottomRight: { kind: 'px', value: 0 },
        bottomLeft: { kind: 'px', value: 0 },
      },
      effects: [],
      cornerSmoothing: 0,
    },
    accessibility: { role: 'main' },
    interactions: [],
  },
  layout: {
    kind: 'auto',
    axis: 'vertical',
    wrap: false,
    gap: { kind: 'px', value: 0 },
    padding: {
      top: { kind: 'px', value: 0 },
      right: { kind: 'px', value: 0 },
      bottom: { kind: 'px', value: 0 },
      left: { kind: 'px', value: 0 },
    },
    primaryAlign: 'start',
    crossAlign: 'stretch',
  },
  clipContent: false,
  children: orderedSectionRoots,
}
```

The one-pass additive measurements count every node in the section subtree, UTF-8 bytes of every
text node's `content` (matching the canonical validator), `declaredStates.length`, and
`decisions.length`. `maxOutputTokens` is transported for Task 4 but is not a program-content metric.

For local validation, build a one-section validation program with the real screen metadata, viewport,
language, and the same neutral wrapper policy, but only the target root. Do not route this through the
final composer's exact-complete-set guard. Global additive minima cannot be demanded independently
from every section. The capability profile remains the one authority for the supplied resolved
bounds. Resolve `capabilityProfile.tightenedBounds` inside `validateSectionProgram`, compare the
supplied `resolvedBounds` against that authoritative record for every `CANDIDATE_BOUND_KEYS` entry
and for both `min` and `max`, and throw `SectionValidationAuthorityError` naming the first mismatched
key plus its expected and received ranges. A missing runtime key is also a mismatch. Perform this
check before deriving any local bounds/profile; never mint a new profile from an unproven range.
The error snapshots and freezes both present range records before rendering/storing them, so later
mutation of a caller-owned bounds object cannot make structured evidence diverge from the message.
Use only the internally resolved authoritative record after the check. Derive an ephemeral local
bounds view for exactly `total-nodes`,
`nodes-per-screen`, `total-text-bytes`, `declared-states`, and `decision-records`: preserve each
resolved maximum exactly and reset only its minimum to `CANDIDATE_BOUNDS[key].min`. Every other bound
range remains byte-for-byte equal to the original resolved range. Derive and parse a matching local
capability profile from the original profile body, recomputing its derived hash and changing only
those five tightened entries to `{ min: CANDIDATE_BOUNDS[key].min, max: resolvedBounds[key].max }`.
Use the local bounds view for the one-section canonical report and the local profile for the injected
per-section compiler. This does not widen any ceiling, feature, node-kind, medium, discipline, or
material authority. Final composition still parses with the original resolved bounds and final
compilation still receives the original capability profile, so global minima remain authoritative
only over the complete program. On success derive `fragmentHash` from the parsed fragment and deep
freeze the returned record.

- [ ] **Step 1: Write failing tests from these assertion contracts**

| Must assert | Mutation that must break it |
|---|---|
| fragment parser rejects an extra top-level key and a non-container root | `.passthrough()` or node union root |
| root id mismatch, empty root, foreign descendant id, foreign state id, foreign decision id each produce their exact closed issue | remove each namespace/emptiness check |
| a declared state or subtree decision scoped to the server-owned screen root produces its exact outside-section issue; the section root and descendants accept | rely on whole-program node resolution |
| language-scoped decision refuses; subtree decision inside the section accepts | permit `scope.kind: language` |
| unknown requirement/evidence refs refuse and name the exact ref | skip either authorization set |
| local node/text/state/decision usage at allocation parses; one over refuses | compare only canonical global bounds |
| neutral wrapper is byte-equal to one literal fixture and carries no decorative property | add any default fill/gap/radius/effect |
| two valid sections compose in plan order even when supplied in reverse result order | use input/result order |
| missing, extra, and duplicate results refuse; no partial program is returned | filter missing/duplicate entries |
| local compiler error returns its complete structured diagnostics | flatten to one message |
| a looser or tighter supplied resolved range, including a missing runtime key, rejects with the exact first-key `SectionValidationAuthorityError` before a local profile/compiler can be minted | trust independent supplied bounds or compare only maxima |
| mutating constructor source ranges after the error is created changes neither frozen evidence record nor the exact message | retain caller-owned range aliases |
| legal tightened additive minima are relaxed only for local validation/compile; a real final compile enforces the original minima over the complete set | pass the original profile locally or pass the local profile finally |
| changing any fragment byte changes `fragmentHash`; key order does not | hash raw `JSON.stringify` text |

Property tests generate 1–12 unique stable section ids and arbitrary completion permutations. The
composed root child ids must equal plan ids exactly for every permutation. Whole-program allocation
sum properties belong to Task 3 and are not duplicated here.

- [ ] **Step 2: Run scoped tests; confirm failure because the module does not exist**

```bash
pnpm --filter server test -- __tests__/features/frontier-realization/sectionProgram.test.ts __tests__/features/frontier-realization/invariants
```

- [ ] **Step 3: Export existing schemas, add the fragment parser, and implement the one-pass section validator plus neutral composer**

Do not change the existing full-program schema or compiler behavior. Catch only the known validation
and compilation error classes; rethrow programmer errors.

- [ ] **Step 4: Run all named mutations and the property tests, then return to green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-realization/sectionProgram.test.ts \
  __tests__/features/frontier-realization/invariants \
  __tests__/features/frontier-authoring/compiler.test.ts \
  __tests__/features/frontier-authoring/design-program.test.ts
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-authoring/design-program-section.ts \
  apps/server/src/contracts/frontier-authoring/design-program.ts \
  apps/server/src/contracts/frontier-authoring/index.ts \
  apps/server/src/features/frontier-realization/domain/sectionProgram.ts \
  apps/server/__tests__/features/frontier-realization/sectionProgram.test.ts \
  apps/server/__tests__/features/frontier-realization/invariants/_arbitraries.ts \
  apps/server/__tests__/features/frontier-realization/invariants/sectionProgram.invariants.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): validate isolated design sections"
```

---

### Task 3: Freeze section policy and allocate whole-program budgets

**Files:**
- Create: `apps/server/src/contracts/frontier-realization/sectionRealizationPolicy.ts`
- Create: `apps/server/src/contracts/frontier-realization/index.ts`
- Create: `apps/server/src/contracts/shared/runtimeLimits.ts`
- Modify: `apps/server/src/contracts/frontier-planning/plannerPolicy.ts`
- Create: `apps/server/src/features/frontier-realization/domain/sectionAllocation.ts`
- Test: `apps/server/__tests__/contracts/frontier-realization/sectionRealizationPolicy.test.ts`
- Modify: `apps/server/__tests__/contracts/frontier-planning/plannerPolicy.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/sectionAllocation.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/invariants/sectionAllocation.invariants.test.ts`

**Interfaces:**
- Consumes: `ProviderId`, `ModelId`, `ArtifactDigestSchema`, `StableCodeSchema`, `MAX_SECTIONS_PER_SCREEN`, and resolved candidate bounds.
- Produces: `MAX_RUNTIME_TIMER_MS = 2_147_483_647`; `SectionRealizationPolicySchema`; `SectionRealizationPolicyBodyV1`; `SectionRealizationPolicyV1`; `hashSectionRealizationPolicy`; `parseSectionRealizationPolicy`; `SectionAllocationError`; `SectionAllocationInputV1`; `allocateSectionBudgets(input): readonly SectionBudgetV1[]`.

**Required policy body:**

```ts
interface SectionRealizationPolicyBodyV1 {
  readonly schemaVersion: 1
  readonly policyId: string
  readonly provider: ProviderId
  readonly measuredModel: ModelId
  readonly temperature?: number
  readonly promptVersion: string
  readonly maxSections: number
  readonly maxParallelSections: number
  readonly perSectionMaxOutputTokens: number
  readonly totalMaxOutputTokens: number
  readonly perSectionDeadlineMs: number
  readonly totalDeadlineMs: number
}

interface SectionAllocationInputV1 {
  readonly sectionCount: number
  readonly policy: SectionRealizationPolicyV1
  readonly remainingMaxOutputTokens: number
  readonly remainingDeadlineMs: number
  readonly resolvedBounds: Readonly<Record<CandidateBoundKeyV1, CandidateBoundRange>>
}
```

Counts/tokens/deadlines are positive safe integers. `maxSections <= 12`,
`maxParallelSections <= maxSections`, and both deadlines are at most the runtime timer ceiling.
Temperature, when present, is finite. The envelope adds only `policyHash`, derived and rechecked over
the canonical body.

Use `StableCodeSchema` for `policyId` and provider, `BoundedIdSchema` transformed to the required
`ModelId` brand for `measuredModel`, and `VersionSchema` for `promptVersion`. As in the planner policy,
the brand cast is a typing bridge; the Task 4 catalogue check is the runtime identity authority.
`SectionAllocationError extends Error`, sets `name = 'SectionAllocationError'`, and is the only
expected failure class from the pure allocator.

`MAX_RUNTIME_TIMER_MS` lives in `contracts/shared/runtimeLimits.ts`. Preserve
`MAX_PLANNER_DEADLINE_MS` as a compatibility alias equal to that shared constant, and keep every
existing planner boundary test green. There must be one numeric literal and two domain-facing names,
not two literals that can drift.

Allocation algorithm, exact:

1. require `sectionCount` to be a positive safe integer no greater than `policy.maxSections` or
   `MAX_SECTIONS_PER_SCREEN`; require remaining tokens/deadline to be nonnegative safe integers and
   the remaining deadline no greater than the timer ceiling;
2. refuse a count above `children-per-container.max`; reserve one node for the neutral screen root,
   then require at least two remaining nodes per section (the section root plus the child required by
   Task 2's non-empty-root rule);
3. compute the token pool as
   `min(remainingMaxOutputTokens, policy.totalMaxOutputTokens, N * policy.perSectionMaxOutputTokens)`;
4. for each additive pool, use quotient/remainder allocation in ascending section ordinal;
5. give each section the five fields in `SectionBudgetV1`; return a deeply frozen array;
6. a zero share is preserved so the orchestrator can report local budget exhaustion without a call.

The additive program pools are nodes, total text bytes, declared states, and decision records. Bound
overrides are finite but may be fractional, while these pools count discrete units: floor every
consumed resolved maximum before allocation. Nodes use
`min(floor(total-nodes.max), floor(nodes-per-screen.max)) - 1`; the other three use the floor of their
exact resolved maxima.
Avoid an unsafe `N * perSectionMaxOutputTokens` intermediate: when multiplication would exceed
`Number.MAX_SAFE_INTEGER`, the already-safe minimum of remaining and total is the binding pool.

- [ ] **Step 1: Write failing policy and allocation tests**

| Must assert | Mutation that must break it |
|---|---|
| policy hash changes with every body field and ignores key order | assert a supplied hash or use stringify |
| zero/noninteger/unsafe token and deadline values refuse | use only `.positive()` |
| timer ceiling accepts exactly `2_147_483_647` and refuses one more | remove `.max()` |
| parallelism 1 and max accept; 0 and max+1 refuse | omit cross-field refine |
| for pool 10 over 3 sections allocations are `[4,3,3]` | round every share or put remainder last |
| token pool honors remaining, total, and `N * perSection` independently | omit any minimum operand |
| asymmetric safe total/remaining cases with `N * perSection` above `MAX_SAFE_INTEGER` still use their minimum | multiply first or return only one safe operand |
| node allocation reserves exactly one wrapper node | divide the unreserved ceiling |
| node capacity below two nodes per section refuses before allocation | check only one node per section |
| fractional resolved maxima are floored before allocation and never overallocate discrete units | divide the raw fractional maximum |
| every additive allocation sum is `<=` its pool for arbitrary inputs | overallocate remainder |
| zero shares are returned, not replaced by one | clamp with `Math.max(1, ...)` |
| returned policy and allocation arrays are deeply frozen | remove bounded parser/freeze |

- [ ] **Step 2: Run scoped tests and confirm missing-module failure**

- [ ] **Step 3: Implement the policy and pure allocator exactly above**

Keep allocation free of provider calls, clocks, and compiler access.

- [ ] **Step 4: Run named mutations and property suite, then return to green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-realization \
  __tests__/contracts/frontier-planning/plannerPolicy.test.ts \
  __tests__/features/frontier-realization/sectionAllocation.test.ts \
  __tests__/features/frontier-realization/invariants/sectionAllocation.invariants.test.ts
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-realization \
  apps/server/src/contracts/shared/runtimeLimits.ts \
  apps/server/src/contracts/frontier-planning/plannerPolicy.ts \
  apps/server/src/features/frontier-realization/domain/sectionAllocation.ts \
  apps/server/__tests__/contracts/frontier-realization \
  apps/server/__tests__/contracts/frontier-planning/plannerPolicy.test.ts \
  apps/server/__tests__/features/frontier-realization/sectionAllocation.test.ts \
  apps/server/__tests__/features/frontier-realization/invariants/sectionAllocation.invariants.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): freeze section realization budgets"
```

---

### Task 4: Open one bounded LLM session and generate strict fragments

**Files:**
- Create: `apps/server/src/features/frontier-realization/domain/ports/section-generator.port.ts`
- Create: `apps/server/src/features/frontier-realization/adapters/outbound/section-realization-prompt.ts`
- Create: `apps/server/src/features/frontier-realization/adapters/outbound/llmSectionGenerator.ts`
- Test: `apps/server/__tests__/features/frontier-realization/adapters/section-realization-prompt.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/adapters/llmSectionGenerator.test.ts`

**Interfaces:**
- Consumes: section policy, generation policy, frozen instruction registry, wrapped evidence, selected direction member, requirements, authorized context, capability profile, resolved bounds, host viewport, `LlmProviderPort`, `StructuredOutputError.failureKind`, and `parseDesignProgramSection`.
- Produces: `SECTION_GENERATOR_FAILURE_REASONS`; `SectionGeneratorPort.openBatch`; `SectionGeneratorSessionV1.generate`; closed batch-open and section-generation outcomes; `buildSectionRealizationPrompt`; `createLlmSectionGenerator`.

**Port boundary:**

```ts
export interface SectionGeneratorPort {
  openBatch(request: SectionGeneratorBatchRequestV1): Promise<SectionGeneratorBatchOpenOutcomeV1>
}

export interface SectionGeneratorSessionV1 {
  generate(request: SectionGeneratorCallRequestV1): Promise<SectionGeneratorOutcomeV1>
}

export interface SectionGeneratorBatchRequestV1 {
  readonly taskId: string
  readonly policy: SectionRealizationPolicyV1
  readonly generationPolicy: GenerationRequestPolicyV1
  readonly instructionRegistry: FrozenInstructionRegistryV1
  readonly instructionIds: readonly string[]
  readonly evidence: readonly UntrustedEvidenceV1[]
  readonly requirements: readonly GenerationRequirementV1[]
  readonly direction: DirectionSetMemberV1
  readonly authorizedContext: CompilerAuthorizedContextV1
  readonly capabilityProfile: CandidateCapabilityProfileV1
  readonly resolvedBounds: Readonly<Record<CandidateBoundKeyV1, CandidateBoundRange>>
  readonly viewport: DesignViewportV1
  readonly remainingDeadlineMs: number
}

export interface SectionGeneratorCallRequestV1 {
  readonly section: SectionPlanEntryV1
  readonly ordinal: number
  readonly allocation: SectionBudgetV1
}

export type SectionGeneratorBatchOpenOutcomeV1 =
  | { readonly kind: 'ready'; readonly session: SectionGeneratorSessionV1; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly reason: SectionGeneratorFailureReasonV1; readonly detail: string; readonly usage: SectionUsageV1 }

export interface SectionUsageV1 {
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly latencyMs: number
}

export type SectionGeneratorOutcomeV1 =
  | { readonly kind: 'fragment'; readonly fragment: DesignProgramSectionV1; readonly usage: SectionUsageV1; readonly structuredOutputMode?: StructuredOutputMode }
  | { readonly kind: 'budget-exhausted'; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly reason: SectionGeneratorFailureReasonV1; readonly detail: string; readonly usage: SectionUsageV1; readonly structuredOutputMode?: StructuredOutputMode }

export type SectionGeneratorFailureV1 = Extract<SectionGeneratorOutcomeV1, { readonly kind: 'failed' }>
export type SectionGeneratorBatchOpenFailureV1 = Extract<SectionGeneratorBatchOpenOutcomeV1, { readonly kind: 'failed' }>
```

The failure vocabulary is exactly `output-truncated`, `empty-output`, `invalid-output`,
`usage-unavailable`, `deadline-exceeded`, `provider-error`, `policy-mismatch`,
`model-not-published`, and `model-not-capable`. The first four come directly from the closed
structured-output `failureKind` family; do not duplicate a manual error-class list.

`openBatch` performs, in order:

1. local policy/generation/provider/deadline agreement checks;
2. one `assembleGenerationRequest` call;
3. one `listModels()` raced against the remaining batch deadline;
4. exact provider/model and structured-output capability validation;
5. creation of a session closing over the immutable assembled context and absolute deadline.

It performs no `generateObject` call. A failed open returns no session.

The local agreement is exact: `policy.provider === generationPolicy.provider === llm.provider`,
`policy.measuredModel === generationPolicy.model`,
`policy.totalMaxOutputTokens === generationPolicy.maxOutputTokens`, and
`policy.totalDeadlineMs === generationPolicy.deadlineMs`. The remaining batch deadline must be a
nonnegative safe integer no greater than both the policy total and `MAX_RUNTIME_TIMER_MS`; zero is an
already-expired `deadline-exceeded`, while malformed or over-ceiling values are `policy-mismatch`.
The absolute batch deadline begins at `openBatch` entry, so local assembly and catalogue latency both
consume it.

`generate` refuses zero token allocation or exhausted deadline before a provider call. Otherwise it
builds one request with system messages only from assembled instructions and one user JSON payload
containing assembled evidence, normalized requirements, task/direction/language/section plan,
authorized context, capability profile, resolved bounds, viewport, and that section's allocation.
Its schema requests only `DesignProgramSectionV1`. It races one call against
`min(perSectionDeadlineMs, remaining absolute batch deadline)` and never retries.

Each call must name the exact plan entry at its zero-based ordinal. Compare the four section fields
structurally: object-key insertion order is irrelevant, `requirementRefs` order is exact, and
missing/extra fields refuse. Its allocation must have exactly the five `SectionBudgetV1` keys, no
more and no fewer. Snapshot those five values once, require every value to be a nonnegative safe
integer, and require the token share not to exceed `policy.perSectionMaxOutputTokens`; use that same
snapshot for request params and prompt serialization. Violations are local `policy-mismatch`
failures with no provider call. Normalize prompt requirements
by taking unique ids in `sharedRequirementRefs` order followed by this section's `requirementRefs`
order, then mapping those ids to the batch's requirements. Thus shared requirements reach every call,
section-local requirements reach only their section, and a ref present in both lists appears once.

`buildSectionRealizationPrompt` returns the system messages copied from `assembled.instructions`, in
registry-selection order, followed by exactly one user message. Its JSON value has these keys:
`generationPolicy`, `evidence`, `requirements`, `taskId`, `direction`, `language`, `sectionPlan`,
`authorizedContext`, `capabilityProfile`, `resolvedBounds`, `viewport`, `section`, `ordinal`, and
`allocation`; `language` is the selected member's contract and `sectionPlan` is its complete frozen
plan. No evidence, requirement, context, or assignment string is promoted to a system message.

On success, the first and only traversal of `response.object` is
`parseDesignProgramSection(response.object)`. Usage and structured-output mode are retained on every
path where the provider supplied them.

Before touching `response.object`, require the response provider, model, and request id to equal the
exact frozen object request. Any mismatch is `provider-error` with the response's usage and
structured-output mode retained. Wrap the injected/default clock in a per-batch nondecreasing reader:
a wall-clock regression may consume no additional time, but it can never restore or enlarge the
absolute deadline or any timer duration. Any clock read that throws or is nonfinite permanently
expires the batch as `deadline-exceeded`; it must never create a nonfinite timer or `latencyMs`, and
if observed before catalogue/generation I/O it must refuse that I/O.

- [ ] **Step 1: Write failing prompt and adapter tests**

| Must assert | Mutation that must break it |
|---|---|
| opening then generating 3 sections calls `listModels` once and `generateObject` three times | catalogue check inside `generate` |
| no provider call occurs on open failure, zero token share, or expired deadline | move preflight after call |
| system messages equal instruction registry text only; sentinels in evidence/requirements/context occur only in user JSON | promote data into system content |
| shared requirements reach every section, local refs reach only their section, and cross-list duplicates appear once in plan order | send the whole requirement array |
| every call carries the same direction, contract, plan, evidence, and context hash, differing only in section/allocation | rebuild mutable batch context per call |
| provider/model/policy mismatch is local `policy-mismatch` before catalogue/call as applicable | delete each equality check |
| a mismatched ordinal/section or unsafe/over-cap allocation refuses before the provider call | trust an arbitrary session request |
| reordered section keys accept, but missing/extra section or allocation keys refuse; allocation getters are read once | stringify objects or validate only present fields |
| unpublished and structured-output-incapable descriptors produce their distinct reasons | accept first catalogue item |
| mismatched response provider, model, or request id is `provider-error` before object traversal with usage/mode retained | trust an unrelated response |
| each `StructuredOutputError.failureKind` maps to the exact closed reason without `instanceof` subclass enumeration | add manual class list or collapse kinds |
| a response with an array of 4,097 states is refused as bounded input | replace bounded parser with direct zod parse |
| deadline exactly at timer ceiling is accepted; one above refuses before `setTimeout` | remove runtime cap |
| assembly advances a mutable fake clock and a later backward clock reading never restores catalogue/call budget | start after assembly or subtract raw wall-clock readings |
| initial and later throwing/`NaN`/infinite clock reads expire closed with finite usage and no subsequent provider I/O | pass a nonfinite delay into `setTimeout` |
| throwing a string never crashes error classification and does not retry | assume `Error` or add retry |

- [ ] **Step 2: Run scoped tests; confirm missing-module failure**

- [ ] **Step 3: Implement the prompt, port vocabulary, batch session, and adapter exactly above**

Use one timer per catalogue/call race and clear it in `finally`. Clamp recorded elapsed time to the
remaining batch deadline. The assembly-deadline test must advance the fake clock from inside an input
getter that `assembleGenerationRequest` reads, so moving the entry timestamp after assembly makes the
test fail. Do not cache catalogue state across batches.

- [ ] **Step 4: Run every named mutation, restore, and confirm green**

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server test -- __tests__/features/frontier-realization/adapters
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-realization/domain/ports/section-generator.port.ts \
  apps/server/src/features/frontier-realization/adapters/outbound/section-realization-prompt.ts \
  apps/server/src/features/frontier-realization/adapters/outbound/llmSectionGenerator.ts \
  apps/server/__tests__/features/frontier-realization/adapters
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): generate one bounded section fragment"
```

---

### Task 5: Orchestrate bounded fan-out into one canonical program

**Files:**
- Create: `apps/server/src/features/frontier-realization/application/realizeDesignProgramBySection.ts`
- Create: `apps/server/src/features/frontier-realization/index.ts`
- Test: `apps/server/__tests__/features/frontier-realization/application/realizeDesignProgramBySection.test.ts`
- Test: `apps/server/__tests__/features/frontier-realization/application/per-section-realization.integration.test.ts`

**Interfaces:**
- Consumes: sealed direction set and lookup helpers, requirements, host viewport, section policy and remaining budgets, generator batch port, allocator, section validator/composer, authorized context, capability profile, and `DesignProgramCompiler`.
- Produces: `SECTION_REALIZATION_FAILURE_REASONS`; `SectionRealizationTraceV1`; `SectionRealizationOutcomeV1`; `realizeDesignProgramBySection(input, dependencies)`.

**Outcome shape:**

```ts
export interface RealizeDesignProgramBySectionInputV1 {
  readonly directionSet: DirectionSetV1
  readonly directionId: string
  readonly requirements: readonly GenerationRequirementV1[]
  readonly generationPolicy: GenerationRequestPolicyV1
  readonly instructionRegistry: FrozenInstructionRegistryV1
  readonly instructionIds: readonly string[]
  readonly evidence: readonly UntrustedEvidenceV1[]
  readonly sectionPolicy: SectionRealizationPolicyV1
  readonly remainingMaxOutputTokens: number
  readonly remainingDeadlineMs: number
  readonly viewport: DesignViewportV1
  readonly authorizedContext: CompilerAuthorizedContextV1
  readonly capabilityProfile: CandidateCapabilityProfileV1
}

export interface RealizeDesignProgramBySectionDependenciesV1 {
  readonly generator: SectionGeneratorPort
  readonly compiler: DesignProgramCompiler
  readonly allocate: typeof allocateSectionBudgets
  readonly validateSection: typeof validateSectionProgram
  readonly compose: typeof composeSectionProgram
}

export type SectionRealizationTraceV1 =
  | { readonly kind: 'validated'; readonly sectionId: string; readonly ordinal: number; readonly fragmentHash: string; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly sectionId: string; readonly ordinal: number; readonly stage: 'budget'; readonly detail: { readonly reason: 'zero-output-token-allocation' }; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly sectionId: string; readonly ordinal: number; readonly stage: 'provider'; readonly detail: SectionGeneratorFailureV1; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly sectionId: string; readonly ordinal: number; readonly stage: 'section'; readonly detail: { readonly issues: readonly SectionProgramIssueV1[] }; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly sectionId: string; readonly ordinal: number; readonly stage: 'program'; readonly detail: { readonly report: DesignProgramValidationReportV1 }; readonly usage: SectionUsageV1 }
  | { readonly kind: 'failed'; readonly sectionId: string; readonly ordinal: number; readonly stage: 'compiler'; readonly detail: { readonly diagnostics: readonly CompilerDiagnosticV1[] }; readonly usage: SectionUsageV1 }

export type SectionRealizationOutcomeV1 =
  | { readonly kind: 'program'; readonly program: DesignProgramV1; readonly compilation: DesignProgramCompilationV1; readonly sections: readonly SectionRealizationTraceV1[] }
  | { readonly kind: 'failed'; readonly reason: 'unknown-direction'; readonly sections: readonly []; readonly detail: { readonly directionId: string } }
  | { readonly kind: 'failed'; readonly reason: 'invalid-section-plan'; readonly sections: readonly []; readonly detail: { readonly issues: readonly SectionPlanRequirementIssueV1[] } }
  | { readonly kind: 'failed'; readonly reason: 'allocation-failed'; readonly sections: readonly []; readonly detail: { readonly message: string } }
  | { readonly kind: 'failed'; readonly reason: 'batch-open-failed'; readonly sections: readonly []; readonly detail: SectionGeneratorBatchOpenFailureV1 }
  | { readonly kind: 'failed'; readonly reason: 'section-failed'; readonly sections: readonly SectionRealizationTraceV1[]; readonly detail: { readonly failedSectionIds: readonly string[] } }
  | { readonly kind: 'failed'; readonly reason: 'composition-invalid'; readonly sections: readonly SectionRealizationTraceV1[]; readonly detail: { readonly report: DesignProgramValidationReportV1 } }
  | { readonly kind: 'failed'; readonly reason: 'final-compile-failed'; readonly sections: readonly SectionRealizationTraceV1[]; readonly detail: { readonly diagnostics: readonly CompilerDiagnosticV1[] } }
```

Every failure detail is reason-specific and structured. No branch may replace these reports with one
free-form message.

`SECTION_REALIZATION_FAILURE_REASONS` contains exactly `unknown-direction`,
`invalid-section-plan`, `allocation-failed`, `batch-open-failed`, `section-failed`,
`composition-invalid`, and `final-compile-failed`. Use `directionSet.taskId` as the task id throughout.
The selected batch member is the exact direction/contract/section-plan triple for `directionId`;
missing any member of that triple is `unknown-direction`, never a first-member fallback.

**Orchestration algorithm, exact:**

1. resolve the selected member; refuse unknown direction without fallback;
2. re-run contextual section-plan requirement validation against the supplied requirements;
3. resolve candidate bounds and allocate all sections before opening the provider batch;
4. open exactly one generator batch;
5. process plan entries through a worker pool of
   `min(policy.maxParallelSections, sectionCount)` workers;
6. each worker takes the next ordinal, returns budget exhaustion without a call for zero shares, or
   awaits `session.generate` and then `validateSectionProgram` before taking another ordinal;
7. all workers settle; store every trace/result by ordinal, not completion order;
8. if any section failed, return all ordered traces and no program;
9. compose all validated sections, run canonical final parse, then compile the complete program;
10. return program, compilation, and ordered traces only after final compile succeeds.

The worker index increment is synchronous and single-threaded before the first await. No promise may
write an output slot other than its claimed ordinal. Catch known composition/compilation failures into
structured batch failures and rethrow programmer errors.

The boundary mapping is exact:

- catch only `SectionAllocationError` as `allocation-failed`; rethrow any other allocator/resolver
  exception;
- a zero-share allocation, or a session's defensive `budget-exhausted`, becomes a `budget` trace
  with usage `{ inputTokens: null, outputTokens: null, latencyMs: 0 }` unless the session supplied its
  own usage;
- a generator `failed` outcome becomes a `provider` trace carrying that complete failure object;
- map the three invalid validator stages one-for-one to `section`, `program`, and `compiler` traces,
  preserving complete issue/report/diagnostic arrays and the generator usage;
- catch only `DesignProgramValidationError` from final composition as `composition-invalid`,
  reconstructing `{ bounds, integrity }`; `SectionCompositionError` denotes an internal ordering
  invariant violation and is rethrown;
- catch only `DesignProgramCompilationFailedError` from the final compile as
  `final-compile-failed`, preserving diagnostics; rethrow every other compiler exception.

For each claimed section ordinal, pass stable unique requirement ids in
`sectionPlan.sharedRequirementRefs` order followed by that section's `requirementRefs` order as the
authorized requirement list for local validation; a duplicate across the two lists appears once.
Never authorize a sibling-only requirement id merely because it exists in the original requirements
array. Pass `evidence.map(({ evidenceId }) => evidenceId)` as the authorized evidence list. The
batch-open request receives the exact original
generation policy, registry, instruction ids, evidence, requirements, selected member, viewport,
authorized context, capability profile, resolved bounds, section policy, and remaining deadline.
The final compiler receives the composed program with the same authorized context and capability
profile.

- [ ] **Step 1: Write failing orchestration and offline integration tests**

| Must assert | Mutation that must break it |
|---|---|
| unknown direction refuses before allocator, catalogue, or provider | first-member fallback |
| stale/mismatched requirements refuse before provider | omit contextual revalidation |
| prompt isolation and local validator authorization agree exactly; a sibling-only requirement ref is rejected in the sibling's section trace | authorize every supplied requirement id |
| with concurrency 2 and 5 sections, maximum in-flight provider calls is exactly 2 | `Promise.all` all sections or sequential loop |
| a worker does not request its next section until local compiler validation of the current section settles | release slot after provider response |
| deliberately reverse provider completion; traces, root children, states, decisions, and operations remain plan ordered | append on completion |
| zero-share sections produce budget traces and no provider call | clamp share or call anyway |
| one invalid fragment plus valid siblings returns every ordered trace and no `program` key | return partial composition or early-cancel siblings |
| local compiler diagnostics remain complete and section attributed | flatten or discard diagnostics |
| a final composition/compiler failure is distinct from a section failure | treat all failures as provider invalid-output |
| only the three known allocation/composition/compile error classes are caught; programmer errors reject | catch every thrown value into a free-form failure |
| batch open once, catalogue once, one call per positive-budget section, zero retries | open session per worker or retry |

Offline integration fixture: three planned sections `hero`, `proof`, `cta`; one generated token and
one valid language rule; host viewport `1440 × 900..4000`; a real authorized context and capability
profile; provider double resolves `cta`, `proof`, `hero`; each fragment has a namespaced container and
one text child. Assert the final canonical program parses, actual compiler returns operations and a
source map, section children are `[hero, proof, cta]`, and no workspace/document adapter exists in the
dependency graph.

Failure integration fixture: make only `proof` reference `foreign/state`. Assert its trace contains
the exact program-integrity report, the two valid siblings still settle, and neither a program nor a
compilation is returned.

Add a real-compiler three-section integration fixture with legal tightened minima for the five
additive whole-program bounds. Give each section its deterministic share so the final plan-order sum
meets every original minimum. Assert all local validations pass under the derived local profile,
final composition parses under the original resolved bounds, and the final compiler receives and
enforces the original capability profile. A companion below-minimum final fixture must fail only at
the final whole-program boundary, never by applying the whole minimum separately to one section.

- [ ] **Step 2: Run scoped tests and confirm missing application module failure**

```bash
pnpm --filter server test -- __tests__/features/frontier-realization/application
```

- [ ] **Step 3: Implement ordered bounded workers, complete trace union, final composition, and final compile**

No `Promise.all(plan.sections.map(...))`; that ignores the concurrency ceiling. No sequential
`for await` over all sections; that violates the approved fan-out design.

- [ ] **Step 4: Run named concurrency/order/failure mutations, restore, and return to green**

- [ ] **Step 5: Verify the complete slice and commit**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-planning \
  __tests__/contracts/frontier-realization \
  __tests__/features/frontier-planning \
  __tests__/features/frontier-realization
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-realization/application/realizeDesignProgramBySection.ts \
  apps/server/src/features/frontier-realization/index.ts \
  apps/server/__tests__/features/frontier-realization/application
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): compose validated section realizations"
```

---

## Whole-slice review and verification

After Task 5, review the submodule range from the pre-Task-1 base through Task 5 with two explicit
verdicts: plan/spec compliance and five-axis code quality. A reviewer must inspect the saved diff,
not a paraphrase, and must run the scoped suites plus at least the two integration fixtures.

Fix rounds are capped at five. Rounds 1–3 return to the same implementer; rounds 4–5 use a fresh
implementer. Every fix round gets a scoped re-review. The controller owns every git commit.

Final verification, after the final code commit and from a clean submodule index:

```bash
pnpm --filter server test
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server status --short
git status --short
```

Expected: full suite exit 0, explicit typecheck exit 0, lint exit 0; the only submodule untracked path
is the inherited `apps/server/.private/` tree; the superproject still shows only the intentionally
unstaged private-repo pointer changes.
