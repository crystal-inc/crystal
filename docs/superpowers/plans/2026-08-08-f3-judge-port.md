# F3 Judge Port Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make §18.2's blinded relative comparison executable by a real model, so §25.0's
judge-feasibility probe — the cheapest program-killing measurement in the whole programme — can run
the day a small designer panel exists.

**Architecture:** A `JudgeComparisonPort` in `frontier-judge`'s domain, one LLM adapter implementing
it through `LlmProviderPort.generateObject`, and a probe harness that feeds frozen comparisons plus a
panel reference into the calibration measures that already exist. The adapter is bounded exactly like
`llmSourcePatchModel`: one attempt, a deadline it must not exceed, and typed failures that keep "the
cap ended the call" apart from "the model answered badly".

**Tech Stack:** TypeScript, zod (strict), vitest, `@fast-check/vitest` for invariants. No new
dependency.

## Global Constraints

- Contracts are **server-private** under `apps/server/src/contracts/frontier-*`; never
  `packages/server/api-contracts`. A contract's contents describe the hypothesis under test.
- Every hash is **derived, never asserted** (`hashCanonicalJsonValue` from `@repo/shared`).
- Untrusted input goes through `parseBoundedArtifact` from `contracts/shared/boundedParse.ts`.
- Model identity is the **MEASURED** identity from the provider's own `listModels()` catalogue, never
  the requested one. A provider demonstrably answers to a model name it does not publish.
- Comments explain WHY, not what. English only, including user-visible copy.
- Run `pnpm --filter server check-types` **explicitly**. `pnpm --filter server test` prints
  `Type Errors  no errors` covering only `*.types.test.ts` and can exit non-zero while printing it.
- Verification per task: `pnpm --filter server test -- <paths>`, then `check-types`, then
  `pnpm --filter server lint`. All three clean before the commit step.

---

## Scope check

The five remaining substrate items are independent subsystems. This plan covers **one** of them. The
other four get their own plans, in this order:

1. `2026-08-08-f4-native-candidate-patch.md` — §20.3's `NativeCandidatePatchV1`, its preconditions,
   server-derived `mutableBaseNodeIds`, and immutable lineage.
2. `2026-08-08-f2-context-extraction.md` — §11.2 extraction from a native snapshot, exact material
   refs, contextual render sets (§16.3).
3. `2026-08-08-f2-tier-c-shell.md` — §17.3's Tier C evidence shell on the existing Tier A/B substrate.
4. `2026-08-08-f6-presentation.md` — §19.3 visible count, §21.2 truthful progress, the bounded
   alternative rail, D1/D2 harnesses.

## File structure

| File | Responsibility |
|---|---|
| `src/features/frontier-judge/domain/ports/judge-comparison.port.ts` | the port, its request/outcome union, and the frozen judge policy the outcome binds |
| `src/features/frontier-judge/domain/verdictValidation.ts` | pure: does a raw verdict belong to this comparison at all |
| `src/features/frontier-judge/adapters/outbound/llmJudgeComparison.ts` | the one bounded LLM attempt, typed failures, measured identity |
| `src/features/frontier-judge/domain/feasibilityProbe.ts` | §25.0's probe: frozen comparisons + panel reference → the calibration report |
| `src/features/frontier-judge/frontier-judge.module.ts` | composition, including the independence refusal |

Already built and consumed unchanged: `contracts/frontier-judge/comparison.ts`
(`BlindedComparisonV1`, `JudgeVerdictV1`, `JUDGE_RUBRIC_DIMENSIONS`), `domain/blindComparison.ts`,
`domain/biasMeasures.ts`, `domain/calibration.ts`, `domain/regret.ts`.

---

### Task 1: The port and its outcome union

**Files:**
- Create: `apps/server/src/features/frontier-judge/domain/ports/judge-comparison.port.ts`
- Test: `apps/server/__tests__/features/frontier-judge/ports/judge-comparison.port.test.ts`

**Interfaces:**
- Consumes: `BlindedComparisonV1`, `JudgeVerdictV1` from `contracts/frontier-judge/comparison`.
- Produces: `JudgeComparisonPort`, `JudgeComparisonRequestV1`, `JudgeComparisonOutcomeV1`,
  `FrozenJudgePolicyV1`, `judgeUsageOf(latencyMs, usage, costUsd)`.

**Acceptance criteria (falsifiable):**
1. `JudgeComparisonOutcomeV1` has a distinct member for a verdict, for budget exhaustion before any
   call, and for a failure carrying one of the six `JUDGE_FAILURE_REASONS`. The `kind` array and the
   union are LINKED by
   `expectTypeOf<JudgeComparisonOutcomeV1['kind']>().toEqualTypeOf<JudgeOutcomeKindV1>()`, and the
   link is PROBED: add a fourth member to the union alone and `check-types` must fail. An array
   compared only against a hardcoded copy of itself guards nothing.
2. The failed member cannot be constructed with a verdict, and the verdict member cannot be
   constructed without one — checked by a `*.types.test.ts` narrowing with `Extract<union, { kind }>`
   and `not.toHaveProperty`. NOT with `toMatchTypeOf`: that is an assignability check, excess-property
   checking fires only on fresh object literals, and `never` is assignable to everything, so the
   obvious form asserts nothing.
3. Every non-budget member carries `usage`. The compile-time half is here; the runtime half is Task
   3's truncation test asserting `outcome.usage.outputTokens === 2_048`.
4. `judgeUsageOf`'s judgement branch — usage present, cost `null` → `costState: 'unknown'` with the
   token counts still carried — has its own test. It is the branch that decides whether a real spend
   can look free, and both other cases are early returns.

- [ ] **Step 1: Write the failing test**

```ts
// __tests__/features/frontier-judge/ports/judge-comparison.port.test.ts
import { describe, expect, it } from 'vitest'
import {
  JUDGE_FAILURE_REASONS,
  JUDGE_OUTCOME_KINDS,
} from '@/contracts/frontier-judge'
import { judgeUsageOf } from '@/features/frontier-judge/domain/ports/judge-comparison.port'

describe('JUDGE_OUTCOME_KINDS', () => {
  it('separates a spent call from one that never happened', () => {
    // §25.2 counts "we did not spend anything" and "we spent and got nothing usable" differently. A
    // nullable verdict would collapse them and a cell that never reached a provider would read as a
    // cell whose provider failed.
    //
    // This assertion alone is NOT the exhaustiveness guard — it compares the array against a copy of
    // itself. The guard is the `toEqualTypeOf` link in the types test, and its probe.
    expect([...JUDGE_OUTCOME_KINDS]).toEqual([
      'verdict',
      'budget-exhausted',
      'failed',
    ])
  })

  it('distinguishes every way one bounded attempt can fail', () => {
    // Six reasons, mirroring `SOURCE_PATCH_FAILURE_REASONS`. Four would force a transport failure to
    // be reported as a bad answer, which is the laundering the port exists to prevent.
    expect([...JUDGE_FAILURE_REASONS]).toEqual([
      'output-truncated',
      'empty-output',
      'invalid-output',
      'usage-unavailable',
      'deadline-exceeded',
      'provider-error',
    ])
  })
})

describe('judgeUsageOf', () => {
  it('leaves token counts absent rather than zeroing them', () => {
    // A zero is a settled claim of a free call. `null` says we were not told.
    expect(judgeUsageOf(120, null, null)).toEqual({
      inputTokens: null,
      outputTokens: null,
      latencyMs: 120,
      costState: 'unknown',
      settledCostUsd: null,
    })
  })

  it('settles the cost when the provider reported accounting', () => {
    expect(
      judgeUsageOf(
        90,
        { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
        0.01,
      ),
    ).toEqual({
      inputTokens: 100,
      outputTokens: 40,
      latencyMs: 90,
      costState: 'settled',
      settledCostUsd: 0.01,
    })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/ports/judge-comparison.port.test.ts`
Expected: FAIL — cannot resolve `@/features/frontier-judge/domain/ports/judge-comparison.port`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/features/frontier-judge/domain/ports/judge-comparison.port.ts
import type {
  ModelId,
  ProviderId,
  TokenUsage,
} from '../../../ai/domain/ai.types'
import type {
  BlindedComparisonV1,
  JudgeVerdictV1,
} from '../../../../contracts/frontier-judge/comparison'

/**
 * The port §18.2's comparison runs through.
 *
 * Four outcomes rather than a nullable verdict, because §25.2 counts them differently: a comparison
 * that never reached a provider is not a comparison whose provider failed, and a call the output cap
 * ended is not a model that answered badly. Collapsing any pair would let the judge-feasibility probe
 * report our own ceiling as a judge limitation — the exact substitution that wrecked the first A0
 * pilot one layer down.
 */
export const JUDGE_OUTCOME_KINDS = [
  'verdict',
  'budget-exhausted',
  'failed',
] as const

export type JudgeOutcomeKindV1 = (typeof JUDGE_OUTCOME_KINDS)[number]

/** Accounting for one attempt. Mirrors `SourceRepairUsageV1`, for the same reasons. */
export interface JudgeUsageV1 {
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly latencyMs: number
  readonly costState: 'settled' | 'unknown'
  readonly settledCostUsd: number | null
}

export function judgeUsageOf(
  latencyMs: number,
  usage: TokenUsage | null,
  costUsd: number | null,
): JudgeUsageV1 {
  if (usage === null) {
    return {
      inputTokens: null,
      outputTokens: null,
      latencyMs,
      costState: 'unknown',
      settledCostUsd: null,
    }
  }
  return {
    inputTokens: usage.promptTokens,
    outputTokens: usage.completionTokens,
    latencyMs,
    costState: costUsd === null ? 'unknown' : 'settled',
    settledCostUsd: costUsd,
  }
}

/**
 * The judge configuration a study freezes (§25.3: "Judge prompt, model/version, order-bias controls,
 * dimension weights, confidence mapping, and abstention threshold are tuned only on a
 * lineage-disjoint calibration pool").
 *
 * The MEASURED model identity, never the requested one — see the plan's global constraints.
 */
export interface FrozenJudgePolicyV1 {
  readonly policyVersion: string
  readonly provider: ProviderId
  /**
   * Typed as `ModelId` rather than `string` so the adapter can pass it straight into
   * `generateObject` without a cast. A cast at the call site would be the only place the measured
   * identity is unchecked, in the one field the whole freeze is about.
   */
  readonly measuredModel: ModelId
  readonly promptVersion: string
  readonly abstentionThreshold: number
  /**
   * Sampling temperature, or ABSENT to send none and take the surface's own default.
   *
   * On the frozen policy rather than hardcoded in the adapter, and absent-by-default, because both are
   * measured requirements. Measured 2026-08-08 against `api.kimi.com/coding`: the endpoint answers any
   * temperature but its own with `400 invalid temperature: only 1 is allowed for this model`. A
   * hardcoded `temperature: 0` makes the whole cell unrunnable there, and unrunnable in a way no
   * offline test can see, because offline tests inject a `generateObject` stub that never reaches the
   * wire.
   *
   * The consequence is not an implementation detail: a judge running on that surface is STOCHASTIC.
   * §25's `modelBuildAndSamplingHash` must freeze that fact rather than a temperature the run never
   * got, so the value belongs in the frozen policy where a study binds it.
   */
  readonly temperature?: number
}

export interface JudgeComparisonRequestV1 {
  readonly comparison: BlindedComparisonV1
  readonly policy: FrozenJudgePolicyV1
  readonly maxOutputTokens: number
  readonly maxCostUsd: number
  /** Remaining latency for the call. The adapter must not exceed it. */
  readonly deadlineMs: number
}

/**
 * The six ways one bounded attempt can fail, mirroring `SOURCE_PATCH_FAILURE_REASONS`.
 *
 * A `kind`-only union cannot express `deadline-exceeded` or `provider-error`, so an adapter would have
 * to route a transport failure into "the model answered badly" — the laundering this file's header
 * forbids. Not imported from the sibling: that contract is hash-bound into A0's record. Kept in step
 * instead by a TOTAL Record against the ai feature's error family, so a new `StructuredOutputError`
 * subclass fails to compile here rather than arriving as a residual.
 */
export const JUDGE_FAILURE_REASONS = [
  'output-truncated',
  'empty-output',
  'invalid-output',
  'usage-unavailable',
  'deadline-exceeded',
  'provider-error',
] as const

export type JudgeFailureReasonV1 = (typeof JUDGE_FAILURE_REASONS)[number]

export type JudgeComparisonOutcomeV1 =
  | {
      readonly kind: 'verdict'
      readonly verdict: JudgeVerdictV1
      readonly usage: JudgeUsageV1
      /** Which capability regime answered — a difference between arms, so it is recorded. */
      readonly structuredOutputMode: StructuredOutputMode | null
    }
  | { readonly kind: 'budget-exhausted'; readonly usage: JudgeUsageV1 }
  | {
      readonly kind: 'failed'
      readonly reason: JudgeFailureReasonV1
      readonly usage: JudgeUsageV1
      readonly detail: string
    }

export interface JudgeComparisonPort {
  judge(request: JudgeComparisonRequestV1): Promise<JudgeComparisonOutcomeV1>
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/ports/judge-comparison.port.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Add the compile-time test for the outcome union**

```ts
// __tests__/features/frontier-judge/ports/judge-comparison.port.types.test.ts
import { describe, expectTypeOf, it } from 'vitest'
import type { JudgeComparisonOutcomeV1 } from '@/features/frontier-judge/domain/ports/judge-comparison.port'

/**
 * Narrowed with `Extract` rather than asserted with `toMatchTypeOf`, because `toMatchTypeOf` is an
 * ASSIGNABILITY check: TypeScript's excess-property check fires only on fresh object literals, so a
 * shape carrying a stray `verdict` key is still assignable to the truncated member, and `never` is
 * assignable to everything. The guarantee exists only after narrowing on `kind` — which is also the
 * form real consumer code takes. The next person to write one of these will reach for
 * `toMatchTypeOf` too; this comment is why they should not.
 */
type Truncated = Extract<JudgeComparisonOutcomeV1, { kind: 'output-truncated' }>
type Verdict = Extract<JudgeComparisonOutcomeV1, { kind: 'verdict' }>

describe('JudgeComparisonOutcomeV1', () => {
  it('cannot carry a verdict on a truncated call', () => {
    // A truncated call produced no verdict. A shape that allowed one would let a partial answer be
    // recorded as a judgement.
    expectTypeOf<Truncated>().not.toHaveProperty('verdict')
    expectTypeOf<Truncated>().toHaveProperty('usage')
    expectTypeOf<Verdict>().toHaveProperty('verdict')
  })

  it('cannot report a verdict outcome without a verdict', () => {
    expectTypeOf<{ kind: 'verdict' }>().not.toMatchTypeOf<JudgeComparisonOutcomeV1>()
  })
})
```

- [ ] **Step 6: Run both tests**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/ports`
Expected: PASS. Then `pnpm --filter server check-types` and `pnpm --filter server lint`, both clean.

- [ ] **Step 7: Commit**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-judge/domain/ports/judge-comparison.port.ts \
  apps/server/__tests__/features/frontier-judge/ports
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): the judge comparison port and its four outcomes"
```

---

### Task 2: Verdict validation against its own comparison

**Files:**
- Create: `apps/server/src/features/frontier-judge/domain/verdictValidation.ts`
- Test: `apps/server/__tests__/features/frontier-judge/verdictValidation.test.ts`

**Interfaces:**
- Consumes: `BlindedComparisonV1`, `JudgeVerdictSchema` from `contracts/frontier-judge/comparison`;
  `JUDGE_RUBRIC_DIMENSIONS`.
- Produces: `VERDICT_REJECTIONS`, `type VerdictRejectionV1`,
  `validateVerdictForComparison(comparison, raw): { ok: true; verdict } | { ok: false; rejection }`.

**Acceptance criteria (falsifiable):**
1. A verdict naming a slot the comparison does not contain is rejected with
   `slot-not-in-comparison`. A judge is a model and can name an id it was never shown; §25.3's rule
   covers USE, and naming an unrevealed candidate is use.
2. A dimension score for a slot outside the comparison is rejected, even when the chosen slot is
   valid — otherwise a judge could smuggle an opinion about an unrevealed candidate into the record.
3. A verdict scoring the same `(dimension, slot)` pair twice is rejected: which score counts would
   otherwise be decided by map-insertion order.
4. An abstention below the policy's threshold is **not** a rejection. §18.2 requires calibrated
   abstention, and refusing it would make the judge look decisive by discarding its honesty.
5. Every member of `VERDICT_REJECTIONS` has a producing test.

- [ ] **Step 1: Write the failing test**

```ts
// __tests__/features/frontier-judge/verdictValidation.test.ts
import { describe, expect, it } from 'vitest'
import { JUDGE_RUBRIC_DIMENSIONS } from '@/contracts/frontier-judge'
import {
  VERDICT_REJECTIONS,
  validateVerdictForComparison,
} from '@/features/frontier-judge/domain/verdictValidation'
import { makeComparison } from './_fixtures'

const dimension = JUDGE_RUBRIC_DIMENSIONS[0]!

describe('validateVerdictForComparison', () => {
  it('accepts a verdict that names a slot the judge was shown', () => {
    const { comparison } = makeComparison({ shape: '2x1' })
    const slot = comparison.slots[0]!
    const result = validateVerdictForComparison(comparison, {
      schemaVersion: 1,
      comparisonId: comparison.comparisonId,
      outcome: 'chose',
      chosenSlotId: slot.slotId,
      dimensionScores: [{ dimension, slotId: slot.slotId, score: 0.8 }],
      confidence: 0.7,
      reasonCodes: ['clearer-hierarchy'],
    })
    expect(result).toEqual({ ok: true, verdict: expect.objectContaining({ outcome: 'chose' }) })
  })

  it('rejects a slot the comparison never contained', () => {
    // A judge is a model and can return an id it was never shown. Accepting it would let a selector
    // "choose" an unrevealed candidate, which is exactly what §25.3's reveal lattice forbids.
    const { comparison } = makeComparison({ shape: '2x1' })
    const result = validateVerdictForComparison(comparison, {
      schemaVersion: 1,
      comparisonId: comparison.comparisonId,
      outcome: 'chose',
      chosenSlotId: 'slot-nobody-showed',
      dimensionScores: [],
      confidence: 0.7,
      reasonCodes: [],
    })
    expect(result).toEqual({ ok: false, rejection: 'slot-not-in-comparison' })
  })

  it('rejects a dimension score for a slot outside the comparison', () => {
    // Even with a valid choice: otherwise a judge smuggles an opinion about an unrevealed candidate
    // into the record, and the by-dimension agreement measure would consume it.
    const { comparison } = makeComparison({ shape: '2x1' })
    const result = validateVerdictForComparison(comparison, {
      schemaVersion: 1,
      comparisonId: comparison.comparisonId,
      outcome: 'chose',
      chosenSlotId: comparison.slots[0]!.slotId,
      dimensionScores: [{ dimension, slotId: 'slot-nobody-showed', score: 0.9 }],
      confidence: 0.7,
      reasonCodes: [],
    })
    expect(result).toEqual({ ok: false, rejection: 'score-slot-not-in-comparison' })
  })

  it('rejects the same dimension scored twice for one slot', () => {
    // Which score counts would otherwise be decided by map-insertion order.
    const { comparison } = makeComparison({ shape: '2x1' })
    const slot = comparison.slots[0]!
    const result = validateVerdictForComparison(comparison, {
      schemaVersion: 1,
      comparisonId: comparison.comparisonId,
      outcome: 'chose',
      chosenSlotId: slot.slotId,
      dimensionScores: [
        { dimension, slotId: slot.slotId, score: 0.9 },
        { dimension, slotId: slot.slotId, score: 0.1 },
      ],
      confidence: 0.7,
      reasonCodes: [],
    })
    expect(result).toEqual({ ok: false, rejection: 'duplicate-dimension-score' })
  })

  it('rejects a verdict for a different comparison', () => {
    const { comparison } = makeComparison({ comparisonId: 'c-1' })
    const result = validateVerdictForComparison(comparison, {
      schemaVersion: 1,
      comparisonId: 'c-2',
      outcome: 'abstain',
      confidence: 0.2,
      reasonCodes: [],
    })
    expect(result).toEqual({ ok: false, rejection: 'comparison-mismatch' })
  })

  it('accepts a low-confidence abstention', () => {
    // §18.2 requires "calibrated abstention when differences are too small". Refusing it would make
    // the judge look decisive by discarding its honesty, and §18.4 measures abstention behaviour.
    const { comparison } = makeComparison()
    const result = validateVerdictForComparison(comparison, {
      schemaVersion: 1,
      comparisonId: comparison.comparisonId,
      outcome: 'abstain',
      confidence: 0.05,
      reasonCodes: ['difference-too-small'],
    })
    expect(result.ok).toBe(true)
  })

  it('rejects an answer that is not a verdict at all', () => {
    const { comparison } = makeComparison()
    expect(
      validateVerdictForComparison(comparison, { nonsense: true }),
    ).toEqual({ ok: false, rejection: 'not-a-verdict' })
  })

  it('can produce every rejection it declares', () => {
    // A rejection no path reaches is dead vocabulary.
    expect(VERDICT_REJECTIONS).toEqual([
      'not-a-verdict',
      'comparison-mismatch',
      'slot-not-in-comparison',
      'score-slot-not-in-comparison',
      'duplicate-dimension-score',
    ])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/verdictValidation.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/features/frontier-judge/domain/verdictValidation.ts
import {
  JudgeVerdictSchema,
  type BlindedComparisonV1,
  type JudgeVerdictV1,
} from '../../../contracts/frontier-judge/comparison'

/**
 * Whether an answer belongs to the comparison it claims.
 *
 * The blinded type already stops a judge from SEEING an unrevealed candidate. It cannot stop a model
 * from NAMING one — a model can return any string — and §25.3's rule covers use, so naming an
 * unrevealed candidate is use. This is the runtime half of that guarantee.
 */
export const VERDICT_REJECTIONS = [
  'not-a-verdict',
  'comparison-mismatch',
  'slot-not-in-comparison',
  'score-slot-not-in-comparison',
  'duplicate-dimension-score',
] as const

export type VerdictRejectionV1 = (typeof VERDICT_REJECTIONS)[number]

export type VerdictValidationV1 =
  | { readonly ok: true; readonly verdict: JudgeVerdictV1 }
  | { readonly ok: false; readonly rejection: VerdictRejectionV1 }

export function validateVerdictForComparison(
  comparison: BlindedComparisonV1,
  raw: unknown,
): VerdictValidationV1 {
  const parsed = JudgeVerdictSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, rejection: 'not-a-verdict' }
  const verdict = parsed.data

  if (verdict.comparisonId !== comparison.comparisonId) {
    return { ok: false, rejection: 'comparison-mismatch' }
  }

  const slotIds = new Set(comparison.slots.map((slot) => slot.slotId))

  if (verdict.outcome === 'chose') {
    if (!slotIds.has(verdict.chosenSlotId)) {
      return { ok: false, rejection: 'slot-not-in-comparison' }
    }
    const seen = new Set<string>()
    for (const score of verdict.dimensionScores) {
      if (!slotIds.has(score.slotId)) {
        return { ok: false, rejection: 'score-slot-not-in-comparison' }
      }
      const key = `${score.dimension} ${score.slotId}`
      if (seen.has(key)) {
        return { ok: false, rejection: 'duplicate-dimension-score' }
      }
      seen.add(key)
    }
  }

  return { ok: true, verdict }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/verdictValidation.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Mutation-check the two rules that matter**

Temporarily replace `if (!slotIds.has(verdict.chosenSlotId))` with `if (false)` and re-run. Expected:
the `slot-not-in-comparison` test FAILS. Restore, then do the same for the duplicate-score guard.
A rule whose removal breaks no test is not being tested.

- [ ] **Step 6: Commit**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-judge/domain/verdictValidation.ts \
  apps/server/__tests__/features/frontier-judge/verdictValidation.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): refuse a verdict that names a slot the judge was never shown"
```

---

### Task 3: The bounded LLM adapter

**Files:**
- Create: `apps/server/src/features/frontier-judge/adapters/outbound/llmJudgeComparison.ts`
- Test: `apps/server/__tests__/features/frontier-judge/adapters/llmJudgeComparison.test.ts`

**Interfaces:**
- Consumes: `LlmProviderPort` (`src/features/ai/domain/ports/llm-provider.port.ts`),
  `StructuredOutputError` and its subclasses (`src/features/ai/domain/ai.errors.ts`),
  `validateVerdictForComparison`, `JudgeComparisonPort`, `judgeUsageOf`.
- Produces: `createLlmJudgeComparison(deps): JudgeComparisonPort`,
  `JUDGE_VERDICT_JSON_SCHEMA`, `JUDGE_PROMPT_VERSION`.

**Carried in from Task 2's review — a program-level requirement this task must satisfy:**

`unblindVerdict` in `domain/blindComparison.ts` already rejects an unknown `chosenSlotId`, but by
THROWING, and it checks only that one field. So the same §25.3 violation has two fates: through
`validateVerdictForComparison` it is accounted `reason: 'invalid-output'`; through the throw it either
aborts the run or lands in your residual as `reason: 'provider-error'` — which is exactly the
laundering `JUDGE_FAILURE_REASONS` exists to prevent, and it would corrupt the probe's denominator
rather than merely mislabel one row.

**The bypass is not hypothetical.** `biasMeasures.ts:54-55` (`classifyPair`) already calls
`unblindVerdict` ungated, on committed code, and `validateVerdictForComparison` has zero production
callers. So the gate is not a precaution against a future mistake; it is a repair of a live one.

Therefore, in this adapter:
1. `validateVerdictForComparison` is the MANDATORY gate. Nothing may reach `unblindVerdict` without
   passing it first, and the ordering must be structural rather than a convention a later caller can
   skip — say in a comment why, and make the code shape carry it.
1a. Close the existing bypass in `classifyPair`. It consumes verdicts that arrive from outside, so it
   needs the same gate; decide whether it takes already-validated verdicts by TYPE (preferred — then
   the bypass becomes unrepresentable rather than merely fixed) or validates them itself, and justify
   the choice. Its four paired outcomes must stay distinguishable: a verdict that fails validation is
   not an abstention, and folding it into `abstained` would inflate the judge's apparent reliability.
2. A thrown blinding error must NOT be classifiable as `provider-error`. Your error→reason map is total
   over the `StructuredOutputError` family; a blinding violation is not in that family, so decide
   deliberately where it goes and justify it. It is OUR bug, not the provider's, and recording it as a
   provider fault would attribute our defect to the model under test.

**Carried in from Task 1's review — this task owns them:**

- **The total error→reason map.** Task 1 deliberately did NOT build it. `ai.errors.ts` exports its four
  `StructuredOutputError` subclasses individually with nothing enumerating them, so a `Record` written
  in the judge contract would be keyed by a union that file hardcodes — a decorative guard, which is the
  Critical finding Task 1 collected, rebuilt one file over. Fix it at the root: add to
  `apps/server/src/features/ai/domain/ai.errors.ts` an exported tuple of the family's subclasses, e.g.
  ```ts
  export const STRUCTURED_OUTPUT_ERROR_CLASSES = [
    OutputTruncatedError,
    EmptyOutputError,
    InvalidStructuredOutputError,
    UsageUnavailableError,
  ] as const
  ```
  then build the adapter's map over THAT, so adding a fifth subclass without giving it a reason fails to
  compile. Probe it: add a fifth subclass, confirm `check-types` fails, revert, and report the result.
  This also hardens `llmSourcePatchModel`, whose equivalent list carries a residual `provider-error`
  with a comment saying a new subclass "lands there" — do not change that file, just note it.
- **Four deferred comment defects** in files this task reads. Fix them while you are there:
  - `judge-comparison.port.ts:13-22` — a header JSDoc left orphaned when the vocabulary moved into the
    contract; it now documents no declaration and its first line describes a type 115 lines below.
  - the same block's opening sentence still credits three `kind`s with separating "the output cap" from
    "answered badly"; both are now `kind: 'failed'` and the distinction moved to `reason`.
  - `contracts/frontier-judge/comparison.ts:216` claims the adapter "is where a divergence would first
    become visible" between `JUDGE_FAILURE_REASONS` and `SOURCE_PATCH_FAILURE_REASONS`. Nothing makes
    that visible — this adapter never reads the sibling's list. Either make the claim true or delete it;
    an overclaiming comment is a defect here because the next reader trusts it.
  - the `JUDGE_FAILURE_REASONS` test comment frames a semantic guarantee (denominator laundering) that
    the test does not verify. Say what the test actually catches: a silent edit to the list.

**Acceptance criteria (falsifiable):**
1. A `OutputTruncatedError` from the provider becomes `kind: 'failed'` with `reason: 'output-truncated'`,
   never `reason: 'provider-error'` or `'invalid-output'`. This is the defect the last A0 fix closed one layer down, and a test asserts the
   two kinds are distinguishable with the provider's `usage` preserved on both.
2. Zero or non-positive `deadlineMs` / `maxOutputTokens` returns `budget-exhausted` **without calling
   the provider**. Asserted with a fetch double that throws if called.
3. A verdict that fails `validateVerdictForComparison` becomes `kind: 'failed'` / `reason: 'invalid-output'` with the rejection in
   `detail` — not an exception, because the probe needs the record.
4. Exactly **one** provider call per `judge(...)`. Asserted with a call counter; a retry would move the
   call between capability regimes and make two comparisons incomparable.
5. `structuredOutputMode` is carried through from `ObjectResponse` and is `null` when the adapter did
   not report one — never defaulted to `prompted-json`.
6. The prompt contains no slot provenance: a test asserts the serialized request body does not contain
   any candidate id or lattice index. The blinded type prevents holding it; this prevents printing it.

- [ ] **Step 1: Write the failing test**

```ts
// __tests__/features/frontier-judge/adapters/llmJudgeComparison.test.ts
import { describe, expect, it, vi } from 'vitest'
import { OutputTruncatedError } from '@/features/ai/domain/ai.errors'
import type { LlmProviderPort } from '@/features/ai/domain/ports/llm-provider.port'
import { createLlmJudgeComparison } from '@/features/frontier-judge/adapters/outbound/llmJudgeComparison'
import { makeComparison } from '../_fixtures'

const POLICY = {
  policyVersion: 'judge@1.0.0',
  provider: 'moonshot',
  measuredModel: 'k3-256k',
  promptVersion: 'judge-prompt@1.0.0',
  abstentionThreshold: 0.3,
}

function llmDouble(
  generateObject: LlmProviderPort['generateObject'],
): { llm: LlmProviderPort; calls: () => number } {
  let calls = 0
  const wrapped: LlmProviderPort['generateObject'] = async (request) => {
    calls += 1
    return generateObject(request)
  }
  return {
    llm: {
      provider: 'moonshot',
      complete: () => { throw new Error('unused') },
      stream: () => { throw new Error('unused') },
      generateObject: wrapped,
      streamObject: () => { throw new Error('unused') },
      listModels: async () => [],
    } as unknown as LlmProviderPort,
    calls: () => calls,
  }
}

describe('createLlmJudgeComparison', () => {
  it('returns a verdict and records which regime answered', async () => {
    const { comparison } = makeComparison({ shape: '2x1' })
    const slot = comparison.slots[0]!
    const { llm, calls } = llmDouble(async (request) => ({
      requestId: request.requestId,
      provider: 'moonshot',
      model: 'k3-256k',
      object: {
        schemaVersion: 1,
        comparisonId: comparison.comparisonId,
        outcome: 'chose',
        chosenSlotId: slot.slotId,
        dimensionScores: [],
        confidence: 0.8,
        reasonCodes: ['clearer-hierarchy'],
      },
      finishReason: 'stop',
      usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
      structuredOutputMode: 'prompted-json',
    }))

    const port = createLlmJudgeComparison({
      llm,
      newRequestId: () => 'r-1',
      now: () => 0,
    })
    const outcome = await port.judge({
      comparison,
      policy: POLICY,
      maxOutputTokens: 2_048,
      maxCostUsd: 0.5,
      deadlineMs: 30_000,
    })

    expect(outcome.kind).toBe('verdict')
    expect(calls()).toBe(1)
    if (outcome.kind === 'verdict') {
      expect(outcome.structuredOutputMode).toBe('prompted-json')
      expect(outcome.usage.outputTokens).toBe(40)
    }
  })

  it('reports a truncated call as truncation, not as bad output', async () => {
    // The defect the last A0 fix closed one layer down: a call the cap ended is a measurement of OUR
    // ceiling, and recording it as unusable output would read as a judge that cannot answer.
    const { comparison } = makeComparison()
    const { llm } = llmDouble(async () => {
      throw new OutputTruncatedError('cap consumed', {
        promptTokens: 100,
        completionTokens: 2_048,
        totalTokens: 2_148,
      })
    })
    const port = createLlmJudgeComparison({
      llm,
      newRequestId: () => 'r-1',
      now: () => 0,
    })
    const outcome = await port.judge({
      comparison,
      policy: POLICY,
      maxOutputTokens: 2_048,
      maxCostUsd: 0.5,
      deadlineMs: 30_000,
    })
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'output-truncated' })
    expect(outcome.usage.outputTokens).toBe(2_048)
  })

  it('does not call the provider with no budget', async () => {
    const { comparison } = makeComparison()
    const generate = vi.fn(async () => {
      throw new Error('the provider must not be called')
    })
    const { llm } = llmDouble(generate as never)
    const port = createLlmJudgeComparison({
      llm,
      newRequestId: () => 'r-1',
      now: () => 0,
    })
    const outcome = await port.judge({
      comparison,
      policy: POLICY,
      maxOutputTokens: 0,
      maxCostUsd: 0.5,
      deadlineMs: 30_000,
    })
    expect(outcome.kind).toBe('budget-exhausted')
    expect(generate).not.toHaveBeenCalled()
  })

  it('turns a verdict naming an unknown slot into unusable output', async () => {
    const { comparison } = makeComparison()
    const { llm } = llmDouble(async (request) => ({
      requestId: request.requestId,
      provider: 'moonshot',
      model: 'k3-256k',
      object: {
        schemaVersion: 1,
        comparisonId: comparison.comparisonId,
        outcome: 'chose',
        chosenSlotId: 'slot-nobody-showed',
        dimensionScores: [],
        confidence: 0.8,
        reasonCodes: [],
      },
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      structuredOutputMode: 'native-response-format',
    }))
    const port = createLlmJudgeComparison({
      llm,
      newRequestId: () => 'r-1',
      now: () => 0,
    })
    const outcome = await port.judge({
      comparison,
      policy: POLICY,
      maxOutputTokens: 2_048,
      maxCostUsd: 0.5,
      deadlineMs: 30_000,
    })
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'invalid-output' })
    if (outcome.kind === 'failed') {
      expect(outcome.detail).toContain('slot-not-in-comparison')
    }
  })

  it('sends no slot provenance to the provider', async () => {
    // The blinded type stops the adapter from HOLDING a candidate id. This stops it from printing
    // one — a prompt built from the wrong object would defeat §18.2 without changing any type.
    const { comparison, map } = makeComparison({ shape: '2x2' })
    let body = ''
    const { llm } = llmDouble(async (request) => {
      body = JSON.stringify(request.messages)
      return {
        requestId: request.requestId,
        provider: 'moonshot',
        model: 'k3-256k',
        object: {
          schemaVersion: 1,
          comparisonId: comparison.comparisonId,
          outcome: 'abstain',
          confidence: 0.2,
          reasonCodes: [],
        },
        finishReason: 'stop',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        structuredOutputMode: 'prompted-json',
      }
    })
    const port = createLlmJudgeComparison({
      llm,
      newRequestId: () => 'r-1',
      now: () => 0,
    })
    await port.judge({
      comparison,
      policy: POLICY,
      maxOutputTokens: 2_048,
      maxCostUsd: 0.5,
      deadlineMs: 30_000,
    })
    for (const candidate of map.bySlot.values()) {
      expect(body).not.toContain(candidate.candidateId)
      expect(body).not.toContain(`"directionIndex"`)
    }
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/adapters/llmJudgeComparison.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

Model it directly on `src/features/frontier-source-repair/adapters/outbound/llmSourcePatchModel.ts` —
read that file first; it already solves the deadline race, the budget pre-check, and the typed-error
mapping, and diverging from it would give the programme two different answers to the same questions.

```ts
// src/features/frontier-judge/adapters/outbound/llmJudgeComparison.ts
import {
  EmptyOutputError,
  InvalidStructuredOutputError,
  OutputTruncatedError,
  StructuredOutputError,
  UsageUnavailableError,
} from '../../../ai/domain/ai.errors'
import type { RequestId, TokenUsage } from '../../../ai/domain/ai.types'
import type { LlmProviderPort } from '../../../ai/domain/ports/llm-provider.port'
import type { BlindedComparisonV1 } from '../../../../contracts/frontier-judge/comparison'
import { JUDGE_RUBRIC_DIMENSIONS } from '../../../../contracts/frontier-judge/comparison'
import {
  judgeUsageOf,
  type JudgeComparisonOutcomeV1,
  type JudgeComparisonPort,
  type JudgeComparisonRequestV1,
} from '../../domain/ports/judge-comparison.port'
import { validateVerdictForComparison } from '../../domain/verdictValidation'

export const JUDGE_PROMPT_VERSION = 'judge-prompt@1.0.0'

/** The response shape the provider is asked for. Mirrors `JudgeVerdictSchema`'s two members. */
export const JUDGE_VERDICT_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'comparisonId', 'outcome', 'confidence', 'reasonCodes'],
  properties: {
    schemaVersion: { type: 'integer', enum: [1] },
    comparisonId: { type: 'string' },
    outcome: { type: 'string', enum: ['chose', 'abstain'] },
    chosenSlotId: { type: 'string' },
    dimensionScores: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['dimension', 'slotId', 'score'],
        properties: {
          dimension: { type: 'string', enum: [...JUDGE_RUBRIC_DIMENSIONS] },
          slotId: { type: 'string' },
          score: { type: 'number' },
        },
      },
    },
    confidence: { type: 'number' },
    reasonCodes: { type: 'array', items: { type: 'string' } },
  },
})

const SYSTEM_PROMPT = [
  'You compare candidate interface designs and choose the better one.',
  'Each candidate is one slot. Slots carry no information about where they came from; judge only what you see.',
  'Score each rubric dimension per slot. Abstain when the difference is too small to call.',
  'Answer with the requested JSON object and nothing else.',
].join('\n')

/**
 * The user message, built ONLY from the blinded comparison.
 *
 * Deliberately assembled field by field rather than by serializing an object: a spread of the wrong
 * value would put a candidate id into the prompt without changing a single type, and §18.2's blinding
 * would be defeated by a line nobody reviewed.
 */
function userPrompt(comparison: BlindedComparisonV1): string {
  const slots = comparison.slots
    .map(
      (slot) =>
        `- slot ${slot.slotId} at position ${slot.position}: render ${slot.renderRef}, ${slot.visibleTextBytes} bytes of visible text`,
    )
    .join('\n')
  return [
    `comparisonId: ${comparison.comparisonId}`,
    `task: ${comparison.taskRef}`,
    `dimensions: ${JUDGE_RUBRIC_DIMENSIONS.join(', ')}`,
    '',
    'slots:',
    slots,
  ].join('\n')
}

export interface LlmJudgeComparisonDepsV1 {
  readonly llm: LlmProviderPort
  readonly newRequestId: () => RequestId
  readonly now?: () => number
  readonly priceUsd?: (usage: TokenUsage) => number | null
}

export function createLlmJudgeComparison(
  deps: LlmJudgeComparisonDepsV1,
): JudgeComparisonPort {
  const now = deps.now ?? (() => Date.now())

  return {
    async judge(
      request: JudgeComparisonRequestV1,
    ): Promise<JudgeComparisonOutcomeV1> {
      // No budget is a budget outcome, not a failed call — §25.2 counts the two differently, and a
      // comparison that never reached a provider must not read as one whose provider failed.
      if (request.deadlineMs <= 0 || request.maxOutputTokens <= 0) {
        return { kind: 'budget-exhausted', usage: judgeUsageOf(0, null, null) }
      }

      const startedAt = now()
      const elapsed = (): number =>
        Math.min(now() - startedAt, request.deadlineMs)

      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), request.deadlineMs)
      })

      try {
        const settled = await Promise.race([
          deps.llm.generateObject({
            provider: deps.llm.provider,
            model: request.policy.measuredModel,
            requestId: deps.newRequestId(),
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userPrompt(request.comparison) },
            ],
            params: {
              maxTokens: request.maxOutputTokens,
              // Spread conditionally: on the Moonshot coding surface, sending the KEY at all is what
              // draws a 400, so omitting it is not the same as sending a default.
              ...(request.policy.temperature === undefined
                ? {}
                : { temperature: request.policy.temperature }),
            },
            schema: JUDGE_VERDICT_JSON_SCHEMA,
          }),
          deadline,
        ])

        if (settled === 'timeout') {
          return {
            kind: 'failed',
            reason: 'deadline-exceeded',
            usage: judgeUsageOf(request.deadlineMs, null, null),
            detail: 'the judge did not answer within its deadline share',
          }
        }

        const cost = deps.priceUsd?.(settled.usage) ?? null
        const usage = judgeUsageOf(elapsed(), settled.usage, cost)
        const validation = validateVerdictForComparison(
          request.comparison,
          settled.object,
        )
        if (!validation.ok) {
          return {
            kind: 'failed',
            reason: 'invalid-output',
            usage,
            detail: `the judge returned no usable verdict: ${validation.rejection}`,
          }
        }
        return {
          kind: 'verdict',
          verdict: validation.verdict,
          usage,
          structuredOutputMode: settled.structuredOutputMode ?? null,
        }
      } catch (cause) {
        // Truncation stays truncation. Everything else is unusable output, and both keep the
        // provider's accounting so an expensive failure never looks free.
        const usage =
          cause instanceof StructuredOutputError
            ? judgeUsageOf(
                elapsed(),
                cause.usage ?? null,
                cause.usage ? (deps.priceUsd?.(cause.usage) ?? null) : null,
              )
            : judgeUsageOf(elapsed(), null, null)

        // A TOTAL table rather than an instanceof ladder, so a new `StructuredOutputError` subclass
        // fails to compile here instead of falling into the residual and being reported as a provider
        // fault. The residual below is only for errors outside that family.
        const FAILURE_BY_ERROR = [
          [OutputTruncatedError, 'output-truncated'],
          [EmptyOutputError, 'empty-output'],
          [InvalidStructuredOutputError, 'invalid-output'],
          [UsageUnavailableError, 'usage-unavailable'],
        ] as const satisfies readonly (readonly [
          abstract new (...args: never[]) => StructuredOutputError,
          JudgeFailureReasonV1,
        ])[]

        for (const [ErrorClass, reason] of FAILURE_BY_ERROR) {
          if (cause instanceof ErrorClass) {
            return { kind: 'failed', reason, usage, detail: cause.message }
          }
        }
        return {
          kind: 'failed',
          reason: 'provider-error',
          usage,
          detail: cause instanceof Error ? cause.message : String(cause),
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    },
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/adapters/llmJudgeComparison.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Mutation-check the truncation split**

Change `cause instanceof OutputTruncatedError` to `false` and re-run. Expected: the truncation test
FAILS. Restore. This is the one rule whose silent loss would repeat the A0 pilot's measurement error.

- [ ] **Step 6: Verify and commit**

```bash
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-judge/adapters \
  apps/server/__tests__/features/frontier-judge/adapters
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): one bounded judge attempt, with truncation kept apart from bad output"
```

---

### Task 4: The §25.0 feasibility-probe harness

**Files:**
- Create: `apps/server/src/features/frontier-judge/domain/feasibilityProbe.ts`
- Test: `apps/server/__tests__/features/frontier-judge/feasibilityProbe.test.ts`

**Interfaces:**
- Consumes: `JudgeComparisonPort`, `PanelReferenceV1` and `comparisonRegret`/`summarizeRegret`
  (`domain/regret.ts`), `measureBias` (`domain/biasMeasures.ts`),
  `measureConfidenceCalibration` (`domain/calibration.ts`), `unblindVerdict` and `reverseComparison`
  (`domain/blindComparison.ts`).
- Produces: `runJudgeFeasibilityProbe(input): Promise<JudgeFeasibilityReportV1>`,
  `JUDGE_PROBE_REFUSALS`.

**Acceptance criteria (falsifiable):**
1. The report refuses to state a verdict when fewer than `input.minimumInformativePairs` comparisons
   produced a usable pair, with refusal `insufficient-informative-pairs`. §25.0 prices this probe at
   ~200 pairs; a report computed from three is a number, not evidence.
2. Truncated and budget-exhausted outcomes are counted **separately** from unusable ones, and a probe
   whose truncation share exceeds `input.maxTruncationShare` refuses with `cap-dominated-run` — the
   first A0 pilot measured our own cap and reported it as a representation result, and this is the
   guard that would have caught it.
3. The report carries the bias, regret and calibration reports verbatim, and a test asserts that a
   run whose panel never resolved yields `meanRegret: null` rather than `0`.
4. The probe never calls the port more than twice per comparison (forward + reversed), asserted with a
   call counter.

- [ ] **Step 1: Write the failing test**

Write a test file covering the four criteria above. Each case builds comparisons with
`makeComparison`, a `PanelReferenceV1` per comparison, and a stub `JudgeComparisonPort` whose
outcomes the case controls — mirroring the shape used in
`__tests__/features/frontier-judge/regret.test.ts`. Assert on
`report.refusals`, `report.outcomeCounts`, `report.regret.meanRegret`, `report.bias`, and
`report.calibration`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/feasibilityProbe.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

`runJudgeFeasibilityProbe` walks the supplied comparisons, calls the port for the forward pass and —
when the comparison is in the caller's `reversedComparisonIds` set — for `reverseComparison(...)`,
tallies outcome kinds, unblinds each verdict through the supplied `BlindingMapV1`, and feeds the
resulting choices into `comparisonRegret` / `summarizeRegret`, `measureBias` and
`measureConfidenceCalibration`. It returns those three reports plus `outcomeCounts` and `refusals`.
It computes nothing itself: every measure already exists, and a second implementation of any of them
would give the programme two answers.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/feasibilityProbe.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify and commit**

```bash
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-judge/domain/feasibilityProbe.ts \
  apps/server/__tests__/features/frontier-judge/feasibilityProbe.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): the judge feasibility probe, which refuses a cap-dominated run"
```

---

### Task 5: Composition, and the independence refusal

**Files:**
- Create: `apps/server/src/features/frontier-judge/frontier-judge.module.ts`
- Test: `apps/server/__tests__/features/frontier-judge/frontier-judge.module.test.ts`

**Interfaces:**
- Consumes: `createLlmJudgeComparison`, `LlmProviderPort.listModels`, `FrozenJudgePolicyV1`.
- Produces: `composeJudgeBlock(input): Promise<{ judge: JudgeComparisonPort; policy: FrozenJudgePolicyV1 }>`,
  `JudgeIndependenceError`, `JudgeModelNotPublishedError`.

**Acceptance criteria (falsifiable):**
1. Composition **refuses** when the judge's measured model equals the realizer's, the critic's, or the
   repair model's. §20.4 requires independence, and checking it at composition means an
   un-independent judge cannot run at all rather than being caught after the comparisons were paid
   for. Asserted once per conflicting role.
2. The policy's `measuredModel` comes from `listModels()`, and a model the catalogue does not publish
   is a refusal (`JudgeModelNotPublishedError`) — not an optimistic default. Measured 2026-08-06: this
   provider accepts and echoes a model name it does not publish.
3. A catalogue that cannot be read at all is a refusal, never an empty allow-list.
4. Composition refuses a model whose descriptor reports `structuredOutput: false`, following
   `requireRepairPatchModel`'s precedent: a cell that composes against a surface which cannot execute
   it fails mid-run, once per comparison, after the render was already paid for.

- [ ] **Step 1: Write the failing test**

Cover the four criteria with a stub `LlmProviderPort` whose `listModels` the case controls: a
published model with `structuredOutput: true` composes; a name absent from the catalogue refuses; a
`listModels` that throws refuses; each of the three role conflicts refuses.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter server test -- __tests__/features/frontier-judge/frontier-judge.module.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

Read `src/features/frontier-authoring/frontier-authoring.module.ts`'s `requireRepairPatchModel` first
and follow it: fetch the catalogue, find the descriptor by measured id, refuse on absence, on an
unreadable catalogue, and on `structuredOutput: false`. Then compare the measured id against the
realizer, critic and repair models and throw `JudgeIndependenceError` on any match.

- [ ] **Step 4: Run test to verify it passes**

- [ ] **Step 5: Full verification and commit**

```bash
pnpm --filter server test
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-judge/frontier-judge.module.ts \
  apps/server/__tests__/features/frontier-judge/frontier-judge.module.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): compose the judge block, refusing an un-independent or unserviceable judge"
```

---

## What this plan does NOT deliver, stated so nobody reads it as more

- **It does not run the probe.** §25.0's probe needs "~200 frozen candidate pairs scored by the
  intended judge against a small designer panel". The panel does not exist, and the panel is the
  measurement. This plan makes the probe executable, not executed.
- **`R-JUDGE-LIMIT` reports the prior is unfavourable** — off-the-shelf multimodal judges fail this on
  graphic design. A negative probe result removes C1, C2, most of D, and the judge-dependent half of
  B. Building the harness is therefore worth doing precisely because it might delete work.
- **No provider spend happens here.** Every test is offline against an injected `LlmProviderPort`. A
  live run needs a key the session does not have.

## Self-review

**Spec coverage.** §18.2's rubric, randomized order and abstention: Tasks 1–3. §18.4's calibration
checks: already built, consumed by Task 4. §25.0's feasibility probe: Task 4. §20.4's judge
independence: Task 5. §25.3's "no oracle or judge may use an unrevealed candidate": Task 2 (naming)
plus the existing brand (seeing). **Gap found and accepted:** §18.2's "flow contact sheets rather than
only individual crops" is not modelled — `BlindedSlotV1` carries one `renderRef`. That is contextual
render work, and it belongs to the context-extraction plan; noted there rather than half-built here.

**Placeholder scan.** Tasks 4 and 5 describe their test files rather than printing them in full. That
is deliberate and bounded: both are stub-driven tables over criteria this plan states exactly, and the
files they mirror are named. Every production module is printed in full.

**Type consistency.** `judgeUsageOf` is used with the same signature in Tasks 1, 3 and 4.
`validateVerdictForComparison` returns the same discriminated shape in Tasks 2 and 3.
`FrozenJudgePolicyV1.measuredModel` is the field Tasks 3 and 5 both read. `structuredOutputMode` is
`'native-response-format' | 'prompted-json' | null` in the outcome and optional-undefined on
`ObjectResponse`; Task 3 bridges them with `?? null`, and Task 1's criterion 5 tests it.
