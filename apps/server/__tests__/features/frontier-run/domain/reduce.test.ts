import { describe, expect, it } from 'vitest'
import { TerminalStateNotAllowedError } from '@/features/frontier-run/domain/frontier-run.errors'
import type { FrontierRunEventV1 } from '@/features/frontier-run/domain/events'
import { hashEventChain } from '@/features/frontier-run/domain/events'
import { reduceFrontierRun } from '@/features/frontier-run/domain/reduce'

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

const reserved: FrontierRunEventV1 = {
  type: 'branch-reserved',
  at: '2026-07-26T10:00:01.000Z',
  runId: 'r1',
  branchId: 'b1',
  branch: {
    branchId: 'b1',
    portfolioContextEpoch: 0,
    finalGenerationPathManifestHash: 'manifest',
    kind: 'realize',
    branchRole: 'required',
    requiredByPolicy: true,
    contextRef: ref('ctx-1', 'frontier-context'),
    idempotencyKey: 'idem-b1',
    reservedCostUsd: 2,
    deadlineAt: '2026-08-01T00:00:00.000Z',
    artifactRefs: [],
    state: 'reserved',
    settledCostUsd: null,
    outcome: null,
  },
}

const branchStarted: FrontierRunEventV1 = {
  type: 'branch-started',
  at: '2026-07-26T10:00:02.000Z',
  runId: 'r1',
  branchId: 'b1',
}

describe('reduceFrontierRun', () => {
  it('folds run-started into a queued projection', () => {
    const p = reduceFrontierRun([started])
    expect(p.state.kind).toBe('queued')
    expect(p.revision).toBe(1)
    expect(p.eventHeadHash).toBe(hashEventChain([started]))
    expect(p.ledger).toMatchObject({
      maxCostUsd: 5,
      reservedCostUsd: 0,
      settledCostUsd: 0,
    })
    expect(p.portfolioContextEpoch).toBe(0)
    expect(p.contextRevisionRefs).toHaveLength(1)
  })

  it('throws when the first event is not run-started', () => {
    expect(() => reduceFrontierRun([branchStarted])).toThrow(/run-started/i)
  })

  it('holds the reservation and moves to running when a branch starts', () => {
    const p = reduceFrontierRun([started, reserved, branchStarted])
    expect(p.ledger.reservedCostUsd).toBe(2)
    expect(p.state.kind).toBe('running')
    expect(p.branches[0]).toMatchObject({
      branchId: 'b1',
      state: 'running',
      settledCostUsd: null,
    })
  })

  it('settles the ledger when a branch succeeds', () => {
    const succeeded: FrontierRunEventV1 = {
      type: 'branch-succeeded',
      at: '2026-07-26T10:00:03.000Z',
      runId: 'r1',
      branchId: 'b1',
      settledCostUsd: 1.25,
      artifactRefs: [],
    }
    const p = reduceFrontierRun([started, reserved, branchStarted, succeeded])
    expect(p.ledger.reservedCostUsd).toBe(0)
    expect(p.ledger.settledCostUsd).toBe(1.25)
    expect(p.branches[0]).toMatchObject({
      state: 'succeeded',
      settledCostUsd: 1.25,
    })
  })

  it('keeps the reservation and flips the run when an outcome is unknown', () => {
    const unknown: FrontierRunEventV1 = {
      type: 'branch-outcome-unknown',
      at: '2026-07-26T10:00:03.000Z',
      runId: 'r1',
      branchId: 'b1',
      providerRequestId: 'req-7',
    }
    const p = reduceFrontierRun([started, reserved, branchStarted, unknown])
    expect(p.ledger.reservedCostUsd).toBe(0)
    expect(p.ledger.unknownCostReserveUsd).toBe(2)
    expect(p.state).toMatchObject({
      kind: 'outcome-unknown',
      branchIds: ['b1'],
    })
  })

  it('only reconciliation drains the unknown pool', () => {
    const unknown: FrontierRunEventV1 = {
      type: 'branch-outcome-unknown',
      at: '2026-07-26T10:00:03.000Z',
      runId: 'r1',
      branchId: 'b1',
      providerRequestId: 'req-7',
    }
    const reconciled: FrontierRunEventV1 = {
      type: 'branch-reconciled',
      at: '2026-07-26T10:00:09.000Z',
      runId: 'r1',
      branchId: 'b1',
      settledCostUsd: 0.75,
      resolution: { kind: 'success' },
    }
    const p = reduceFrontierRun([
      started,
      reserved,
      branchStarted,
      unknown,
      reconciled,
    ])
    expect(p.ledger.unknownCostReserveUsd).toBe(0)
    expect(p.ledger.settledCostUsd).toBe(0.75)
    expect(p.branches[0]).toMatchObject({
      state: 'succeeded',
      settledCostUsd: 0.75,
    })
    expect(p.state.kind).toBe('running')
  })

  it('refuses to terminate while a branch is unresolved', () => {
    const unknown: FrontierRunEventV1 = {
      type: 'branch-outcome-unknown',
      at: '2026-07-26T10:00:03.000Z',
      runId: 'r1',
      branchId: 'b1',
      providerRequestId: null,
    }
    const terminate: FrontierRunEventV1 = {
      type: 'run-terminated',
      at: '2026-07-26T10:00:10.000Z',
      runId: 'r1',
      outcome: { kind: 'failed', reason: 'internal-error' },
    }
    expect(() =>
      reduceFrontierRun([started, reserved, branchStarted, unknown, terminate]),
    ).toThrow(TerminalStateNotAllowedError)
  })

  it('terminates immediately when cancellation arrives before any branch', () => {
    // §10.8:2206 — from `queued` "cancellation wins before a branch starts". There is nothing to
    // drain, and `cancelling` is not reachable from `queued` in the §10.8:2204-2211 table, so the
    // request IS the terminal outcome.
    const cancel: FrontierRunEventV1 = {
      type: 'cancellation-requested',
      at: '2026-07-26T10:00:05.000Z',
      runId: 'r1',
    }
    const p = reduceFrontierRun([started, cancel])
    expect(p.state).toMatchObject({
      kind: 'cancelled',
      reason: 'cancel-requested',
    })
  })

  it('drains through cancelling once money is reserved', () => {
    const cancel: FrontierRunEventV1 = {
      type: 'cancellation-requested',
      at: '2026-07-26T10:00:05.000Z',
      runId: 'r1',
    }
    const p = reduceFrontierRun([started, reserved, cancel])
    expect(p.state.kind).toBe('cancelling')
    // The reservation survives the request — only a branch outcome may release it.
    expect(p.ledger.reservedCostUsd).toBe(2)
  })

  it('treats a repeated cancellation request as a no-op', () => {
    const cancel: FrontierRunEventV1 = {
      type: 'cancellation-requested',
      at: '2026-07-26T10:00:05.000Z',
      runId: 'r1',
    }
    const once = reduceFrontierRun([started, reserved, cancel])
    const twice = reduceFrontierRun([started, reserved, cancel, cancel])
    expect(twice.state).toEqual(once.state)
  })

  it('advances the portfolio epoch without rewriting prior revisions', () => {
    const advance: FrontierRunEventV1 = {
      type: 'context-epoch-advanced',
      at: '2026-07-26T10:00:05.000Z',
      runId: 'r1',
      contextRef: ref('ctx-2', 'frontier-context'),
    }
    const p = reduceFrontierRun([started, advance])
    expect(p.portfolioContextEpoch).toBe(1)
    expect(p.contextRevisionRefs).toHaveLength(2)
    expect(p.activePortfolioContextRef.artifactId).toBe('ctx-2')
  })

  it('records acceptance after a terminal state without changing it', () => {
    const plan: FrontierRunEventV1 = {
      type: 'plan-durably-succeeded',
      at: '2026-07-26T10:00:04.000Z',
      runId: 'r1',
      planRef: ref('plan-1', 'frontier-plan'),
    }
    const recommended: FrontierRunEventV1 = {
      type: 'portfolio-recommended',
      at: '2026-07-26T10:00:06.000Z',
      runId: 'r1',
      decisionRef: ref('dec-1', 'portfolio-decision'),
      candidateRefs: [],
      comparisonRefs: [],
    }
    const terminate: FrontierRunEventV1 = {
      type: 'run-terminated',
      at: '2026-07-26T10:00:07.000Z',
      runId: 'r1',
      outcome: { kind: 'succeeded' },
    }
    const accepted: FrontierRunEventV1 = {
      type: 'acceptance-recorded',
      at: '2026-07-26T10:00:08.000Z',
      runId: 'r1',
      decisionRef: ref('dec-1', 'portfolio-decision'),
    }
    const p = reduceFrontierRun([
      started,
      plan,
      recommended,
      terminate,
      accepted,
    ])
    expect(p.state.kind).toBe('succeeded')
    expect(p.acceptanceDecisionRefs).toHaveLength(1)
    expect(p.revision).toBe(5)
  })
})
