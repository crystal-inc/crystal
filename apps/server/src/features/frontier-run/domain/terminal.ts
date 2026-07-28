import {
  isKnownTerminalBranchState,
  type FrontierRunProjectionV1,
  type TerminalRunStateKindV1,
} from '../../../contracts/frontier-run'
import { TerminalStateNotAllowedError } from './frontier-run.errors'
import { isLedgerDrained } from './ledger'

/**
 * The single enforcement point for §10.8:2227–2232:
 *
 *   "Every aggregate terminal state — `succeeded`, `partial`, `failed`, or `cancelled` — requires:
 *    every branch to be in known terminal `succeeded`, `failed`, or `cancelled` state;
 *    no branch in `reserved`, `running`, or `outcome-unknown`;
 *    `ledger.reservedCostUsd === 0`; `ledger.unknownCostReserveUsd === 0`."
 *
 * Nothing else in the slice may declare a run finished.
 */

/** Branches that are neither known-terminal nor reconciled — they block every terminal state. */
export function unresolvedBranchIds(
  projection: FrontierRunProjectionV1,
): readonly string[] {
  return projection.branches
    .filter((branch) => !isKnownTerminalBranchState(branch.state))
    .map((branch) => branch.branchId)
}

/**
 * "A run cannot report success while a required branch is `outcome-unknown`" (§10.8:2248–2249),
 * scoped to the ACTIVE epoch — "A `requiredByPolicy=true` branch is evaluated only within its
 * declared epoch" (§10.8:2217–2219), so a superseded epoch's ghost never blocks its replacement.
 */
export function hasUnresolvedRequiredBranch(
  projection: FrontierRunProjectionV1,
): boolean {
  return projection.branches.some(
    (branch) =>
      branch.requiredByPolicy &&
      branch.portfolioContextEpoch === projection.portfolioContextEpoch &&
      !isKnownTerminalBranchState(branch.state),
  )
}

export function assertAggregateTerminalAllowed(
  projection: FrontierRunProjectionV1,
  to: TerminalRunStateKindV1,
): void {
  const unresolved = unresolvedBranchIds(projection)
  if (unresolved.length > 0) {
    const states = projection.branches
      .filter((branch) => unresolved.includes(branch.branchId))
      .map((branch) => `${branch.branchId}:${branch.state}`)
      .join(', ')
    throw new TerminalStateNotAllowedError(
      `cannot enter ${to} while branches are unresolved (${states})`,
    )
  }
  if (!isLedgerDrained(projection.ledger)) {
    throw new TerminalStateNotAllowedError(
      `cannot enter ${to} with an undrained ledger ` +
        `(reserved=${projection.ledger.reservedCostUsd}, unknown=${projection.ledger.unknownCostReserveUsd})`,
    )
  }
}
