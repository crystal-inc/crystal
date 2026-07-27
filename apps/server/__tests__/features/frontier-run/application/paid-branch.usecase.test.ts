import { describe, expect, it, vi } from 'vitest'
import type { Logger } from 'pino'
import { createMemoryRunEventStoreAdapter } from '@/features/frontier-run/adapters/outbound/memory-run-event-store.adapter'
import {
  CostBudgetExceededError,
  UnknownOutcomeUnresolvedError,
} from '@/features/frontier-run/domain/frontier-run.errors'
import { createStartFrontierRunUseCase } from '@/features/frontier-run/application/start-frontier-run.usecase'
import { createReserveBranchUseCase } from '@/features/frontier-run/application/reserve-branch.usecase'
import { createSettleBranchUseCase } from '@/features/frontier-run/application/settle-branch.usecase'
import { createReportUnknownOutcomeUseCase } from '@/features/frontier-run/application/report-unknown-outcome.usecase'
import { createReconcileBranchUseCase } from '@/features/frontier-run/application/reconcile-branch.usecase'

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
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return {
    logger,
    deps: {
      runEventStore: createMemoryRunEventStoreAdapter(),
      clock: { nowIso: () => '2026-07-26T10:00:00.000Z' },
      logger: logger as unknown as Logger,
    },
  }
}

async function startedRun(
  deps: ReturnType<typeof makeDeps>['deps'],
  maxCostUsd = 5,
) {
  await createStartFrontierRunUseCase(deps)({
    runId: 'r1',
    tenantId: 't1',
    workspaceId: 'w1',
    ownerId: 'o1',
    idempotencyKey: 'idem-run-1',
    taskRef: ref('task-1', 'frontier-task'),
    contextRef: ref('ctx-1', 'frontier-context'),
    finalGenerationPathManifestHash: 'manifest',
    policyHash: 'policy',
    maxCostUsd,
    deadlineAt: '2026-08-01T00:00:00.000Z',
  })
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

describe('paid-branch use-cases', () => {
  it('reserves worst-case cost before the branch runs', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    const projection = await createReserveBranchUseCase(deps)(reserveInput)
    expect(projection.ledger.reservedCostUsd).toBe(2)
    expect(projection.branches[0]).toMatchObject({
      branchId: 'b1',
      state: 'reserved',
    })
    expect(projection.branches[0]!.portfolioContextEpoch).toBe(
      projection.portfolioContextEpoch,
    )
  })

  it('refuses a reservation that would exceed the run budget', async () => {
    const { deps } = makeDeps()
    await startedRun(deps, 1)
    await expect(
      createReserveBranchUseCase(deps)(reserveInput),
    ).rejects.toThrow(CostBudgetExceededError)
  })

  it('is idempotent on the branch idempotency key', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    const reserve = createReserveBranchUseCase(deps)
    const first = await reserve(reserveInput)
    const second = await reserve(reserveInput)
    expect(second.revision).toBe(first.revision)
    expect(second.branches).toHaveLength(1)
    expect(second.ledger.reservedCostUsd).toBe(2)
  })

  it('settles a successful branch and releases the reservation', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    await createReserveBranchUseCase(deps)(reserveInput)
    const projection = await createSettleBranchUseCase(deps)({
      runId: 'r1',
      branchId: 'b1',
      outcome: { kind: 'success' },
      usage: { costState: 'settled', settledCostUsd: 1.1 },
      artifactRefs: [],
    })
    expect(projection.ledger.reservedCostUsd).toBe(0)
    expect(projection.ledger.settledCostUsd).toBe(1.1)
    expect(projection.branches[0]).toMatchObject({
      state: 'succeeded',
      settledCostUsd: 1.1,
    })
  })

  it('routes an unknown-cost settlement to the unknown pool, never to zero', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    await createReserveBranchUseCase(deps)(reserveInput)
    const projection = await createSettleBranchUseCase(deps)({
      runId: 'r1',
      branchId: 'b1',
      outcome: { kind: 'success' },
      usage: { costState: 'unknown', settledCostUsd: null },
      artifactRefs: [],
    })
    expect(projection.ledger.settledCostUsd).toBe(0)
    expect(projection.ledger.unknownCostReserveUsd).toBe(2)
    expect(projection.branches[0]!.state).toBe('outcome-unknown')
    expect(projection.state.kind).toBe('outcome-unknown')
  })

  it('reports an explicit provider-boundary unknown outcome', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    await createReserveBranchUseCase(deps)(reserveInput)
    const projection = await createReportUnknownOutcomeUseCase(deps)({
      runId: 'r1',
      branchId: 'b1',
      providerRequestId: 'req-9',
    })
    expect(projection.ledger.unknownCostReserveUsd).toBe(2)
    expect(projection.state).toMatchObject({
      kind: 'outcome-unknown',
      branchIds: ['b1'],
    })
  })

  it('refuses to settle a branch that is already outcome-unknown', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    await createReserveBranchUseCase(deps)(reserveInput)
    await createReportUnknownOutcomeUseCase(deps)({
      runId: 'r1',
      branchId: 'b1',
      providerRequestId: null,
    })
    await expect(
      createSettleBranchUseCase(deps)({
        runId: 'r1',
        branchId: 'b1',
        outcome: { kind: 'success' },
        usage: { costState: 'settled', settledCostUsd: 1 },
        artifactRefs: [],
      }),
    ).rejects.toThrow(UnknownOutcomeUnresolvedError)
  })

  it('reconciles an unknown branch and drains the unknown pool', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    await createReserveBranchUseCase(deps)(reserveInput)
    await createReportUnknownOutcomeUseCase(deps)({
      runId: 'r1',
      branchId: 'b1',
      providerRequestId: 'req-9',
    })
    const projection = await createReconcileBranchUseCase(deps)({
      runId: 'r1',
      branchId: 'b1',
      settledCostUsd: 0.8,
      resolution: { kind: 'success' },
    })
    expect(projection.ledger.unknownCostReserveUsd).toBe(0)
    expect(projection.ledger.settledCostUsd).toBe(0.8)
    expect(projection.branches[0]!.state).toBe('succeeded')
  })

  it('refuses to reconcile a branch that is not outcome-unknown', async () => {
    const { deps } = makeDeps()
    await startedRun(deps)
    await createReserveBranchUseCase(deps)(reserveInput)
    await expect(
      createReconcileBranchUseCase(deps)({
        runId: 'r1',
        branchId: 'b1',
        settledCostUsd: 0.8,
        resolution: { kind: 'success' },
      }),
    ).rejects.toThrow(/outcome-unknown/i)
  })
})
