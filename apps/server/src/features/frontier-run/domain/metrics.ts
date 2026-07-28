import {
  isKnownTerminalBranchState,
  type FrontierRunProjectionV1,
} from '../../../contracts/frontier-run'
import { usdToMicros } from './money'

export interface RunCostSummary {
  readonly costState: 'settled' | 'unknown'
  readonly settledCostUsd: number
  readonly unknownReserveUsd: number
}

/**
 * §23.6:3918–3920 — "A run does not report `0.0000` when pricing or usage is unknown; it reports
 * `unknown`". A run whose reserved or unknown pool is non-empty has NOT established its cost, so it
 * reports `unknown` regardless of how much has already settled. Callers must render the state, not
 * the number alone.
 */
export function summarizeRunCost(
  projection: FrontierRunProjectionV1,
): RunCostSummary {
  const outstanding =
    usdToMicros(projection.ledger.reservedCostUsd) +
    usdToMicros(projection.ledger.unknownCostReserveUsd)
  return {
    costState: outstanding === 0 ? 'settled' : 'unknown',
    settledCostUsd: projection.ledger.settledCostUsd,
    unknownReserveUsd: projection.ledger.unknownCostReserveUsd,
  }
}

export interface BranchDenominators {
  readonly total: number
  readonly live: number
  readonly succeeded: number
  readonly failed: number
  readonly cancelled: number
  readonly outcomeUnknown: number
  readonly knownTerminal: number
}

/**
 * Complete failure denominators (§27:5070, §24:3958–3967): every branch lands in exactly one bucket
 * and `live + succeeded + failed + cancelled + outcomeUnknown === total`. An `outcome-unknown`
 * branch is never folded into a failure or dropped — it is its own class, which is what stops a
 * success rate from being computed over a denominator that quietly excludes the ghosts.
 */
export function branchOutcomeDenominators(
  projection: FrontierRunProjectionV1,
): BranchDenominators {
  const count = (predicate: (state: string) => boolean) =>
    projection.branches.filter((branch) => predicate(branch.state)).length

  return {
    total: projection.branches.length,
    live: count((state) => state === 'reserved' || state === 'running'),
    succeeded: count((state) => state === 'succeeded'),
    failed: count((state) => state === 'failed'),
    cancelled: count((state) => state === 'cancelled'),
    outcomeUnknown: count((state) => state === 'outcome-unknown'),
    knownTerminal: projection.branches.filter((branch) =>
      isKnownTerminalBranchState(branch.state),
    ).length,
  }
}
