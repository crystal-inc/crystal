import type {
  CandidateUsageV1,
  FrontierOutcomeReasonV1,
  FrontierRunProjectionV1,
  OwnerScopedArtifactRefV1,
} from '../../../contracts/frontier-run'
import {
  RunNotFoundError,
  UnknownOutcomeUnresolvedError,
} from '../domain/frontier-run.errors'
import type { FrontierRunEventV1 } from '../domain/events'
import { appendToRun } from './append-to-run'
import type { PaidBranchDeps } from './reserve-branch.usecase'

/**
 * The cost half of `CandidateUsageV1`, with the `costState` ↔ `settledCostUsd` correlation intact.
 *
 * `Pick` does NOT distribute over a union, so a plain `Pick<CandidateUsageV1, 'costState' |
 * 'settledCostUsd'>` widens to `{ costState: 'settled' | 'unknown'; settledCostUsd: number | null }`
 * and admits `{ costState: 'unknown', settledCostUsd: 0 }` — the exact shape §23.6:3918 forbids and
 * the union exists to prevent. The naked type parameter here makes the conditional distributive, so
 * each member is picked from separately.
 */
type PickUsageCost<T> = T extends CandidateUsageV1
  ? Pick<T, 'costState' | 'settledCostUsd'>
  : never

export type SettleBranchUsage = PickUsageCost<CandidateUsageV1>

export interface SettleBranchInput {
  readonly runId: string
  readonly branchId: string
  readonly outcome:
    | { readonly kind: 'success' }
    | { readonly kind: 'failure'; readonly reason: FrontierOutcomeReasonV1 }
    | { readonly kind: 'cancelled'; readonly reason: FrontierOutcomeReasonV1 }
  readonly usage: SettleBranchUsage
  readonly artifactRefs: readonly OwnerScopedArtifactRefV1[]
}

export type SettleBranchUseCase = (
  input: SettleBranchInput,
) => Promise<FrontierRunProjectionV1>

/**
 * Settle a branch with reconciled provider usage.
 *
 * Two spec rules are enforced here rather than trusted from the caller:
 *   - a branch already in `outcome-unknown` cannot be settled through this path; only reconciliation
 *     resolves it (§10.8:2210, 2240–2241);
 *   - an UNKNOWN cost never settles as zero. "A run does not report `0.0000` when pricing or usage
 *     is unknown" (§23.6:3918–3919), so an unknown-cost settlement is recorded as an unknown
 *     outcome, moving the reservation into the unknown pool where reconciliation must resolve it.
 */
export function createSettleBranchUseCase(
  deps: PaidBranchDeps,
): SettleBranchUseCase {
  return async (input) => {
    const current = await deps.runEventStore.readProjection(input.runId)
    if (!current)
      throw new RunNotFoundError(`run ${input.runId} does not exist`)

    const branch = current.branches.find(
      (candidate) => candidate.branchId === input.branchId,
    )
    if (!branch)
      throw new RunNotFoundError(`branch ${input.branchId} does not exist`)
    if (branch.state === 'outcome-unknown') {
      throw new UnknownOutcomeUnresolvedError(
        `branch ${input.branchId} is outcome-unknown; only reconciliation may settle it`,
      )
    }

    const at = deps.clock.nowIso()

    if (input.usage.costState === 'unknown') {
      deps.logger.warn(
        { runId: input.runId, branchId: input.branchId },
        'branch settled with unknown provider cost — held in the unknown reserve',
      )
      return appendToRun(deps.runEventStore, input.runId, [
        {
          type: 'branch-outcome-unknown',
          at,
          runId: input.runId,
          branchId: input.branchId,
          providerRequestId: null,
        },
      ])
    }

    const settledCostUsd = input.usage.settledCostUsd
    const event: FrontierRunEventV1 =
      input.outcome.kind === 'success'
        ? {
            type: 'branch-succeeded',
            at,
            runId: input.runId,
            branchId: input.branchId,
            settledCostUsd,
            artifactRefs: input.artifactRefs,
          }
        : {
            type:
              input.outcome.kind === 'failure'
                ? 'branch-failed'
                : 'branch-cancelled',
            at,
            runId: input.runId,
            branchId: input.branchId,
            settledCostUsd,
            reason: input.outcome.reason,
          }

    const projection = await appendToRun(deps.runEventStore, input.runId, [
      event,
    ])
    deps.logger.info(
      {
        runId: input.runId,
        branchId: input.branchId,
        outcome: input.outcome.kind,
        settledCostUsd,
        ledgerSettledCostUsd: projection.ledger.settledCostUsd,
      },
      'paid branch settled',
    )
    return projection
  }
}
