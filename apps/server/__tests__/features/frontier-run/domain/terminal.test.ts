import { describe, expect, it } from 'vitest'
import type {
  FrontierPaidBranchV1,
  FrontierRunProjectionV1,
} from '@/contracts/frontier-run'
import { TerminalStateNotAllowedError } from '@/features/frontier-run/domain/frontier-run.errors'
import {
  assertAggregateTerminalAllowed,
  hasUnresolvedRequiredBranch,
  unresolvedBranchIds,
} from '@/features/frontier-run/domain/terminal'

const contextRef = {
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId: 'ctx-1',
  kind: 'frontier-context' as const,
  sha256: `sha256:${'c'.repeat(64)}`,
  byteLength: 8,
  expiresAt: '2026-08-01T00:00:00.000Z',
}

function branch(
  overrides: Partial<FrontierPaidBranchV1> = {},
): FrontierPaidBranchV1 {
  return {
    branchId: 'b1',
    portfolioContextEpoch: 0,
    finalGenerationPathManifestHash: 'manifest',
    kind: 'realize',
    branchRole: 'required',
    requiredByPolicy: true,
    contextRef,
    idempotencyKey: 'idem-1',
    reservedCostUsd: 0,
    deadlineAt: '2026-08-01T00:00:00.000Z',
    artifactRefs: [],
    state: 'succeeded',
    settledCostUsd: 1,
    outcome: { kind: 'success' },
    ...overrides,
  } as FrontierPaidBranchV1
}

function projection(
  overrides: Partial<FrontierRunProjectionV1> = {},
): FrontierRunProjectionV1 {
  return {
    schemaVersion: 1,
    runId: 'r1',
    revision: 3,
    eventHeadHash: 'head',
    previousProjectionHash: null,
    tenantId: 't1',
    workspaceId: 'w1',
    ownerId: 'o1',
    idempotencyKey: 'idem-run-1',
    taskRef: { ...contextRef, artifactId: 'task-1', kind: 'frontier-task' },
    contextRevisionRefs: [contextRef],
    activePortfolioContextRef: contextRef,
    portfolioContextEpoch: 0,
    finalGenerationPathManifestHash: 'manifest',
    policyHash: 'policy',
    state: { kind: 'running', planRef: null },
    branches: [],
    candidateRefs: [],
    comparisonRefs: [],
    portfolioRecommendationRef: null,
    acceptanceDecisionRefs: [],
    ledger: {
      maxCostUsd: 5,
      reservedCostUsd: 0,
      settledCostUsd: 1,
      unknownCostReserveUsd: 0,
      deadlineAt: '2026-08-01T00:00:00.000Z',
    },
    ...overrides,
  } as FrontierRunProjectionV1
}

describe('aggregate terminal guard', () => {
  it('allows a terminal state when every branch is known-terminal and both pools are drained', () => {
    expect(() =>
      assertAggregateTerminalAllowed(
        projection({ branches: [branch()] }),
        'succeeded',
      ),
    ).not.toThrow()
  })

  it('refuses while a branch is still running', () => {
    const p = projection({
      branches: [branch({ state: 'running', settledCostUsd: null, outcome: null })],
    })
    expect(() => assertAggregateTerminalAllowed(p, 'failed')).toThrow(
      TerminalStateNotAllowedError,
    )
  })

  it('refuses while a branch is outcome-unknown', () => {
    const p = projection({
      branches: [
        branch({
          state: 'outcome-unknown',
          settledCostUsd: null,
          outcome: {
            kind: 'unknown-provider-side-effect',
            providerRequestId: 'req-1',
          },
        }),
      ],
    })
    expect(() => assertAggregateTerminalAllowed(p, 'cancelled')).toThrow(
      /outcome-unknown/i,
    )
  })

  it('refuses while the reserved pool is non-zero', () => {
    const p = projection({
      branches: [branch()],
      ledger: {
        maxCostUsd: 5,
        reservedCostUsd: 0.25,
        settledCostUsd: 1,
        unknownCostReserveUsd: 0,
        deadlineAt: '2026-08-01T00:00:00.000Z',
      },
    })
    expect(() => assertAggregateTerminalAllowed(p, 'succeeded')).toThrow(
      /reserved/i,
    )
  })

  it('refuses while the unknown reserve is non-zero', () => {
    const p = projection({
      branches: [branch()],
      ledger: {
        maxCostUsd: 5,
        reservedCostUsd: 0,
        settledCostUsd: 1,
        unknownCostReserveUsd: 0.5,
        deadlineAt: '2026-08-01T00:00:00.000Z',
      },
    })
    expect(() => assertAggregateTerminalAllowed(p, 'partial')).toThrow(
      /unknown/i,
    )
  })

  it('lists the unresolved branch ids', () => {
    const p = projection({
      branches: [
        branch({ branchId: 'ok' }),
        branch({
          branchId: 'live',
          state: 'running',
          settledCostUsd: null,
          outcome: null,
        }),
        branch({
          branchId: 'ghost',
          state: 'outcome-unknown',
          settledCostUsd: null,
          outcome: {
            kind: 'unknown-provider-side-effect',
            providerRequestId: null,
          },
        }),
      ],
    })
    expect([...unresolvedBranchIds(p)].sort()).toEqual(['ghost', 'live'])
  })

  it('detects an unresolved REQUIRED branch in the active epoch only', () => {
    const unknownOutcome = {
      state: 'outcome-unknown' as const,
      settledCostUsd: null,
      outcome: {
        kind: 'unknown-provider-side-effect' as const,
        providerRequestId: null,
      },
    }
    const currentEpoch = projection({
      branches: [
        branch({ branchId: 'req', requiredByPolicy: true, ...unknownOutcome }),
      ],
    })
    expect(hasUnresolvedRequiredBranch(currentEpoch)).toBe(true)

    const supersededEpoch = projection({
      portfolioContextEpoch: 1,
      branches: [
        branch({
          branchId: 'old',
          requiredByPolicy: true,
          portfolioContextEpoch: 0,
          ...unknownOutcome,
        }),
      ],
    })
    expect(hasUnresolvedRequiredBranch(supersededEpoch)).toBe(false)
  })
})
