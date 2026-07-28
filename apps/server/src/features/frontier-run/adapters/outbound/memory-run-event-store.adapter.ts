import type { FrontierRunProjectionV1 } from '../../../../contracts/frontier-run'
import type { FrontierRunEventV1 } from '../../domain/events'
import { GENESIS_EVENT_HASH } from '../../domain/events'
import {
  ProjectionConflictError,
  RunNotFoundError,
} from '../../domain/frontier-run.errors'
import type {
  AppendRunEventsInput,
  RunEventStorePort,
} from '../../domain/ports/run-event-store.port'
import { reduceFrontierRun } from '../../domain/reduce'

interface StoredRun {
  events: FrontierRunEventV1[]
  projection: FrontierRunProjectionV1
}

/**
 * Process-local event stream. A distributed deployment replaces this port with shared storage; the
 * CAS contract is identical, so nothing above the port changes.
 *
 * The compare-and-swap is safe here without a lock because the check and the mutation happen in one
 * synchronous block — an `await` between them would open the very window CAS exists to close.
 */
export function createMemoryRunEventStoreAdapter(): RunEventStorePort {
  const runs = new Map<string, StoredRun>()
  const byIdempotencyKey = new Map<string, string>()

  const idempotencyIndexKey = (tenantId: string, key: string) =>
    `${tenantId} ${key}`

  return Object.freeze({
    async append(
      input: AppendRunEventsInput,
    ): Promise<FrontierRunProjectionV1> {
      const existing = runs.get(input.runId)
      const currentRevision = existing?.projection.revision ?? 0
      const currentHead = existing?.projection.eventHeadHash ?? GENESIS_EVENT_HASH

      if (
        input.expectedRevision !== currentRevision ||
        input.expectedEventHeadHash !== currentHead
      ) {
        throw new ProjectionConflictError(
          `compare-and-swap failed for run ${input.runId}: ` +
            `expected revision ${input.expectedRevision} head ${input.expectedEventHeadHash}, ` +
            `stored revision ${currentRevision} head ${currentHead}`,
        )
      }

      const events = [...(existing?.events ?? []), ...input.events]
      const projection = reduceFrontierRun(events)
      runs.set(input.runId, { events, projection })

      const indexKey = idempotencyIndexKey(
        projection.tenantId,
        projection.idempotencyKey,
      )
      if (!byIdempotencyKey.has(indexKey))
        byIdempotencyKey.set(indexKey, projection.runId)

      return projection
    },

    async readProjection(
      runId: string,
    ): Promise<FrontierRunProjectionV1 | null> {
      return runs.get(runId)?.projection ?? null
    },

    async readEvents(runId: string): Promise<readonly FrontierRunEventV1[]> {
      const stored = runs.get(runId)
      if (!stored) throw new RunNotFoundError(`run ${runId} does not exist`)
      return [...stored.events]
    },

    async findByIdempotencyKey(
      tenantId: string,
      idempotencyKey: string,
    ): Promise<FrontierRunProjectionV1 | null> {
      const runId = byIdempotencyKey.get(
        idempotencyIndexKey(tenantId, idempotencyKey),
      )
      return runId ? (runs.get(runId)?.projection ?? null) : null
    },
  })
}
