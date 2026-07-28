import { z } from 'zod'
import { ownerScopedArtifactRefSchema } from './artifact-ref'

/** Every typed non-success outcome a run or branch can carry (§10.8, §22). Closed by design. */
export const FRONTIER_OUTCOME_REASONS = [
  'preflight-failed',
  'needs-context',
  'provider-unavailable',
  'authentication-failed',
  'artifact-expired',
  'context-stale',
  'unauthorized-material',
  'schema-invalid',
  'source-repair-invalid',
  'compiler-invalid',
  'placement-invalid',
  'copy-risk-failed',
  'qualification-failed',
  'quality-floor-failed',
  'judge-uncertain',
  'deadline-exceeded',
  'cost-exceeded',
  'cancel-requested',
  'active-project-stale',
  'internal-error',
] as const

export const FrontierOutcomeReasonSchema = z.enum(FRONTIER_OUTCOME_REASONS)
export type FrontierOutcomeReasonV1 = z.infer<typeof FrontierOutcomeReasonSchema>

/**
 * Declared here because `FrontierRunStateV1['needs-context']` cannot be parsed without it (§10.8).
 * The context-assembly slice imports this definition rather than authoring a second one.
 */
export const ContextDegradationSchema = z
  .object({
    severity: z.enum(['notice', 'material', 'blocking']),
    affectedRequirements: z.array(z.string()),
    missingCapabilities: z.array(z.string()),
    canRequestExpansion: z.boolean(),
  })
  .strict()
export type ContextDegradationV1 = z.infer<typeof ContextDegradationSchema>

const PlanRefSchema = ownerScopedArtifactRefSchema('frontier-plan')
const DecisionRefSchema = ownerScopedArtifactRefSchema('portfolio-decision')

/**
 * `state.planRef` remains null until the required plan branch durably succeeds, and is non-null in
 * every successful/partial portfolio (§10.8:2199–2200) — encoded in the member shapes, not asserted
 * later. `failed` and `cancelled` are separate members because a zod discriminated union needs one
 * literal per member.
 */
export const FrontierRunStateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('queued'), planRef: z.null() }).strict(),
  z
    .object({ kind: z.literal('running'), planRef: PlanRefSchema.nullable() })
    .strict(),
  z
    .object({
      kind: z.literal('cancelling'),
      planRef: PlanRefSchema.nullable(),
      requestedAt: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('needs-context'),
      planRef: PlanRefSchema.nullable(),
      degradation: ContextDegradationSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('succeeded'),
      planRef: PlanRefSchema,
      decisionRef: DecisionRefSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('partial'),
      planRef: PlanRefSchema,
      decisionRef: DecisionRefSchema,
      reason: FrontierOutcomeReasonSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('failed'),
      planRef: PlanRefSchema.nullable(),
      reason: FrontierOutcomeReasonSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('cancelled'),
      planRef: PlanRefSchema.nullable(),
      reason: FrontierOutcomeReasonSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('outcome-unknown'),
      planRef: PlanRefSchema.nullable(),
      branchIds: z.array(z.string().min(1)),
    })
    .strict(),
])

export type FrontierRunStateV1 = z.infer<typeof FrontierRunStateSchema>
export type FrontierRunStateKindV1 = FrontierRunStateV1['kind']

/** The four states that are terminal and immutable (§10.8:2211). */
export const TERMINAL_RUN_STATE_KINDS = [
  'succeeded',
  'partial',
  'failed',
  'cancelled',
] as const
export type TerminalRunStateKindV1 = (typeof TERMINAL_RUN_STATE_KINDS)[number]

export function isTerminalRunStateKind(
  kind: FrontierRunStateKindV1,
): kind is TerminalRunStateKindV1 {
  return (TERMINAL_RUN_STATE_KINDS as readonly string[]).includes(kind)
}
