import type { FrontierRunLedgerV1 } from '../../../contracts/frontier-run'
import { CostBudgetExceededError } from './frontier-run.errors'
import { addMicros, microsToUsd, subMicros, usdToMicros } from './money'

/**
 * Pure ledger arithmetic for the run's cumulative cost pools (§10.8:2169–2175, 2238–2241).
 *
 * Three pools, drained by different events:
 *   - `settledCostUsd`      — reconciled provider usage, monotonically increasing;
 *   - `reservedCostUsd`     — worst-case cost held for branches that have not reported;
 *   - `unknownCostReserveUsd` — worst-case cost held for branches whose provider side effect could
 *     not be reconciled. Separate from `reservedCostUsd` because an `outcome-unknown` branch
 *     "retains its full reservation until reconciliation; it is never treated as free"
 *     (§10.8:2240) and only reconciliation may release it.
 *
 * Every function returns a NEW ledger; nothing mutates.
 */

function budgetCommittedMicros(ledger: FrontierRunLedgerV1): number {
  return (
    usdToMicros(ledger.settledCostUsd) +
    usdToMicros(ledger.reservedCostUsd) +
    usdToMicros(ledger.unknownCostReserveUsd)
  )
}

/** Hold worst-case cost before a paid branch begins. Throws rather than overspending. */
export function reserveOnLedger(
  ledger: FrontierRunLedgerV1,
  amountUsd: number,
): FrontierRunLedgerV1 {
  const amount = usdToMicros(amountUsd)
  const max = usdToMicros(ledger.maxCostUsd)
  const next = budgetCommittedMicros(ledger) + amount
  if (next > max) {
    throw new CostBudgetExceededError(
      `reserving ${amountUsd} USD would commit ${microsToUsd(next)} against a ${ledger.maxCostUsd} USD budget`,
    )
  }
  return {
    ...ledger,
    reservedCostUsd: microsToUsd(
      addMicros(usdToMicros(ledger.reservedCostUsd), amount),
    ),
  }
}

/** Release a reservation and commit the reconciled actual. Used for succeeded / failed / cancelled. */
export function settleOnLedger(
  ledger: FrontierRunLedgerV1,
  reservedUsd: number,
  actualUsd: number,
): FrontierRunLedgerV1 {
  const released = subMicros(
    usdToMicros(ledger.reservedCostUsd),
    usdToMicros(reservedUsd),
  )
  const settled = addMicros(
    usdToMicros(ledger.settledCostUsd),
    usdToMicros(actualUsd),
  )
  return {
    ...ledger,
    reservedCostUsd: microsToUsd(released),
    settledCostUsd: microsToUsd(settled),
  }
}

/** Move a live reservation into the unknown pool when the provider boundary returns no usable outcome. */
export function moveReservationToUnknown(
  ledger: FrontierRunLedgerV1,
  reservedUsd: number,
): FrontierRunLedgerV1 {
  const amount = usdToMicros(reservedUsd)
  return {
    ...ledger,
    reservedCostUsd: microsToUsd(
      subMicros(usdToMicros(ledger.reservedCostUsd), amount),
    ),
    unknownCostReserveUsd: microsToUsd(
      addMicros(usdToMicros(ledger.unknownCostReserveUsd), amount),
    ),
  }
}

/** The ONLY path that drains the unknown pool (§10.8:2210 — "only reconciliation may resolve"). */
export function reconcileUnknownOnLedger(
  ledger: FrontierRunLedgerV1,
  reservedUsd: number,
  actualUsd: number,
): FrontierRunLedgerV1 {
  const released = subMicros(
    usdToMicros(ledger.unknownCostReserveUsd),
    usdToMicros(reservedUsd),
  )
  const settled = addMicros(
    usdToMicros(ledger.settledCostUsd),
    usdToMicros(actualUsd),
  )
  return {
    ...ledger,
    unknownCostReserveUsd: microsToUsd(released),
    settledCostUsd: microsToUsd(settled),
  }
}

/** Both holding pools empty — the §10.8:2231–2232 precondition for any aggregate terminal state. */
export function isLedgerDrained(ledger: FrontierRunLedgerV1): boolean {
  return (
    usdToMicros(ledger.reservedCostUsd) === 0 &&
    usdToMicros(ledger.unknownCostReserveUsd) === 0
  )
}
