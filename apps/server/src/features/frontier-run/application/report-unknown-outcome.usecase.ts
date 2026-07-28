import type { FrontierRunProjectionV1 } from '../../../contracts/frontier-run'
import { RunNotFoundError } from '../domain/frontier-run.errors'
import { appendToRun } from './append-to-run'
import type { PaidBranchDeps } from './reserve-branch.usecase'

export interface ReportUnknownOutcomeInput {
  readonly runId: string
  readonly branchId: string
  readonly providerRequestId: string | null
}

export type ReportUnknownOutcomeUseCase = (
  input: ReportUnknownOutcomeInput,
) => Promise<FrontierRunProjectionV1>

/**
 * Record that a provider boundary returned no usable outcome (§10.8:2137–2144). The branch keeps its
 * full reservation in the unknown pool and "cannot be silently retried under a new idempotency key"
 * (§10.8:2241) — the caller must reconcile, not re-reserve.
 */
export function createReportUnknownOutcomeUseCase(
  deps: PaidBranchDeps,
): ReportUnknownOutcomeUseCase {
  return async (input) => {
    const current = await deps.runEventStore.readProjection(input.runId)
    if (!current)
      throw new RunNotFoundError(`run ${input.runId} does not exist`)

    const projection = await appendToRun(deps.runEventStore, input.runId, [
      {
        type: 'branch-outcome-unknown',
        at: deps.clock.nowIso(),
        runId: input.runId,
        branchId: input.branchId,
        providerRequestId: input.providerRequestId,
      },
    ])

    deps.logger.warn(
      {
        runId: input.runId,
        branchId: input.branchId,
        providerRequestId: input.providerRequestId,
        unknownCostReserveUsd: projection.ledger.unknownCostReserveUsd,
      },
      'branch outcome unknown at the provider boundary',
    )
    return projection
  }
}
