import { z } from 'zod'
import {
  OwnerScopedArtifactRefSchema,
  ownerScopedArtifactRefSchema,
} from './artifact-ref'
import { FrontierOutcomeReasonSchema } from './run-state'

export const FRONTIER_BRANCH_KINDS = [
  'plan',
  'direction',
  'realize',
  'source-repair',
  'judge',
  'native-repair',
  'steer',
] as const

export const FRONTIER_BRANCH_ROLES = ['required', 'optional', 'rescue'] as const

const UsdSchema = z.number().finite().nonnegative()

const FrontierPaidBranchBaseShape = {
  branchId: z.string().min(1),
  portfolioContextEpoch: z.number().int().nonnegative(),
  finalGenerationPathManifestHash: z.string().min(1),
  kind: z.enum(FRONTIER_BRANCH_KINDS),
  branchRole: z.enum(FRONTIER_BRANCH_ROLES),
  requiredByPolicy: z.boolean(),
  contextRef: ownerScopedArtifactRefSchema('frontier-context'),
  idempotencyKey: z.string().min(1),
  reservedCostUsd: UsdSchema,
  deadlineAt: z.string().datetime(),
  artifactRefs: z.array(OwnerScopedArtifactRefSchema),
}

/**
 * The state/cost/outcome triple is one discriminated union rather than three independent fields, so
 * the two spec invariants are unrepresentable-if-violated rather than checked afterwards:
 *   - "Every known-terminal branch has known settled cost" (§10.8:2235);
 *   - an `outcome-unknown` branch never carries a settled cost (§10.8:2139).
 */
export const FrontierPaidBranchSchema = z.discriminatedUnion('state', [
  z
    .object({
      ...FrontierPaidBranchBaseShape,
      state: z.literal('reserved'),
      settledCostUsd: z.null(),
      outcome: z.null(),
    })
    .strict(),
  z
    .object({
      ...FrontierPaidBranchBaseShape,
      state: z.literal('running'),
      settledCostUsd: z.null(),
      outcome: z.null(),
    })
    .strict(),
  z
    .object({
      ...FrontierPaidBranchBaseShape,
      state: z.literal('succeeded'),
      settledCostUsd: UsdSchema,
      outcome: z.object({ kind: z.literal('success') }).strict(),
    })
    .strict(),
  z
    .object({
      ...FrontierPaidBranchBaseShape,
      state: z.literal('failed'),
      settledCostUsd: UsdSchema,
      outcome: z
        .object({
          kind: z.literal('known-failure'),
          reason: FrontierOutcomeReasonSchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...FrontierPaidBranchBaseShape,
      state: z.literal('cancelled'),
      settledCostUsd: UsdSchema,
      outcome: z
        .object({
          kind: z.literal('known-failure'),
          reason: FrontierOutcomeReasonSchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...FrontierPaidBranchBaseShape,
      state: z.literal('outcome-unknown'),
      settledCostUsd: z.null(),
      outcome: z
        .object({
          kind: z.literal('unknown-provider-side-effect'),
          providerRequestId: z.string().min(1).nullable(),
        })
        .strict(),
    })
    .strict(),
])

export type FrontierPaidBranchV1 = z.infer<typeof FrontierPaidBranchSchema>
export type FrontierBranchStateV1 = FrontierPaidBranchV1['state']

/** Branch states that count as known-terminal for the aggregate gate (§10.8:2229). */
export const KNOWN_TERMINAL_BRANCH_STATES = [
  'succeeded',
  'failed',
  'cancelled',
] as const

export function isKnownTerminalBranchState(
  state: FrontierBranchStateV1,
): boolean {
  return (KNOWN_TERMINAL_BRANCH_STATES as readonly string[]).includes(state)
}
