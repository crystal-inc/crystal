import { describe, expect, it } from 'vitest'
import { FrontierPaidBranchSchema } from '@/contracts/frontier-run/paid-branch'
import { FrontierRunLedgerSchema } from '@/contracts/frontier-run/ledger'

const contextRef = {
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId: 'ctx-1',
  kind: 'frontier-context',
  sha256: `sha256:${'c'.repeat(64)}`,
  byteLength: 8,
  expiresAt: '2026-08-01T00:00:00.000Z',
}

const base = {
  branchId: 'b1',
  portfolioContextEpoch: 0,
  finalGenerationPathManifestHash: `sha256:${'d'.repeat(64)}`,
  kind: 'realize',
  branchRole: 'required',
  requiredByPolicy: true,
  contextRef,
  idempotencyKey: 'idem-1',
  reservedCostUsd: 0.5,
  deadlineAt: '2026-08-01T00:00:00.000Z',
  artifactRefs: [],
}

describe('FrontierPaidBranchSchema', () => {
  it('forces settledCostUsd null while reserved or running', () => {
    expect(
      FrontierPaidBranchSchema.parse({
        ...base,
        state: 'running',
        settledCostUsd: null,
        outcome: null,
      }).state,
    ).toBe('running')
    expect(() =>
      FrontierPaidBranchSchema.parse({
        ...base,
        state: 'running',
        settledCostUsd: 0.5,
        outcome: null,
      }),
    ).toThrow()
  })

  it('requires a known settled cost on every known-terminal branch', () => {
    expect(() =>
      FrontierPaidBranchSchema.parse({
        ...base,
        state: 'succeeded',
        settledCostUsd: null,
        outcome: { kind: 'success' },
      }),
    ).toThrow()
  })

  it('keeps settledCostUsd null on outcome-unknown and carries the provider request id', () => {
    const parsed = FrontierPaidBranchSchema.parse({
      ...base,
      state: 'outcome-unknown',
      settledCostUsd: null,
      outcome: {
        kind: 'unknown-provider-side-effect',
        providerRequestId: 'req-7',
      },
    })
    expect(parsed).toMatchObject({
      state: 'outcome-unknown',
      settledCostUsd: null,
    })
  })

  it('requires a typed reason on a known failure', () => {
    expect(() =>
      FrontierPaidBranchSchema.parse({
        ...base,
        state: 'failed',
        settledCostUsd: 0.1,
        outcome: { kind: 'known-failure' },
      }),
    ).toThrow()
  })
})

describe('FrontierRunLedgerSchema', () => {
  it('accepts a zeroed ledger', () => {
    const ledger = {
      maxCostUsd: 5,
      reservedCostUsd: 0,
      settledCostUsd: 0,
      unknownCostReserveUsd: 0,
      deadlineAt: '2026-08-01T00:00:00.000Z',
    }
    expect(FrontierRunLedgerSchema.parse(ledger)).toEqual(ledger)
  })

  it('rejects a negative reservation', () => {
    expect(() =>
      FrontierRunLedgerSchema.parse({
        maxCostUsd: 5,
        reservedCostUsd: -1,
        settledCostUsd: 0,
        unknownCostReserveUsd: 0,
        deadlineAt: '2026-08-01T00:00:00.000Z',
      }),
    ).toThrow()
  })
})
