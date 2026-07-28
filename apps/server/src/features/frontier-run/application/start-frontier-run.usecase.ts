import type { Logger } from 'pino'
import type {
  FrontierRunProjectionV1,
  OwnerScopedArtifactRefV1,
} from '../../../contracts/frontier-run'
import type { ClockPort } from '../domain/ports/clock.port'
import type { RunEventStorePort } from '../domain/ports/run-event-store.port'
import { appendToRun } from './append-to-run'

export interface StartFrontierRunInput {
  readonly runId: string
  readonly tenantId: string
  readonly workspaceId: string
  readonly ownerId: string
  readonly idempotencyKey: string
  readonly taskRef: OwnerScopedArtifactRefV1<'frontier-task'>
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>
  readonly finalGenerationPathManifestHash: string
  readonly policyHash: string
  readonly maxCostUsd: number
  readonly deadlineAt: string
}

export interface StartFrontierRunDeps {
  runEventStore: RunEventStorePort
  clock: ClockPort
  logger: Logger
}

export type StartFrontierRunUseCase = (
  input: StartFrontierRunInput,
) => Promise<FrontierRunProjectionV1>

/**
 * Create a durable run in `queued`, bound to exactly one signed manifest hash (§10.8:2178–2181:
 * "One run binds one signed final-generation-path manifest hash at creation.").
 *
 * Idempotent per tenant: replaying the same `idempotencyKey` returns the existing projection
 * without appending, so a client retry never produces a second paid run.
 */
export function createStartFrontierRunUseCase(
  deps: StartFrontierRunDeps,
): StartFrontierRunUseCase {
  return async (input) => {
    const existing = await deps.runEventStore.findByIdempotencyKey(
      input.tenantId,
      input.idempotencyKey,
    )
    if (existing) return existing

    const projection = await appendToRun(deps.runEventStore, input.runId, [
      {
        type: 'run-started',
        at: deps.clock.nowIso(),
        runId: input.runId,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        ownerId: input.ownerId,
        idempotencyKey: input.idempotencyKey,
        taskRef: input.taskRef,
        contextRef: input.contextRef,
        finalGenerationPathManifestHash: input.finalGenerationPathManifestHash,
        policyHash: input.policyHash,
        maxCostUsd: input.maxCostUsd,
        deadlineAt: input.deadlineAt,
      },
    ])

    deps.logger.info(
      {
        runId: projection.runId,
        tenantId: projection.tenantId,
        workspaceId: projection.workspaceId,
        manifestHash: projection.finalGenerationPathManifestHash,
        maxCostUsd: projection.ledger.maxCostUsd,
        deadlineAt: projection.ledger.deadlineAt,
      },
      'frontier run started',
    )
    return projection
  }
}
