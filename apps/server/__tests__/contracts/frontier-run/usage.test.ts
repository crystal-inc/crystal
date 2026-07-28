import { describe, expect, it } from 'vitest'
import { CandidateUsageSchema } from '@/contracts/frontier-run/usage'

const base = {
  branchIds: ['b1'],
  inputTokens: 1200,
  outputTokens: 340,
  latencyMs: 850,
}

describe('CandidateUsageSchema', () => {
  it('carries a settled cost alongside the token breakdown', () => {
    const usage = { ...base, costState: 'settled', settledCostUsd: 0.42 }
    expect(CandidateUsageSchema.parse(usage)).toEqual(usage)
  })

  it('forces settledCostUsd null when the cost is unknown', () => {
    const usage = { ...base, costState: 'unknown', settledCostUsd: null }
    expect(CandidateUsageSchema.parse(usage)).toEqual(usage)
  })

  it('refuses to report a number for an unknown cost', () => {
    // §23.6:3918 — a run never reports a cost it cannot prove. The union has no
    // member pairing 'unknown' with a number, so this cannot be expressed.
    expect(() =>
      CandidateUsageSchema.parse({
        ...base,
        costState: 'unknown',
        settledCostUsd: 0,
      }),
    ).toThrow()
  })

  it('refuses a settled state with no cost', () => {
    expect(() =>
      CandidateUsageSchema.parse({
        ...base,
        costState: 'settled',
        settledCostUsd: null,
      }),
    ).toThrow()
  })

  it('accepts a priced total with no token breakdown', () => {
    const usage = {
      ...base,
      inputTokens: null,
      outputTokens: null,
      costState: 'settled',
      settledCostUsd: 0.1,
    }
    expect(CandidateUsageSchema.parse(usage)).toEqual(usage)
  })

  it('rejects an unknown field and a negative latency', () => {
    expect(() =>
      CandidateUsageSchema.parse({
        ...base,
        costState: 'settled',
        settledCostUsd: 1,
        extra: true,
      }),
    ).toThrow()
    expect(() =>
      CandidateUsageSchema.parse({
        ...base,
        latencyMs: -1,
        costState: 'settled',
        settledCostUsd: 1,
      }),
    ).toThrow()
  })
})
