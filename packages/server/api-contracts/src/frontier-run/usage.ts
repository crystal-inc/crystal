import { z } from 'zod'

/**
 * Provider usage observed for a branch (§10.7:1888–1899).
 *
 * `costState` and `settledCostUsd` are ONE discriminated union rather than two independent fields,
 * the same trick `FrontierPaidBranchSchema` uses: §23.6:3918–3920 — "A run does not report `0.0000`
 * when pricing or usage is unknown; it reports `unknown`" — becomes unrepresentable-if-violated
 * instead of a rule checked after the fact. There is no member carrying both `'unknown'` and a
 * number, so no code path can launder an unproven cost into the ledger.
 *
 * `inputTokens` / `outputTokens` are nullable independently of `costState`: a provider may return a
 * priced total without a token breakdown.
 */
const CandidateUsageBaseShape = {
  branchIds: z.array(z.string().min(1)),
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  latencyMs: z.number().finite().nonnegative(),
}

export const CandidateUsageSchema = z.discriminatedUnion('costState', [
  z
    .object({
      ...CandidateUsageBaseShape,
      costState: z.literal('settled'),
      settledCostUsd: z.number().finite().nonnegative(),
    })
    .strict(),
  z
    .object({
      ...CandidateUsageBaseShape,
      costState: z.literal('unknown'),
      settledCostUsd: z.null(),
    })
    .strict(),
])

export type CandidateUsageV1 = z.infer<typeof CandidateUsageSchema>
export type CandidateUsageCostStateV1 = CandidateUsageV1['costState']
