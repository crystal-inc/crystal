import { describe, expect, it } from 'vitest'
import { FrontierRunProjectionSchema } from '@/contracts/frontier-run/projection'

const ref = (artifactId: string, kind: string) => ({
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId,
  kind,
  sha256: `sha256:${'e'.repeat(64)}`,
  byteLength: 2,
  expiresAt: '2026-08-01T00:00:00.000Z',
})

const projection = {
  schemaVersion: 1,
  runId: 'r1',
  revision: 0,
  eventHeadHash: `sha256:${'f'.repeat(64)}`,
  previousProjectionHash: null,
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  idempotencyKey: 'idem-run-1',
  taskRef: ref('task-1', 'frontier-task'),
  contextRevisionRefs: [ref('ctx-1', 'frontier-context')],
  activePortfolioContextRef: ref('ctx-1', 'frontier-context'),
  portfolioContextEpoch: 0,
  finalGenerationPathManifestHash: `sha256:${'1'.repeat(64)}`,
  policyHash: `sha256:${'2'.repeat(64)}`,
  state: { kind: 'queued', planRef: null },
  branches: [],
  candidateRefs: [],
  comparisonRefs: [],
  portfolioRecommendationRef: null,
  acceptanceDecisionRefs: [],
  ledger: {
    maxCostUsd: 5,
    reservedCostUsd: 0,
    settledCostUsd: 0,
    unknownCostReserveUsd: 0,
    deadlineAt: '2026-08-01T00:00:00.000Z',
  },
}

describe('FrontierRunProjectionSchema', () => {
  it('parses a freshly queued projection', () => {
    expect(FrontierRunProjectionSchema.parse(projection)).toEqual(projection)
  })

  it('pins schemaVersion to 1', () => {
    expect(() =>
      FrontierRunProjectionSchema.parse({ ...projection, schemaVersion: 2 }),
    ).toThrow()
  })

  it('rejects a negative revision', () => {
    expect(() =>
      FrontierRunProjectionSchema.parse({ ...projection, revision: -1 }),
    ).toThrow()
  })

  it('rejects an unknown field', () => {
    expect(() =>
      FrontierRunProjectionSchema.parse({ ...projection, extra: true }),
    ).toThrow()
  })

  it('rejects a taskRef whose kind is not frontier-task', () => {
    expect(() =>
      FrontierRunProjectionSchema.parse({
        ...projection,
        taskRef: ref('task-1', 'frontier-plan'),
      }),
    ).toThrow()
  })
})
