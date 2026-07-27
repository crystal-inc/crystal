import { describe, expect, it, vi } from 'vitest'
import type { Logger } from 'pino'
import { createMemoryRunEventStoreAdapter } from '@/features/frontier-run/adapters/outbound/memory-run-event-store.adapter'
import { createCancelFrontierRunUseCase } from '@/features/frontier-run/application/cancel-frontier-run.usecase'
import { createStartFrontierRunUseCase } from '@/features/frontier-run/application/start-frontier-run.usecase'
import { createReserveBranchUseCase } from '@/features/frontier-run/application/reserve-branch.usecase'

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

function makeDeps() {
  const store = createMemoryRunEventStoreAdapter()
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return {
    runEventStore: store,
    clock: { nowIso: () => '2026-07-26T10:00:00.000Z' },
    logger: logger as unknown as Logger,
  }
}

const startInput = {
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

const reserveInput = {
  runId: 'r1',
  branchId: 'b1',
  kind: 'realize' as const,
  branchRole: 'required' as const,
  requiredByPolicy: true,
  contextRef: ref('ctx-1', 'frontier-context'),
  idempotencyKey: 'idem-b1',
  reservedCostUsd: 2,
  deadlineAt: '2026-08-01T00:00:00.000Z',
}

describe('cancelFrontierRun use-case', () => {
  it('enters cancelling rather than reporting cancelled while a branch is live', async () => {
    const deps = makeDeps()
    await createStartFrontierRunUseCase(deps)(startInput)
    await createReserveBranchUseCase(deps)(reserveInput)
    const projection = await createCancelFrontierRunUseCase(deps)({
      runId: 'r1',
    })
    expect(projection.state.kind).toBe('cancelling')
    expect(projection.ledger.reservedCostUsd).toBe(2)
  })

  it('is idempotent while already cancelling', async () => {
    const deps = makeDeps()
    await createStartFrontierRunUseCase(deps)(startInput)
    await createReserveBranchUseCase(deps)(reserveInput)
    const cancel = createCancelFrontierRunUseCase(deps)
    const first = await cancel({ runId: 'r1' })
    const second = await cancel({ runId: 'r1' })
    expect(second.revision).toBe(first.revision)
  })

  it('terminates a branch-free run immediately, because nothing has to drain', async () => {
    // §10.8:2234's "cannot report `cancelled` prematurely" governs a run WITH live branches.
    // §10.8:2206's table lists `queued -> cancelled` under "cancellation wins before a branch
    // starts", and the terminal guard passes trivially with no branches and an empty ledger.
    const deps = makeDeps()
    const started = await createStartFrontierRunUseCase(deps)(startInput)
    expect(started.state.kind).toBe('queued')

    const cancelled = await createCancelFrontierRunUseCase(deps)({
      runId: 'r1',
    })
    expect(cancelled.state).toMatchObject({
      kind: 'cancelled',
      reason: 'cancel-requested',
    })
  })

  it('is a no-op once the run is already terminal', async () => {
    const deps = makeDeps()
    await createStartFrontierRunUseCase(deps)(startInput)
    const cancel = createCancelFrontierRunUseCase(deps)
    const terminal = await cancel({ runId: 'r1' })
    const again = await cancel({ runId: 'r1' })
    expect(again.revision).toBe(terminal.revision)
    expect(again.state.kind).toBe('cancelled')
  })
})
