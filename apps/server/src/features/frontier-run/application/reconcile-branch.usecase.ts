import type {
  FrontierOutcomeReasonV1,
  FrontierRunProjectionV1,
} from '../../../contracts/frontier-run'
import {
  RunNotFoundError,
  UnknownOutcomeUnresolvedError,
} from '../domain/frontier-run.errors'
import { appendToRun } from './append-to-run'
import type { PaidBranchDeps } from './reserve-branch.usecase'

export interface ReconcileBranchInput {
  readonly runId: string
  readonly branchId: string
  readonly settledCostUsd: number
  readonly resolution:
    | { readonly kind: 'success' }
    | {
        readonly kind: 'known-failure'
        readonly reason: FrontierOutcomeReasonV1
      }
}

export type ReconcileBranchUseCase = (
  input: ReconcileBranchInput,
) => Promise<FrontierRunProjectionV1>

/**
 * The ONLY exit from `outcome-unknown` (§10.8:2210 — "only reconciliation may resolve the unknown
 * side effect and resume/finalize"). Reconciliation supplies the settled cost the provider could not
 * report at the time, drains the unknown pool, and gives the branch a known terminal state.
 */
export function createReconcileBranchUseCase(
  deps: PaidBranchDeps,
): ReconcileBranchUseCase {
  return async (input) => {
    const current = await deps.runEventStore.readProjection(input.runId)
    if (!current)
      throw new RunNotFoundError(`run ${input.runId} does not exist`)

    const branch = current.branches.find(
      (candidate) => candidate.branchId === input.branchId,
    )
    if (!branch)
      throw new RunNotFoundError(`branch ${input.branchId} does not exist`)
    if (branch.state !== 'outcome-unknown') {
      throw new UnknownOutcomeUnresolvedError(
        `branch ${input.branchId} is ${branch.state}, not outcome-unknown; nothing to reconcile`,
      )
    }

    const projection = await appendToRun(deps.runEventStore, input.runId, [
      {
        type: 'branch-reconciled',
        at: deps.clock.nowIso(),
        runId: input.runId,
        branchId: input.branchId,
        settledCostUsd: input.settledCostUsd,
        resolution: input.resolution,
      },
    ])

    deps.logger.info(
      {
        runId: input.runId,
        branchId: input.branchId,
        resolution: input.resolution.kind,
        settledCostUsd: input.settledCostUsd,
        unknownCostReserveUsd: projection.ledger.unknownCostReserveUsd,
      },
      'branch reconciled',
    )
    return projection
  }
}
