import type { FrontierRunProjectionV1 } from '../../../contracts/frontier-run'
import type { FrontierRunEventV1 } from '../domain/events'
import { GENESIS_EVENT_HASH } from '../domain/events'
import type { RunEventStorePort } from '../domain/ports/run-event-store.port'

/**
 * Append events to a run under compare-and-swap, folding from the store's CURRENT head.
 *
 * Every use-case goes through here so the CAS pair (`revision` + `eventHeadHash`) is always read
 * and passed together. A conflict propagates as `ProjectionConflictError` — this helper does NOT
 * retry, because a lost CAS means the caller's decision was made against stale state and has to be
 * re-derived, not replayed.
 */
export async function appendToRun(
  store: RunEventStorePort,
  runId: string,
  events: readonly FrontierRunEventV1[],
): Promise<FrontierRunProjectionV1> {
  const current = await store.readProjection(runId)
  return store.append({
    runId,
    expectedRevision: current?.revision ?? 0,
    expectedEventHeadHash: current?.eventHeadHash ?? GENESIS_EVENT_HASH,
    events,
  })
}
