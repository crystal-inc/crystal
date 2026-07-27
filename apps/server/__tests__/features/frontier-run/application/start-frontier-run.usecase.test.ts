import { describe, expect, it, vi } from 'vitest'
import type { Logger } from 'pino'
import { createMemoryRunEventStoreAdapter } from '@/features/frontier-run/adapters/outbound/memory-run-event-store.adapter'
import { createStartFrontierRunUseCase } from '@/features/frontier-run/application/start-frontier-run.usecase'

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

const input = {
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

function makeDeps() {
  const store = createMemoryRunEventStoreAdapter()
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return {
    store,
    logger,
    deps: {
      runEventStore: store,
      clock: { nowIso: () => '2026-07-26T10:00:00.000Z' },
      logger: logger as unknown as Logger,
    },
  }
}

describe('startFrontierRun use-case', () => {
  it('creates a queued run bound to one manifest hash', async () => {
    const { deps } = makeDeps()
    const projection = await createStartFrontierRunUseCase(deps)(input)
    expect(projection).toMatchObject({
      runId: 'r1',
      revision: 1,
      finalGenerationPathManifestHash: 'manifest',
      state: { kind: 'queued', planRef: null },
    })
    expect(projection.ledger).toMatchObject({
      maxCostUsd: 5,
      reservedCostUsd: 0,
      settledCostUsd: 0,
    })
  })

  it('is idempotent: the same key in the same tenant returns the same run', async () => {
    const { deps } = makeDeps()
    const start = createStartFrontierRunUseCase(deps)
    const first = await start(input)
    const second = await start({ ...input, runId: 'r2' })
    expect(second.runId).toBe(first.runId)
    expect(second.revision).toBe(first.revision)
  })

  it('treats the same key in a different tenant as a different run', async () => {
    const { deps } = makeDeps()
    const start = createStartFrontierRunUseCase(deps)
    await start(input)
    const other = await start({ ...input, runId: 'r2', tenantId: 't2' })
    expect(other.runId).toBe('r2')
  })

  it('logs one structured line per created run and none on the idempotent replay', async () => {
    const { deps, logger } = makeDeps()
    const start = createStartFrontierRunUseCase(deps)
    await start(input)
    expect(logger.info).toHaveBeenCalledOnce()
    await start(input)
    expect(logger.info).toHaveBeenCalledOnce()
  })
})
