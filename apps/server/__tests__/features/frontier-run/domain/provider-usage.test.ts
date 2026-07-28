import { describe, expect, it } from 'vitest'
import { CandidateUsageSchema } from '@/contracts/frontier-run'
import { toCandidateUsage } from '@/features/frontier-run/domain/provider-usage'

describe('toCandidateUsage', () => {
  it('widens a settled priced usage', () => {
    const result = toCandidateUsage(
      { costState: 'settled', costUsd: 1.25, inputTokens: 10, outputTokens: 20 },
      ['b1'],
      500,
    )
    expect(result).toEqual({
      branchIds: ['b1'],
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 500,
      costState: 'settled',
      settledCostUsd: 1.25,
    })
    expect(() => CandidateUsageSchema.parse(result)).not.toThrow()
  })

  it('carries an unknown cost through as null', () => {
    const result = toCandidateUsage(
      { costState: 'unknown', costUsd: null, inputTokens: null, outputTokens: null },
      [],
      0,
    )
    expect(result).toMatchObject({ costState: 'unknown', settledCostUsd: null })
    expect(() => CandidateUsageSchema.parse(result)).not.toThrow()
  })
})
