import { describe, expect, it } from 'vitest'
import {
  FRONTIER_OUTCOME_REASONS,
  FrontierRunStateSchema,
} from '@/contracts/frontier-run/run-state'

const planRef = {
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId: 'plan-1',
  kind: 'frontier-plan',
  sha256: `sha256:${'b'.repeat(64)}`,
  byteLength: 4,
  expiresAt: '2026-08-01T00:00:00.000Z',
}
const decisionRef = {
  ...planRef,
  artifactId: 'dec-1',
  kind: 'portfolio-decision',
}

describe('FrontierRunStateSchema', () => {
  it('declares all 20 outcome reasons from the spec', () => {
    expect(FRONTIER_OUTCOME_REASONS).toHaveLength(20)
    expect(new Set(FRONTIER_OUTCOME_REASONS).size).toBe(
      FRONTIER_OUTCOME_REASONS.length,
    )
    expect(FRONTIER_OUTCOME_REASONS).toContain('active-project-stale')
  })

  it('parses queued with a null planRef', () => {
    expect(
      FrontierRunStateSchema.parse({ kind: 'queued', planRef: null }).kind,
    ).toBe('queued')
  })

  it('rejects queued with a non-null planRef', () => {
    expect(() =>
      FrontierRunStateSchema.parse({ kind: 'queued', planRef }),
    ).toThrow()
  })

  it('requires a non-null planRef and decisionRef on succeeded', () => {
    expect(
      FrontierRunStateSchema.parse({ kind: 'succeeded', planRef, decisionRef })
        .kind,
    ).toBe('succeeded')
    expect(() =>
      FrontierRunStateSchema.parse({
        kind: 'succeeded',
        planRef: null,
        decisionRef,
      }),
    ).toThrow()
  })

  it('requires a reason on partial, failed and cancelled', () => {
    expect(() =>
      FrontierRunStateSchema.parse({ kind: 'failed', planRef: null }),
    ).toThrow()
    expect(
      FrontierRunStateSchema.parse({
        kind: 'failed',
        planRef: null,
        reason: 'internal-error',
      }).kind,
    ).toBe('failed')
  })

  it('carries the unresolved branch ids on outcome-unknown', () => {
    const parsed = FrontierRunStateSchema.parse({
      kind: 'outcome-unknown',
      planRef: null,
      branchIds: ['b1', 'b2'],
    })
    expect(parsed).toMatchObject({
      kind: 'outcome-unknown',
      branchIds: ['b1', 'b2'],
    })
  })
})
