import type { CandidateUsageV1 } from '../../../contracts/frontier-run'
import type { PricedUsage } from '../../../shared/provider/priced-usage'

/**
 * Widen a provider-neutral `PricedUsage` into the run aggregate's `CandidateUsageV1`.
 *
 * `branchIds` and `latencyMs` are the RUN's bookkeeping — which branches a call served,
 * and how long the aggregate waited — so they are supplied here rather than asked of the
 * `ai` feature, which has no concept of either.
 */
export function toCandidateUsage(
  priced: PricedUsage,
  branchIds: readonly string[],
  latencyMs: number,
): CandidateUsageV1 {
  const base = {
    branchIds: [...branchIds],
    inputTokens: priced.inputTokens,
    outputTokens: priced.outputTokens,
    latencyMs,
  }
  return priced.costState === 'settled'
    ? { ...base, costState: 'settled', settledCostUsd: priced.costUsd }
    : { ...base, costState: 'unknown', settledCostUsd: null }
}
