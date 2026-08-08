# Direction Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the planning stage the product's quality rests on — a prompt plus context becomes several structurally distinct design directions, each with one shared design-language contract — and wire the realizer to consume a direction instead of ignoring it.

**Architecture:** A new `frontier-planning` feature owning a `DirectionSetV1` artifact, a structural diversity screen that refuses a set whose members differ only in aesthetics, one bounded LLM port producing the set, and a change to the realization prompt so a direction actually reaches the model. `DirectionHypothesisV1` and `DesignLanguageContractV1` already exist as contracts with zero producers; this plan gives them one.

**Tech Stack:** TypeScript, zod (strict), vitest, `@fast-check/vitest`. No new dependency.

## Global Constraints

- Contracts are **server-private** under `apps/server/src/contracts/frontier-*`; never `packages/server/api-contracts`.
- Every hash is **derived, never asserted** (`hashCanonicalJsonValue` from `@repo/shared`).
- Untrusted input goes through `parseBoundedArtifact` from `contracts/shared/boundedParse.ts`.
- Closed enumerations over free-form strings; **every enum member needs a producing test.**
- Comments explain WHY, not what. English only. **A comment must not claim a stronger guarantee than the code provides** — the previous plan collected findings for exactly that, because the next reader trusts the comment and stops looking for a safeguard that is not there.
- Model identity is the **MEASURED** identity from the provider's own `listModels()` catalogue.
- **The Moonshot coding surface rejects any temperature but its own** (measured 2026-08-08: `400 invalid temperature: only 1 is allowed for this model`), so sampling is a frozen-policy field and absent by default. Native `response_format` **works** there (measured same day).
- Run `pnpm --filter server check-types` **explicitly**. `pnpm --filter server test` prints `Type Errors  no errors` covering only `*.types.test.ts` and can exit non-zero while printing that line. Capture exit codes directly, never through a pipe.
- Verification per task: `pnpm --filter server test -- <paths>`, then `check-types`, then `pnpm --filter server lint`. All three clean before committing.

## A deliberate departure from the plan template: assertion contracts, not test code

This plan specifies **what each test must assert and what must break it**, with exact fixture data — but it does **not** contain finished test code.

That is not laziness, and it is not a placeholder. In the previous plan I wrote complete test code that I had never executed, and four of four Important review findings traced to it: an `expectTypeOf` assertion that could not pass because `toMatchTypeOf` ignores excess properties, an accept-case assertion so loose that mangling the return value still passed 70/70, an outcome union that could not express two of its own cases, and a change-detector advertised as an exhaustiveness guard. Each reached the implementer **as a requirement**, and the good implementers had to argue their way out of it.

So: implementation code appears in full, because it is implementation. Test *intent* appears as a contract precise enough to be falsifiable — inputs, expected outputs, and the mutation that must break it — and the assertion code is written by the implementer in a tool that runs it. An implementer who cannot satisfy a contract as written should say so rather than weaken it.

---

## Scope check

The product spec covers five independent subsystems. This plan is one. The others, in dependency order:

1. **This plan** — the direction planner. Everything downstream consumes its output.
2. `2026-08-08-per-section-realization.md` — decompose realization per section with per-step validation.
3. `2026-08-08-gate-repair-edge.md` — findings drive bounded repair; detailed feedback, not binary.
4. `2026-08-08-layout-solver.md` — deterministic geometry after generation.
5. `2026-08-08-presentation-and-edit-capture.md` — diversity ordering with no quality claim; capture edits, not picks.

## File structure

| File | Responsibility |
|---|---|
| `src/contracts/frontier-planning/directionSet.ts` | the `DirectionSetV1` artifact: N directions each paired with one design-language contract, hash-derived |
| `src/contracts/frontier-planning/plannerPolicy.ts` | the frozen planner policy: direction count, model identity, sampling, diversity thresholds, prompt version |
| `src/contracts/frontier-planning/index.ts` | barrel |
| `src/features/frontier-planning/domain/structuralDiversity.ts` | pure: does this set differ in STRUCTURE, or only in aesthetics |
| `src/features/frontier-planning/domain/ports/direction-planner.port.ts` | the port and its outcome union |
| `src/features/frontier-planning/adapters/outbound/llmDirectionPlanner.ts` | one bounded LLM attempt producing a direction set |
| `src/features/frontier-authoring/adapters/outbound/a0-realization-prompt.ts` (modify) | take a direction and a contract, not a bare `directionId` |

Consumed unchanged: `contracts/frontier-authoring/direction.ts` (`DirectionHypothesisSchema`, 13 bounded fields), `contracts/frontier-authoring/design-language.ts` (`DesignLanguageContractSchema`, a union whose token references must close against `projectTokenRefs` ∪ `generatedTokens`).

---

### Task 1: The `DirectionSetV1` artifact

**Files:**
- Create: `apps/server/src/contracts/frontier-planning/directionSet.ts`
- Create: `apps/server/src/contracts/frontier-planning/index.ts`
- Test: `apps/server/__tests__/contracts/frontier-planning/directionSet.test.ts`

**Interfaces:**
- Consumes: `DirectionHypothesisSchema` and `DirectionHypothesisV1` from `contracts/frontier-authoring/direction`; `DesignLanguageContractSchema` and `DesignLanguageContractV1` from `contracts/frontier-authoring/design-language`; `ArtifactDigestSchema` from `contracts/frontier-run/artifact-ref`; `BoundedIdSchema` and `parseBoundedArtifact` from `contracts/shared/boundedParse`.
- Produces: `MIN_DIRECTIONS = 2`, `MAX_DIRECTIONS = 4`, `DirectionSetSchema`, `type DirectionSetBodyV1`, `type DirectionSetV1`, `hashDirectionSet(body): string`, `parseDirectionSet(input): DirectionSetV1`, `directionById(set, id): DirectionHypothesisV1 | undefined`, `contractForDirection(set, id): DesignLanguageContractV1 | undefined`.

**Acceptance criteria (falsifiable):**
1. A set carries between 2 and 4 members. One direction is not a set — the whole point is a choice — and four is the ceiling the research supports without evidence for more.
2. Every member pairs **exactly one** direction with **exactly one** design-language contract. A direction with no contract, or two contracts, does not parse.
3. Direction ids are unique within the set, and a duplicate does not parse.
4. `hashDirectionSet` is derived over the canonical body and re-checked at parse time; a set whose body was edited after hashing does not parse.
5. Key order does not change the hash.

- [ ] **Step 1: Write the failing tests from these contracts**

Fixture: a helper `makeDirectionSet(count)` that builds `count` members with ids `direction-0..N`, each direction having distinct `informationArchitecture` and `hierarchyPrinciples` lists (so Task 2's screen would pass), and each contract being the smallest valid greenfield contract — one generated token plus one rule that references it, because the union's superRefine requires every token reference to close against `projectTokenRefs ∪ generatedTokens`.

Assertion contracts:

| Must assert | Must break it |
|---|---|
| a 2-member and a 4-member set parse and round-trip identical | — |
| a 1-member set is refused | changing `MIN_DIRECTIONS` to 1 |
| a 5-member set is refused | changing `MAX_DIRECTIONS` to 5 |
| a member whose `contract` key is absent is refused | making `contract` optional in the schema |
| two members sharing a direction `id` are refused, and the message names the id | deleting the uniqueness superRefine |
| a set with one field edited after hashing is refused with a message matching `/does not match its canonical body/` | removing the hash re-check |
| `hashDirectionSet` over the same body with reversed key order equals the original hash | — |
| `directionById` and `contractForDirection` return `undefined` for an unknown id, not a throw and not a first-member fallback | returning `set.members[0]` on miss |

The last row matters more than it looks: a lookup that silently falls back to the first member would let the realizer render direction A's tree under direction B's contract, and every downstream artifact would be internally consistent and wrong.

- [ ] **Step 2: Run them and confirm they fail**

Run: `pnpm --filter server test -- __tests__/contracts/frontier-planning/directionSet.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```ts
// src/contracts/frontier-planning/directionSet.ts
import { hashCanonicalJsonValue, type CanonicalJsonValue } from '@repo/shared'
import { z } from 'zod'
import {
  DesignLanguageContractSchema,
  type DesignLanguageContractV1,
} from '../frontier-authoring/design-language'
import {
  DirectionHypothesisSchema,
  type DirectionHypothesisV1,
} from '../frontier-authoring/direction'
import { ArtifactDigestSchema } from '../frontier-run/artifact-ref'
import { BoundedIdSchema, parseBoundedArtifact } from '../shared/boundedParse'

/**
 * The planner's output: several structurally distinct directions, each with the ONE design-language
 * contract its screens share (§10.4).
 *
 * Two below is not a set — the product shows a choice, and §7.5's "go wide internally" needs width to
 * be wide over. Four above is a ceiling with no evidence behind going further, and every extra
 * direction is a realization we pay for.
 *
 * The contract is paired with the direction rather than held once for the set, because §10.4 gives each
 * direction its own and because a direction's aesthetic commitments are PART of the direction. A
 * set-wide contract would erase the axis §10.3 uses to tell a direction from a realization: with the
 * aesthetics fixed for everyone, two members could differ only in structure, and the rule that
 * "different colors or spacing over one shared structure are realizations" would have nothing left to
 * discriminate on.
 */
export const MIN_DIRECTIONS = 2
export const MAX_DIRECTIONS = 4

const DirectionSetMemberSchema = z
  .object({
    direction: DirectionHypothesisSchema,
    contract: DesignLanguageContractSchema,
  })
  .strict()

export type DirectionSetMemberV1 = z.infer<typeof DirectionSetMemberSchema>

const DirectionSetBodyShape = z
  .object({
    schemaVersion: z.literal(1),
    setId: BoundedIdSchema,
    taskId: BoundedIdSchema,
    /** The planner policy this set was produced under; a study or a bug report needs it. */
    plannerPolicyHash: ArtifactDigestSchema,
    members: z
      .array(DirectionSetMemberSchema)
      .min(MIN_DIRECTIONS)
      .max(MAX_DIRECTIONS),
    plannedAt: z.string().datetime(),
  })
  .strict()

export type DirectionSetBodyV1 = z.infer<typeof DirectionSetBodyShape>

/** Shared by the body schema and the hashed envelope so the two cannot disagree. */
function refineDirectionSet(
  body: DirectionSetBodyV1,
  ctx: z.RefinementCtx,
): void {
  const ids = body.members.map((member) => member.direction.id)
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['members'],
        message: `direction id "${id}" appears twice; a realization cannot be named as a second direction`,
      })
    }
    seen.add(id)
  }
}

export const DirectionSetBodySchema =
  DirectionSetBodyShape.superRefine(refineDirectionSet)

export function hashDirectionSet(body: DirectionSetBodyV1): string {
  return hashCanonicalJsonValue(body as unknown as CanonicalJsonValue)
}

export const DirectionSetSchema = DirectionSetBodyShape.extend({
  setHash: ArtifactDigestSchema,
})
  .strict()
  .superRefine((set, ctx) => {
    const { setHash, ...body } = set
    refineDirectionSet(body as DirectionSetBodyV1, ctx)
    if (hashDirectionSet(body as DirectionSetBodyV1) !== setHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['setHash'],
        message: 'direction set hash does not match its canonical body',
      })
    }
  })

export type DirectionSetV1 = z.infer<typeof DirectionSetSchema>

export function parseDirectionSet(input: unknown): DirectionSetV1 {
  return parseBoundedArtifact(DirectionSetSchema, input, 'direction set')
}

/**
 * Lookups return `undefined` on a miss, never a fallback.
 *
 * A lookup that returned the first member on a miss would let a tree built for one direction be
 * rendered under another's language contract, and every artifact downstream would be internally
 * consistent and wrong — the hardest class of bug to see.
 */
export function directionById(
  set: DirectionSetV1,
  id: string,
): DirectionHypothesisV1 | undefined {
  return set.members.find((member) => member.direction.id === id)?.direction
}

export function contractForDirection(
  set: DirectionSetV1,
  id: string,
): DesignLanguageContractV1 | undefined {
  return set.members.find((member) => member.direction.id === id)?.contract
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

- [ ] **Step 5: Run each mutation in the contract table above, confirm the named test fails, revert, confirm green. Report each result.**

- [ ] **Step 6: Verify and commit**

```bash
pnpm --filter server test -- __tests__/contracts/frontier-planning
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add apps/server/src/contracts/frontier-planning apps/server/__tests__/contracts/frontier-planning
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): the direction set, paired with its language contract"
```

---

### Task 2: The structural diversity screen

**Files:**
- Create: `apps/server/src/features/frontier-planning/domain/structuralDiversity.ts`
- Create: `apps/server/src/features/frontier-planning/domain/frontier-planning.errors.ts`
- Test: `apps/server/__tests__/features/frontier-planning/structuralDiversity.test.ts`

**Interfaces:**
- Consumes: `DirectionSetV1`, `MIN_DIRECTIONS` from Task 1; `DirectionHypothesisV1`.
- Produces: `STRUCTURAL_FIELDS`, `UNSCREENED_FIELDS`, `type StructuralOverlapV1`, `type DiversityScreenV1`, `screenStructuralDiversity(set, refuseAtOverlap): DiversityScreenV1`.

**Why this task exists.** §10.3: *"Different colors or spacing over one shared structure are realizations, not separate directions."* Without a screen, a planner satisfies "give me three directions" with one layout in three palettes, we pay to realize all three, and the user is offered a false choice. The research puts a number on why that is worse than useless: below a selector-quality threshold of ≈0.567, diverse candidates are **actively harmful** — and we are below it, so the diversity has to be real or not attempted.

**The screen runs BEFORE realization.** That is the whole economic point: rejecting a degenerate set costs one planner call, and realizing it costs N.

**Acceptance criteria (falsifiable):**
1. Two directions with identical structural fields and different aesthetic fields are reported as **not distinct**, naming the pair and the overlap. This is the §10.3 case and the reason the module exists.
2. Two directions differing in **any one** structural field below the threshold are distinct. Distinctness must not require differing on all four.
3. Overlap is computed **only** over `STRUCTURAL_FIELDS`; changing an aesthetic field cannot change any reported overlap.
4. The measure is symmetric — swapping the two directions gives the same overlap — and a direction compared with itself gives overlap exactly 1.
5. The screen reports per-pair, per-field overlap, so a refusal is attributable to a field rather than to a verdict.
6. The threshold is a parameter, not a literal in the function body, and the caller passes it from the frozen policy.
7. **The documented limitation is in the code:** this is lexical overlap over normalized tokens, so a paraphrase of the same structure defeats it. The comment must say that plainly and must not claim semantic distinctness.
8. `refuseAtOverlap` is finite and in `[0,1]`; invalid input throws `DirectionDiversityThresholdInvalidError`. A pair whose overlap reaches the threshold is refused (`>=`), so `1` still refuses normalized structural equivalence rather than becoming a no-op.

- [ ] **Step 1: Write the failing tests from these contracts**

Fixtures, exact:

- `structurallyIdentical`: two directions sharing `informationArchitecture: ['hero', 'features', 'pricing', 'faq']`, `interactionModel: ['scroll']`, `hierarchyPrinciples: ['size contrast']`, `compositionPrinciples: ['centered column']`, differing only in `aestheticPrinciples` (`['warm, editorial']` vs `['cool, technical']`) and in their token values.
- `oneStructuralFieldDiffers`: as above but the second has `informationArchitecture: ['sidebar nav', 'dense table', 'inline filters']`.
- `allDiffer`: four disjoint structural lists.

| Must assert | Must break it |
|---|---|
| `structurallyIdentical` → `distinct: false`, and the reported pair names both ids | including `aestheticPrinciples` in `STRUCTURAL_FIELDS` |
| `oneStructuralFieldDiffers` → `distinct: true` | requiring all four fields to differ |
| for `structurallyIdentical`, changing only `aestheticPrinciples` on one member leaves every reported overlap number byte-identical | reading an aesthetic field in the overlap computation |
| `overlap(a, b) === overlap(b, a)` for every pair in `allDiffer` | any asymmetric normalization |
| `overlap(a, a) === 1` exactly, not `≈1` | a similarity that cannot reach 1 |
| `oneStructuralFieldDiffers` has overlap exactly `0.75` (one field at 0, three at 1), so a threshold of `0.8` makes it distinct and a threshold of `0.5` makes it offend — proving the parameter is live | hardcoding the threshold |
| `oneStructuralFieldDiffers` is distinct at the policy threshold | replacing the mean with `Math.max` — it shares `interactionModel: ['scroll']`, so a max scores it 1 and refuses it |
| a set of 2 identical members reports exactly 1 offending pair, and a set of 3 identical members reports 3 | comparing only adjacent members instead of all pairs |
| the `0.75` pair is refused at `0.75` and accepted at `0.76`; normalized structural equivalence is refused at `1` | changing `>=` to `>` |
| `NaN`, both infinities, `-0.5`, and `1.5` throw the named error | deleting threshold validation |

The last row is the one a plausible implementation gets wrong: comparing `members[i]` with `members[i+1]` looks like a pairwise scan and misses the pair `(0, 2)`.

Property test (`invariants/` folder, `_arbitraries.ts` alongside, per the repo's testing conventions): over arbitrary principle lists, overlap is symmetric, lies in `[0, 1]`, and equals 1 exactly when the normalized structural sets are equal.

- [ ] **Step 2: Run them and confirm they fail**

- [ ] **Step 3: Write the implementation**

```ts
// src/features/frontier-planning/domain/frontier-planning.errors.ts
import { AppError } from '../../../shared/errors/base-error'

export class DirectionDiversityThresholdInvalidError extends AppError {
  readonly code = 'DIRECTION_DIVERSITY_THRESHOLD_INVALID'
  readonly httpStatus = 500
}
```

```ts
// src/features/frontier-planning/domain/structuralDiversity.ts
import type { DirectionHypothesisV1 } from '../../../contracts/frontier-authoring/direction'
import type { DirectionSetV1 } from '../../../contracts/frontier-planning'
import { DirectionDiversityThresholdInvalidError } from './frontier-planning.errors'

/**
 * §10.3's rule, made checkable before we pay to realize anything:
 *
 * > "Different colors or spacing over one shared structure are realizations, not separate directions."
 *
 * So the screen reads STRUCTURE only. If two directions agree on information architecture, interaction
 * model, hierarchy and composition, they are one direction in two palettes however different their
 * aesthetic prose is — and offering them as a choice is a false choice. The research makes that worse
 * than merely wasteful: below a selector-quality threshold of about 0.567, diverse candidates are
 * actively harmful, and our selector is below it.
 *
 * **Stated limitation, because an overclaiming comment is a defect here.** This is LEXICAL overlap over
 * normalized tokens. A planner that paraphrases the same architecture in different words defeats it
 * completely. It catches the degenerate case — literally the same lists — cheaply and deterministically;
 * whether a pair scoring below 1 is degenerate is a judgement the caller makes by choosing the
 * threshold. It does not measure semantic distinctness and must never be described as doing so.
 */
export const STRUCTURAL_FIELDS = [
  'informationArchitecture',
  'interactionModel',
  'hierarchyPrinciples',
  'compositionPrinciples',
] as const satisfies readonly (keyof DirectionHypothesisV1)[]

/**
 * Every remaining field. None of them reaches the overlap SCORE — `id` is read, but only to label a
 * reported pair, never to compare two directions.
 *
 * This list exists to make the partition TOTAL rather than to document a preference. A field that
 * appears in neither list is a field nobody decided about, and the decision that matters — does this
 * axis distinguish two directions, or is it a realization detail? — is exactly the one §10.3 turns on.
 * The assertion below makes the typechecker ask it: add a field to `DirectionHypothesisSchema` and
 * this module stops compiling until someone classifies it.
 */
export const UNSCREENED_FIELDS = [
  'id',
  'thesis',
  'problemStrategy',
  'contentStrategy',
  'aestheticPrinciples',
  'requiredStates',
  'precedentRefs',
  'projectRulesToPreserve',
  'deliberateBreaks',
] as const satisfies readonly (keyof DirectionHypothesisV1)[]

export type StructuralFieldV1 = (typeof STRUCTURAL_FIELDS)[number]

/**
 * The partition is total and disjoint, checked at compile time. `Exclude` both ways: a field in
 * neither list leaves the first `never` unsatisfied, and a field in both leaves the second.
 */
type UnclassifiedField = Exclude<
  keyof DirectionHypothesisV1,
  StructuralFieldV1 | (typeof UNSCREENED_FIELDS)[number]
>
type DoublyClassifiedField = Extract<
  StructuralFieldV1,
  (typeof UNSCREENED_FIELDS)[number]
>
const _everyFieldIsClassified: UnclassifiedField extends never ? true : never = true
const _noFieldIsClassifiedTwice: DoublyClassifiedField extends never ? true : never = true
void _everyFieldIsClassified
void _noFieldIsClassifiedTwice

/** Lowercased, punctuation-stripped, whitespace-collapsed — so casing alone never reads as diversity. */
function normalize(principle: string): string {
  return principle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token.length > 0)
    .join(' ')
}

function normalizedSet(values: readonly string[]): ReadonlySet<string> {
  return new Set(values.map(normalize).filter((value) => value.length > 0))
}

/**
 * Jaccard overlap. Two empty sets are treated as fully overlapping (1), not as undefined: a planner
 * that emitted no architecture for either direction has told us nothing that distinguishes them, and
 * scoring that as maximal diversity would let an empty answer pass the screen.
 */
function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 && right.size === 0) return 1
  let shared = 0
  for (const value of left) if (right.has(value)) shared += 1
  // `shared <= min(left.size, right.size)`, so `union >= max(left.size, right.size) >= 1` — the early
  // return above already took the only case where the divisor could be 0.
  const union = left.size + right.size - shared
  return shared / union
}

export interface StructuralOverlapV1 {
  readonly leftDirectionId: string
  readonly rightDirectionId: string
  readonly byField: Readonly<Record<StructuralFieldV1, number>>
  /** The MEAN per-field overlap. See `structuralOverlap` for why not the max. */
  readonly overlap: number
}

export interface DiversityScreenV1 {
  readonly distinct: boolean
  readonly refuseAtOverlap: number
  /** Every pair, so a reviewer sees the margins and not only the failures. */
  readonly pairs: readonly StructuralOverlapV1[]
  readonly offendingPairs: readonly StructuralOverlapV1[]
}

export function structuralOverlap(
  left: DirectionHypothesisV1,
  right: DirectionHypothesisV1,
): StructuralOverlapV1 {
  const byField = {} as Record<StructuralFieldV1, number>
  for (const field of STRUCTURAL_FIELDS) {
    byField[field] = jaccard(normalizedSet(left[field]), normalizedSet(right[field]))
  }
  return {
    leftDirectionId: left.id,
    rightDirectionId: right.id,
    byField: Object.freeze(byField),
    // MEAN, not max. The max reads well — "agree on any one axis and you are one direction" — and is
    // wrong in practice: `interactionModel: ['scroll']` is near-universal for a web screen, so a pair
    // that differs in architecture while scrolling like everything else scores 1 under a max and is
    // refused. The suite pins that pair (`oneStructuralFieldDiffers`: mean 0.75, max 1).
    // The mean lets one shared axis be outvoted by three that differ, which is the case §10.3 is
    // about: the degenerate set agrees on ALL FOUR and still scores 1.
    overlap:
      STRUCTURAL_FIELDS.reduce((total, field) => total + byField[field], 0) /
      STRUCTURAL_FIELDS.length,
  }
}

export function screenStructuralDiversity(
  set: DirectionSetV1,
  refuseAtOverlap: number,
): DiversityScreenV1 {
  if (!Number.isFinite(refuseAtOverlap) || refuseAtOverlap < 0 || refuseAtOverlap > 1) {
    throw new DirectionDiversityThresholdInvalidError(
      'the structural overlap refusal threshold is outside the unit interval',
    )
  }
  const pairs: StructuralOverlapV1[] = []
  // ALL pairs, not adjacent ones. An adjacent scan never compares (0, 2), so a three-member set whose
  // first and last directions are one structure — and whose middle one differs from both — would be
  // reported distinct. It also under-reports which pairs collide.
  for (let i = 0; i < set.members.length; i += 1) {
    for (let j = i + 1; j < set.members.length; j += 1) {
      pairs.push(
        structuralOverlap(set.members[i]!.direction, set.members[j]!.direction),
      )
    }
  }
  const offendingPairs = pairs.filter(
    (pair) => pair.overlap >= refuseAtOverlap,
  )
  return {
    distinct: offendingPairs.length === 0,
    refuseAtOverlap,
    pairs,
    offendingPairs,
  }
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

- [ ] **Step 5: Run every mutation in the table, confirm the named test fails, revert, confirm green. Report each.**

- [ ] **Step 6: Verify and commit**

```bash
pnpm --filter server test -- __tests__/features/frontier-planning
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add apps/server/src/features/frontier-planning apps/server/__tests__/features/frontier-planning
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): refuse a direction set that differs only in palette"
```

---

### Task 3: The frozen planner policy

**Files:**
- Create: `apps/server/src/contracts/frontier-planning/plannerPolicy.ts`
- Modify: `apps/server/src/contracts/frontier-planning/index.ts` (append exports)
- Test: `apps/server/__tests__/contracts/frontier-planning/plannerPolicy.test.ts`

**Interfaces:**
- Consumes: `MIN_DIRECTIONS`, `MAX_DIRECTIONS` from Task 1; `ModelId` from `features/ai/domain/ai.types`; `ArtifactDigestSchema`; `BoundedIdSchema`, `StableCodeSchema`, `VersionSchema`, `UnitIntervalSchema`, `parseBoundedArtifact`.
- Produces: `MAX_PLANNER_DEADLINE_MS = 2_147_483_647`, `PlannerPolicySchema`, `type PlannerPolicyBodyV1`, `type PlannerPolicyV1`, `hashPlannerPolicy(body)`, `parsePlannerPolicy(input)`.

**Acceptance criteria (falsifiable):**
1. `directionCount` is within `MIN_DIRECTIONS..MAX_DIRECTIONS`, bounds imported from Task 1 rather than restated. A second copy of those numbers is a second opinion about what a set is.
2. `refuseAtOverlap` is in **`(0, 1]`** and is required — there is no default, so no call site can inherit a threshold nobody chose. The pure screen remains total at `0`, but a published policy may not select it: every overlap is at least zero, so `0` refuses even pairwise-disjoint directions and can never publish a usable set.
3. `temperature` is **optional**, and its comment records the measured reason: the Moonshot coding surface rejects any temperature but its own, so absent means "send none", which is not the same as sending a default. Presence records the chosen sampling parameter; absence records reliance on the surface default. Neither is a reproducibility claim — temperature-zero requests are measured to remain nondeterministic.
4. The policy hash is derived and re-checked at parse time.
5. The policy carries `measuredModel` as a **required** field — a policy without it does not parse. The contract can enforce presence and nothing more: no schema can distinguish a measured model name from an invented one. Enforcing that it was *measured* is Task 4's obligation, pinned there by a test comparing the value against a `listModels()` response. Do **not** write a test that asserts what a doc comment says; a test over prose is a change detector wearing a guarantee's clothes.
6. `deadlineMs` is at most `MAX_PLANNER_DEADLINE_MS = 2_147_483_647`, the greatest delay Node's timer can represent without clamping it to 1 ms. A frozen policy must describe an executable deadline; accepting a larger safe integer would make the adapter expire days early and then record the rejected duration as latency.

- [ ] **Step 1: Write the failing tests from these contracts**

| Must assert | Must break it |
|---|---|
| a well-formed policy parses and round-trips | — |
| `directionCount: 1` and `directionCount: 5` are both refused | widening the bound |
| a policy with `refuseAtOverlap` absent is refused | giving it a default |
| `refuseAtOverlap: 0` is refused, while `0.000001` and `1` both parse | replacing the positive bound with a non-negative one |
| a policy with `measuredModel` absent is refused | making the field optional or defaulted |
| a policy with `temperature` absent parses, and the parsed value has no `temperature` key at all | making it required-nullable |
| a policy edited after hashing is refused with `/does not match its canonical body/` | removing the hash re-check |
| `directionCount`'s bounds equal `MIN_DIRECTIONS`/`MAX_DIRECTIONS` by import, asserted by comparing against those constants rather than against literals | restating the numbers |
| `deadlineMs: MAX_PLANNER_DEADLINE_MS` parses and `MAX_PLANNER_DEADLINE_MS + 1` is refused | widening the field to every JavaScript safe integer |
| the parsed policy is frozen, and an oversized untrusted envelope is refused by the bounded-parser error before zod traverses it | replacing `parseBoundedArtifact` with `PlannerPolicySchema.parse` |

- [ ] **Step 2: Run them and confirm they fail**

- [ ] **Step 3: Write the implementation**

```ts
// src/contracts/frontier-planning/plannerPolicy.ts
import { hashCanonicalJsonValue, type CanonicalJsonValue } from '@repo/shared'
import { z } from 'zod'
import type { ModelId } from '../../features/ai/domain/ai.types'
import { ArtifactDigestSchema } from '../frontier-run/artifact-ref'
import {
  BoundedIdSchema,
  StableCodeSchema,
  UnitIntervalSchema,
  VersionSchema,
  parseBoundedArtifact,
} from '../shared/boundedParse'
import { MAX_DIRECTIONS, MIN_DIRECTIONS } from './directionSet'

export const MAX_PLANNER_DEADLINE_MS = 2_147_483_647

/**
 * Everything about a planning call that affects its output, frozen in one record.
 *
 * Not for a study — for support. When a user reports that a generated screen is wrong, the first
 * question is which path produced it, and a policy hash on the artifact answers it. That is the same
 * reason the product keeps a build pin while dropping the rest of the validation apparatus.
 */
const PlannerPolicyBodyShape = z
  .object({
    schemaVersion: z.literal(1),
    policyId: BoundedIdSchema,
    policyVersion: VersionSchema,
    provider: StableCodeSchema,
    /**
     * Holds the MEASURED identity from the provider's own `listModels()` catalogue rather than the
     * requested one, because — measured 2026-08-08 — this provider accepts and echoes back a model
     * name its catalogue does not publish, so a requested identity is not evidence of what answered.
     *
     * **This schema cannot check that.** A hash over a string cannot tell a measured name from an
     * invented one; all that is enforced here is a bounded non-empty id, and the `as ModelId` below is
     * a typing bridge across `ModelId`'s required brand, not a verification. The obligation lives in
     * the adapter that consumes a policy (Task 4), whose own test compares the value against a
     * `listModels()` response. If that test is ever deleted, nothing here notices.
     */
    measuredModel: BoundedIdSchema.transform((value) => value as ModelId),
    promptVersion: VersionSchema,
    directionCount: z
      .number()
      .int()
      .min(MIN_DIRECTIONS)
      .max(MAX_DIRECTIONS),
    /**
     * Required, positive, and with no default. Zero has total semantics in the pure screen but is not
     * a usable product policy: every overlap reaches zero, so it refuses even pairwise-disjoint
     * directions. A default would likewise let a call site run under a threshold nobody chose.
     */
    refuseAtOverlap: UnitIntervalSchema.positive(),
    maxOutputTokens: z.number().int().positive().safe(),
    deadlineMs: z
      .number()
      .int()
      .positive()
      .max(MAX_PLANNER_DEADLINE_MS),
    /**
     * ABSENT means send none and take the surface's own default — which is a measured requirement, not
     * a preference. The Moonshot coding surface answers any temperature but its own with
     * `400 invalid temperature: only 1 is allowed for this model`, so a pinned value makes the call
     * fail there. Pinning records the chosen sampling parameter on a surface that accepts it;
     * omitting records reliance on the surface default. Neither claims reproducibility: even
     * temperature-zero requests are measured to vary with batch composition.
     */
    temperature: z.number().finite().optional(),
  })
  .strict()

export type PlannerPolicyBodyV1 = z.infer<typeof PlannerPolicyBodyShape>

export function hashPlannerPolicy(body: PlannerPolicyBodyV1): string {
  return hashCanonicalJsonValue(body as unknown as CanonicalJsonValue)
}

export const PlannerPolicySchema = PlannerPolicyBodyShape.extend({
  policyHash: ArtifactDigestSchema,
})
  .strict()
  .superRefine((policy, ctx) => {
    const { policyHash, ...body } = policy
    if (hashPlannerPolicy(body as PlannerPolicyBodyV1) !== policyHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['policyHash'],
        message: 'planner policy hash does not match its canonical body',
      })
    }
  })

export type PlannerPolicyV1 = z.infer<typeof PlannerPolicySchema>

export function parsePlannerPolicy(input: unknown): PlannerPolicyV1 {
  return parseBoundedArtifact(PlannerPolicySchema, input, 'planner policy')
}
```

- [ ] **Step 4: Run, mutate per the table, revert, verify, commit**

```bash
sub_git .private/glaze-server commit -m "feat(frontier): the frozen planner policy"
```

---

### Task 4: The planner port and its bounded LLM adapter

**Files:**
- Modify: `apps/server/src/contracts/frontier-planning/directionSet.ts` (export `DirectionSetMemberSchema` for the provider-response boundary; do not duplicate its shape)
- Modify: `apps/server/src/features/ai/domain/ai.errors.ts` (give the structured-output family one closed semantic discriminant; do not maintain a second class list)
- Create: `apps/server/src/features/frontier-planning/domain/ports/direction-planner.port.ts`
- Create: `apps/server/src/features/frontier-planning/adapters/outbound/llmDirectionPlanner.ts`
- Test: `apps/server/__tests__/features/frontier-planning/adapters/llmDirectionPlanner.test.ts`

**Interfaces:**
- Consumes: `LlmProviderPort` and its `listModels`/`generateObject`; the closed discriminant carried by the `StructuredOutputError` family from `features/ai/domain/ai.errors`; `PlannerPolicyV1` and `MAX_PLANNER_DEADLINE_MS`; `DirectionSetMemberSchema`, `hashDirectionSet`, `parseDirectionSet`; `parseBoundedArtifact`; `screenStructuralDiversity`; `GenerationRequestPolicyV1`, `FrozenInstructionRegistryV1`, `UntrustedEvidenceV1` and `assembleGenerationRequest` from the context feature.
- Produces: `PLANNER_OUTCOME_KINDS`, `PLANNER_FAILURE_REASONS`, `type PlannerUsageV1`, `type DirectionPlannerOutcomeV1`, `type DirectionPlannerRequestV1`, `interface DirectionPlannerPort { plan(request: DirectionPlannerRequestV1): Promise<DirectionPlannerOutcomeV1> }`, `createLlmDirectionPlanner(deps): DirectionPlannerPort`.

`DirectionPlannerRequestV1` carries `taskId`, `setId`, `policy: PlannerPolicyV1`, `generationPolicy: GenerationRequestPolicyV1`, `instructionRegistry: FrozenInstructionRegistryV1`, `instructionIds: readonly string[]`, `evidence: readonly UntrustedEvidenceV1[]`, `remainingMaxOutputTokens`, and `remainingDeadlineMs`. The remaining fields are the run's current share; the two frozen policies carry the original ceilings and identities.

`createLlmDirectionPlanner` receives `llm: LlmProviderPort`, `newRequestId: () => RequestId`, and optional `now: () => number` (epoch milliseconds, used for both elapsed time and `plannedAt`). `PlannerUsageV1` is `{ inputTokens: number | null; outputTokens: number | null; latencyMs: number }`. Every outcome carries it. `direction-set` additionally carries `set: DirectionSetV1` and optional `structuredOutputMode`; `failed` carries the closed `reason`, human `detail`, and optional `structuredOutputMode`; `budget-exhausted` carries usage with null token counts and zero latency.

**Read first:** `features/frontier-source-repair/adapters/outbound/llmSourcePatchModel.ts` for the deadline race, budget pre-check and typed-error mapping; then `features/frontier-authoring/frontier-authoring.module.ts`, specifically `requireRepairPatchModel` / `assertRepairModelServesStructuredOutput`, for the existing fail-closed `listModels()` catalogue check. Diverging from those live patterns would give the product two different answers to the same questions. Do not use the suspended F3 judge-port plan as a dependency: its proposed `llmJudgeComparison.ts` does not exist on this branch.

**Acceptance criteria (falsifiable):**
1. Outcomes: `direction-set`, `budget-exhausted`, and `failed` carrying a reason from a closed list including `output-truncated`, `empty-output`, `invalid-output`, `usage-unavailable`, `deadline-exceeded`, `provider-error`, `policy-mismatch`, `model-not-published`, `model-not-capable`, **and `not-structurally-distinct`**. The last is what makes the screen part of the contract rather than an optional caller courtesy. Every outcome kind and every failure reason has a producing test; the tests compare their produced sets against the exported arrays so a new enum member cannot exist only in type space.
2. `JudgeOutcomeKindV1`-style decoration is not repeated: the kind array and the union are **linked** by a `toEqualTypeOf` assertion, and the link is **probed** — adding a member to the union alone must fail `check-types`, and adding one to the array alone must fail too. Report both probes.
3. A truncated call is `reason: 'output-truncated'`, never `'provider-error'` or `'invalid-output'`, and it carries the provider's `usage`.
4. Zero or negative `remainingDeadlineMs`/`remainingMaxOutputTokens` returns `budget-exhausted` **without calling `listModels` or `generateObject`**, asserted with a double that throws if either is called. The frozen policy's positive maxima are ceilings; the request fields are the budget share that can actually be exhausted.
5. Exactly **one `generateObject` call** per `plan(...)`, asserted with a counter. The catalogue read in criterion 9 is not a generative attempt. A retry would move the call between capability regimes and make two sets incomparable.
6. A set that parses but fails the diversity screen returns `reason: 'not-structurally-distinct'` with the offending pairs in `detail`, **not** `invalid-output`. Those are different facts: the planner obeyed the schema and produced a false choice.
7. The prompt is built from the request's `generationPolicy`, `instructionRegistry`, `instructionIds` and `evidence` through the context feature's `assembleGenerationRequest`. Registry instruction text becomes the system message; `policy` plus evidence records are JSON-serialized into the user message. The user's prompt therefore travels as **untrusted evidence**, never interpolated into an instruction. A test asserts the serialized request body carries the prompt text in the evidence slot and that no instruction text contains it. A registry/hash/id mismatch returns `policy-mismatch` before provider I/O.
8. `temperature` reaches the wire only when the policy pins it; a test asserts the key is absent from `params` by default.
9. The adapter calls `listModels()` exactly once after local policy/request checks and before generation. The policy's `measuredModel` must match an id in that returned catalogue whose `provider` matches both the policy and the injected adapter. If it does not, return `reason: 'model-not-published'` without calling `generateObject`; if the matching descriptor does not declare `structuredOutput`, return `model-not-capable`. If the catalogue cannot be read, return `provider-error`; do not optimistically generate. This is the executable enforcement Task 3 intentionally cannot provide.
10. The one deadline covers both catalogue measurement and generation. A catalogue read that consumes the deadline returns `deadline-exceeded` without calling `generateObject`; the adapter must not create two independent deadline shares.
11. The provider response contains **only `members`**. Because this repo has no Zod-to-JSON-Schema converter, do not hand-copy the nested direction/language contract: the provider JSON Schema constrains only a strict top-level `{ members }` envelope and the Task 1 array cardinality, while a local strict Zod `PlannerResponseSchema` reuses exported `DirectionSetMemberSchema` as the single source of truth for every member. The first local traversal of `response.object` is `parseBoundedArtifact(PlannerResponseSchema, response.object, 'planner response')`; a direct Zod parse before that would defeat the repository-wide byte/array/object caps on untrusted input. The server owns `taskId`, `setId`, `plannerPolicyHash`, `plannedAt` and `setHash`: it constructs the body from the bounded response plus its clock, derives the hash with `hashDirectionSet`, then calls `parseDirectionSet`. A provider-supplied envelope/hash or oversized nested value is refused as `invalid-output`; the model is never trusted to calculate or choose provenance.
12. Before any provider I/O, `generationPolicy.provider/model/maxOutputTokens/deadlineMs` must equal `policy.provider/measuredModel/maxOutputTokens/deadlineMs`, each remaining budget must be no greater than its frozen ceiling, and both the frozen and remaining deadline must be no greater than `MAX_PLANNER_DEADLINE_MS`. A mismatch — including a cast/unparsed policy that bypassed Task 3's schema — returns `policy-mismatch` with zero latency and without constructing a timer or calling either provider method. This prevents both policy drift and Node's over-range timer clamp. The wire uses the remaining output-token share, never the larger frozen maximum.
13. The returned `members.length` equals `policy.directionCount` exactly. A response with any other Task 1-valid count is `invalid-output`, not a smaller or larger choice silently accepted under a policy hash that requested something else.

- [ ] **Step 1: Write the failing tests from these contracts**

| Must assert | Must break it |
|---|---|
| happy path returns `kind: 'direction-set'` with the parsed set and the realized structured-output mode | — |
| provider throws `OutputTruncatedError` → `{ kind: 'failed', reason: 'output-truncated' }` with `usage.outputTokens` preserved | mapping it into the residual |
| `EmptyOutputError`, `InvalidStructuredOutputError`, and `UsageUnavailableError` each produce their matching closed reason; a generic generation or catalogue error produces `provider-error` | folding the typed family or residual into a neighbouring reason |
| provider returns a schema-valid set of two structurally identical directions → `reason: 'not-structurally-distinct'`, `detail` naming both direction ids | folding the screen result into `invalid-output` |
| `remainingMaxOutputTokens: 0` → `budget-exhausted`, and both provider counters are 0 | moving the pre-check after either call |
| one `listModels` and one `generateObject` call per successful `plan`, counted separately | any retry, or skipping measured-model enforcement |
| `measuredModel` absent from the `listModels()` double's response → `model-not-published`, with the generation counter still 0 | trusting an invented branded string |
| the measured model is published but `capabilities.structuredOutput` is false → `model-not-capable`, with the generation counter still 0 | treating catalogue presence as capability |
| `listModels()` does not settle before the shared deadline → `deadline-exceeded`, with the generation counter still 0 | starting the deadline only after catalogue measurement |
| a `generationPolicy` whose model or budget differs from the planner policy → `policy-mismatch`, with both provider counters 0 | letting the two frozen policies disagree |
| an instruction registry hash/id mismatch → `policy-mismatch`, with both provider counters 0 | assembling after provider I/O or flattening the boundary error into `provider-error` |
| the provider returns valid `members` → the result's ids/policy hash/time come from request/server and `setHash === hashDirectionSet(body)`; adding a provider-owned `setHash` makes the result `invalid-output` | trusting the model with the artifact envelope |
| an oversized nested provider member returns `invalid-output` with the bounded-parser refusal before artifact construction | replacing `parseBoundedArtifact(PlannerResponseSchema, ...)` with direct `safeParse`/`parse` |
| a cast/unparsed policy and matching generation policy at `MAX_PLANNER_DEADLINE_MS + 1` return `policy-mismatch`, zero latency and zero provider calls without a timer-overflow warning | relying only on Task 3 parsing or constructing the timer before runtime policy validation |
| a policy requests 3 directions and the provider returns 2 otherwise-valid members → `invalid-output` | accepting any count inside the broad DirectionSet bounds |
| the observed outcome kinds and failure reasons equal `PLANNER_OUTCOME_KINDS` / `PLANNER_FAILURE_REASONS` as sets after each branch above is produced | adding an enum member with no producing behavior test |
| `params.maxTokens` equals `remainingMaxOutputTokens`, not the frozen policy maximum | spending beyond the current budget share |
| by default the serialized `params` object has no `temperature` key | sending a default |
| the user's prompt appears in the request's evidence entries and in no instruction's text | passing the prompt as an instruction |

- [ ] **Step 2: Run them and confirm they fail**

- [ ] **Step 3: Write the implementation, modelled on the live `llmSourcePatchModel.ts` and catalogue-check patterns named above**

The failure mapping is total over a **closed semantic discriminant**, not over a manually curated second list of constructors. Add `STRUCTURED_OUTPUT_FAILURE_KINDS`, its union type, and a required literal discriminant on every `StructuredOutputError` subclass at the AI error root. The planner projects that discriminant directly into its matching failure reasons, so adding a new root kind fails compilation here until the planner's closed vocabulary handles it; a subclass that invents an unlisted discriminant fails at the base boundary. Probe both one-edit extensions independently and report both failures. `llmSourcePatchModel.ts` deliberately retains its own residual constructor table in this plan; do not broaden this fix into that separate behavior.

- [ ] **Step 4: Run, probe both type links and the error-table totality, revert, verify, commit**

```bash
sub_git .private/glaze-server commit -m "feat(frontier): one bounded planning call, refusing a false choice"
```

---

### Task 5: The realizer consumes a direction

**Files:**
- Modify: `apps/server/src/features/frontier-authoring/adapters/outbound/a0-realization-prompt-shared.ts` (the context half is shared by all three representation arms; the direction and language contract belong here, not in one arm)
- Modify: `apps/server/src/features/frontier-authoring/adapters/outbound/a0-realization-prompt.ts`
- Modify: `apps/server/src/features/frontier-authoring/adapters/outbound/a0-html-realization-prompt.ts`
- Modify: `apps/server/src/features/frontier-authoring/adapters/outbound/a0-native-dsl-prompt.ts` (all three derive the required `directionId` literal from the resolved direction; there is no second free id in prompt input)
- Modify: `apps/server/src/features/frontier-authoring/adapters/outbound/a0-attempt-core.ts` (the context selects an id from a `DirectionSetV1`; the arm receives the resolved direction plus paired contract)
- Modify: `apps/server/scripts/run-a0-pilot.ts` (the live harness must ingest serialized direction-set artifacts; it must not manufacture a fixture merely to satisfy the new context type)
- Create: `apps/server/scripts/a0-pilot-direction-sets.ts` (importable, provider-free artifact/preflight boundary for the CLI)
- Test: `apps/server/__tests__/features/frontier-authoring/realization-direction.test.ts`
- Test: `apps/server/__tests__/features/frontier-authoring/a0-pilot-direction-sets.test.ts`
- Modify mechanically affected prompt/context fixtures in the existing `a0-*-prompt`, `a0-*-attempt-adapter`, `a0-arm-parity`, `a0-post-repair-validity`, and `a0-block-composition.conformance` tests; every non-mechanical assertion change must be justified in the report.

**Why this task is in this plan and not the next one.** Without it the planner's output has no consumer — and `DirectionHypothesisV1` having zero consumers is precisely the defect this plan exists to fix. A plan that produced another unconsumed contract would have reproduced it.

**Interfaces:**
- Consumes: `DirectionSetV1`, `directionById`, `contractForDirection` from Task 1.
- Produces: an `A0RealizationContextV1` carrying `directionSet` plus the selected `directionId`; a `RealizationPromptInputV1` carrying the resolved `DirectionHypothesisV1` plus its paired `DesignLanguageContractV1`; and one shared user-context renderer consumed by all three representation prompts.

**Live-architecture correction.** The first draft named only `a0-realization-prompt.ts`, but the current code deliberately moved the context half of every A0 prompt into `a0-realization-prompt-shared.ts`. Putting the direction in only the design-program arm would give the three representation cells different task context and let a representation effect absorb a context difference. Resolve the selection once in `a0-attempt-core.ts`, then render the same direction/language sections through the shared builder. The three arm-specific prompt files change only where their required `directionId` literal comes from.

**Acceptance criteria (falsifiable):**
1. The shared user context contains the direction's `thesis`, and a unique value from each of its four structural field lists (`informationArchitecture`, `interactionModel`, `hierarchyPrinciples`, `compositionPrinciples`) as text. Today it contains only `directionId: "…"` — a test that asserts the id is present would pass against the current code and prove nothing.
2. Two different directions produce **different** prompts while the paired contract is held identical. Holding the contract fixed is load-bearing: if both direction and contract changed, the test could stay green after replacing the entire direction section with a constant because the contract text would still differ.
3. The language section is built from the **paired** contract. Selecting direction A from a set whose A pairs contract A must include A's unique token names and exclude B's; selecting B proves the converse. Do not accept a separately supplied contract or `members[0]` fallback.
4. A `directionId` absent from the set is a **refusal**, not a prompt built with a fallback — `directionById` / `contractForDirection` return `undefined` and the core throws `A0ContractInvalidError` before calling the arm or provider.
5. A direction set for another `taskId` is refused before the arm/provider. A paired contract whose `expectedDisciplinePolicyHash` differs from `authorizedContext.designDisciplinePolicy.policyHash` is refused at the same boundary; otherwise the prompt would contain two contradictory required policies and make the first pass impossible by construction.
6. The direction and language sections come from `buildAuthorizedContextSections` and therefore reach `design-program-v1`, `html-css-v1`, and `native-dsl-v1-control` with the same serialized content. A parity test asserts unique direction and contract sentinels in all three user messages.
7. Direction and contract values are data, not instructions: a hostile thesis/token sentinel appears only in user content and never in any system message.
8. `RealizationPromptInputV1` has no independent `directionId`; each arm derives the required literal from `input.direction.id`. This makes a mismatched id/direction pair unrepresentable after the core lookup.
9. Existing realization tests still pass; fixture-only migrations are enumerated in the report, and every changed behavioral assertion is justified separately.
10. The live A0 pilot replaces its free `--direction-id`-only context with required `--direction-set-files` (a comma-separated list of JSON files, each parsed with `parseDirectionSet`) plus the selected `--direction-id`. Before reading the provider catalogue or making a paid call it refuses malformed artifacts, duplicate set `taskId`s, a requested task with no set, or a selected id absent from any requested task's set. It records `{ taskId, setId, setHash, directionId }` for every resolved selection in the output report. This is artifact ingestion, not a live planner run; no synthetic direction or contract is allowed on the harness path. The preflight lives in an importable provider-free helper with committed regression tests, not only an audit script. Default stderr and shared reports disclose no local `envFile`, `directionSetFiles`, output path, source-tree stack, or other raw artifact/CLI value; stable expected errors are exactly one line and identify inputs only by ordinal. Diagnostic detail and a stack are available only when `--debug` or `--debug=true` is explicit; `--debug=false` does not enable them.

- [ ] **Step 1: Write the failing tests from these contracts**
- [ ] **Step 2: Run them and confirm they fail**
- [ ] **Step 3: Change the shared prompt input/context renderer, resolve the selected pair in the core, and migrate the three arm literals**
- [ ] **Step 4: Run the full `frontier-authoring` suite; every pre-existing test must pass or its change must be justified**
- [ ] **Step 5: Mutate and restore each protection:** make the direction section constant; select `members[0].contract`; fall back to the first member on a missing id; remove the set/task binding; remove the discipline-policy binding; omit the shared direction/language lines from one arm; and bypass the pilot's artifact parser/preflight. Each designated test or offline CLI preflight must fail for the intended reason.
- [ ] **Step 6: Verify and commit**

```bash
pnpm --filter server test
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add apps/server/src/features/frontier-authoring apps/server/__tests__/features/frontier-authoring
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): let a direction actually reach the realizer"
```

---

## What this plan does NOT deliver

- **No diversity claim beyond the lexical.** The screen catches literally-identical structure. A paraphrasing planner defeats it, and the code says so.
- **No measurement of planning's benefit.** The +57% figure is someone else's, on someone else's task. We will not know ours without an experiment this plan does not run.
- **No multi-screen contract enforcement.** `DesignLanguageContractV1` is built to span a direction's screens; one screen ships first, so nothing yet exercises that.
- **No live planner run.** Every test is offline against an injected provider. The first live run belongs to the per-section realization plan, where there is something to compile.

## Self-review

**Spec coverage.** D2 (planner exists; thesis is an affordance) → Tasks 1, 3, 4 and 5. The §10.3 diversity rule and the ≈0.567 threshold finding → Task 2. D13 (registry over prose) → the contract's token closure, enforced by the existing `DesignLanguageContractSchema`. D16 (injection boundary unchanged) → Task 4 criterion 7. D14 (own the transport) → not this plan; the planner speaks through our own `LlmProviderPort`, and no MCP client is on this path. **Gap accepted and named:** D11 (program serialization is high-leverage) is not addressed — it belongs to the realization plan, since it concerns how a `DesignProgramV1` is encoded, not how a direction is.

**Placeholder scan.** No "TBD", no "add error handling", no "similar to Task N". Test *code* is deliberately absent and the reason is argued at the top; every test contract names its inputs, its assertion, and the mutation that must break it.

**Type consistency.** `MIN_DIRECTIONS`/`MAX_DIRECTIONS` are defined in Task 1 and imported in Task 3, never restated. `DirectionSetV1` is the name used in Tasks 1, 2, 4 and 5. `directionById`/`contractForDirection` are defined in Task 1 and used in Task 5. `refuseAtOverlap` is the same field name in Task 2's parameter and Task 3's policy field.
