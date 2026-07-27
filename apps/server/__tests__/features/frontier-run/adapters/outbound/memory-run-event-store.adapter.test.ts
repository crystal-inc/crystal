import { describe, expect, it } from 'vitest'
import type { FrontierRunEventV1 } from '@/features/frontier-run/domain/events'
import { GENESIS_EVENT_HASH } from '@/features/frontier-run/domain/events'
import {
  ProjectionConflictError,
  RunNotFoundError,
} from '@/features/frontier-run/domain/frontier-run.errors'
import { createMemoryRunEventStoreAdapter } from '@/features/frontier-run/adapters/outbound/memory-run-event-store.adapter'

const ref = <K extends string>(artifactId: string, kind: K) =>
  ({
    tenantId: 't1',
    workspaceId: 'w1',
    ownerId: 'o1',
    runId: 'r1',
    artifactId,
    kind,
    sha256: `sha256:${'a'.repeat(64)}`,
    byteLength: 4,
    expiresAt: '2026-08-01T00:00:00.000Z',
  }) as never

const started: FrontierRunEventV1 = {
  type: 'run-started',
  at: '2026-07-26T10:00:00.000Z',
  runId: 'r1',
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  idempotencyKey: 'idem-run-1',
  taskRef: ref('task-1', 'frontier-task'),
  contextRef: ref('ctx-1', 'frontier-context'),
  finalGenerationPathManifestHash: 'manifest',
  policyHash: 'policy',
  maxCostUsd: 5,
  deadlineAt: '2026-08-01T00:00:00.000Z',
}

const cancelRequested: FrontierRunEventV1 = {
  type: 'cancellation-requested',
  at: '2026-07-26T10:00:05.000Z',
  runId: 'r1',
}

describe('memory run event store', () => {
  it('appends the first event against the genesis head', async () => {
    const store = createMemoryRunEventStoreAdapter()
    const projection = await store.append({
      runId: 'r1',
      expectedRevision: 0,
      expectedEventHeadHash: GENESIS_EVENT_HASH,
      events: [started],
    })
    expect(projection.revision).toBe(1)
    expect(projection.state.kind).toBe('queued')
  })

  it('rejects a stale revision', async () => {
    const store = createMemoryRunEventStoreAdapter()
    await store.append({
      runId: 'r1',
      expectedRevision: 0,
      expectedEventHeadHash: GENESIS_EVENT_HASH,
      events: [started],
    })
    await expect(
      store.append({
        runId: 'r1',
        expectedRevision: 0,
        expectedEventHeadHash: GENESIS_EVENT_HASH,
        events: [cancelRequested],
      }),
    ).rejects.toThrow(ProjectionConflictError)
  })

  it('rejects a matching revision with a mismatched head hash', async () => {
    const store = createMemoryRunEventStoreAdapter()
    const first = await store.append({
      runId: 'r1',
      expectedRevision: 0,
      expectedEventHeadHash: GENESIS_EVENT_HASH,
      events: [started],
    })
    await expect(
      store.append({
        runId: 'r1',
        expectedRevision: first.revision,
        expectedEventHeadHash: `sha256:${'0'.repeat(64)}`,
        events: [cancelRequested],
      }),
    ).rejects.toThrow(ProjectionConflictError)
  })

  it('lets exactly one of two concurrent appends win', async () => {
    const store = createMemoryRunEventStoreAdapter()
    const first = await store.append({
      runId: 'r1',
      expectedRevision: 0,
      expectedEventHeadHash: GENESIS_EVENT_HASH,
      events: [started],
    })
    const attempt = () =>
      store.append({
        runId: 'r1',
        expectedRevision: first.revision,
        expectedEventHeadHash: first.eventHeadHash,
        events: [cancelRequested],
      })
    const results = await Promise.allSettled([attempt(), attempt()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
  })

  it('reads back the exact event sequence', async () => {
    const store = createMemoryRunEventStoreAdapter()
    const first = await store.append({
      runId: 'r1',
      expectedRevision: 0,
      expectedEventHeadHash: GENESIS_EVENT_HASH,
      events: [started],
    })
    await store.append({
      runId: 'r1',
      expectedRevision: first.revision,
      expectedEventHeadHash: first.eventHeadHash,
      events: [cancelRequested],
    })
    expect(await store.readEvents('r1')).toEqual([started, cancelRequested])
  })

  it('throws for an unknown run on readEvents and returns null on readProjection', async () => {
    const store = createMemoryRunEventStoreAdapter()
    await expect(store.readEvents('nope')).rejects.toThrow(RunNotFoundError)
    expect(await store.readProjection('nope')).toBeNull()
  })

  it('finds a run by tenant-scoped idempotency key', async () => {
    const store = createMemoryRunEventStoreAdapter()
    await store.append({
      runId: 'r1',
      expectedRevision: 0,
      expectedEventHeadHash: GENESIS_EVENT_HASH,
      events: [started],
    })
    expect(await store.findByIdempotencyKey('t1', 'idem-run-1')).toMatchObject({
      runId: 'r1',
    })
    expect(
      await store.findByIdempotencyKey('other-tenant', 'idem-run-1'),
    ).toBeNull()
  })
})
