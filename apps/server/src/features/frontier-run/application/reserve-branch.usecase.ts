import type { Logger } from 'pino'
import type {
  FrontierPaidBranchV1,
  FrontierRunProjectionV1,
  OwnerScopedArtifactRefV1,
} from '../../../contracts/frontier-run'
import { RunNotFoundError } from '../domain/frontier-run.errors'
import type { ClockPort } from '../domain/ports/clock.port'
import type { RunEventStorePort } from '../domain/ports/run-event-store.port'
import { appendToRun } from './append-to-run'

export interface PaidBranchDeps {
  runEventStore: RunEventStorePort
  clock: ClockPort
  logger: Logger
}

export interface ReserveBranchInput {
  readonly runId: string
  readonly branchId: string
  readonly kind: FrontierPaidBranchV1['kind']
  readonly branchRole: FrontierPaidBranchV1['branchRole']
  readonly requiredByPolicy: boolean
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>
  readonly idempotencyKey: string
  readonly reservedCostUsd: number
  readonly deadlineAt: string
}

export type ReserveBranchUseCase = (
  input: ReserveBranchInput,
) => Promise<FrontierRunProjectionV1>

/**
 * "Before any paid branch begins, the server atomically reserves its worst-case configured cost and
 * deadline share against the run ledger" (§10.8:2238–2239).
 *
 * The branch is stamped with the run's CURRENT epoch and manifest hash, so a later epoch advance
 * supersedes it by comparison rather than by mutation.
 */
export function createReserveBranchUseCase(
  deps: PaidBranchDeps,
): ReserveBranchUseCase {
  return async (input) => {
    const current = await deps.runEventStore.readProjection(input.runId)
    if (!current)
      throw new RunNotFoundError(`run ${input.runId} does not exist`)

    const already = current.branches.find(
      (branch) => branch.idempotencyKey === input.idempotencyKey,
    )
    if (already) return current

    const projection = await appendToRun(deps.runEventStore, input.runId, [
      {
        type: 'branch-reserved',
        at: deps.clock.nowIso(),
        runId: input.runId,
        branchId: input.branchId,
        branch: {
          branchId: input.branchId,
          portfolioContextEpoch: current.portfolioContextEpoch,
          finalGenerationPathManifestHash:
            current.finalGenerationPathManifestHash,
          kind: input.kind,
          branchRole: input.branchRole,
          requiredByPolicy: input.requiredByPolicy,
          contextRef: input.contextRef,
          idempotencyKey: input.idempotencyKey,
          reservedCostUsd: input.reservedCostUsd,
          deadlineAt: input.deadlineAt,
          artifactRefs: [],
          state: 'reserved',
          settledCostUsd: null,
          outcome: null,
        },
      },
    ])

    deps.logger.info(
      {
        runId: input.runId,
        branchId: input.branchId,
        branchKind: input.kind,
        reservedCostUsd: input.reservedCostUsd,
        ledgerReservedCostUsd: projection.ledger.reservedCostUsd,
      },
      'paid branch reserved',
    )
    return projection
  }
}
