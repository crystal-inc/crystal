import { describe, expect, it } from 'vitest'
import { CandidateUsageSchema } from '@repo/api-contracts'
import type { ModelId, ProviderId } from '@/features/ai/domain/ai.types'
import {
  PINNED_MODEL_PRICES,
  createModelPriceTable,
  priceCompletion,
} from '@/features/ai/domain/pricing'

const provider = 'moonshot' as ProviderId
const model = 'kimi-k2.5' as ModelId

const prices = createModelPriceTable([
  [provider, model, { inputUsdPerMillion: 2, outputUsdPerMillion: 10 }],
])

const base = {
  provider,
  model,
  branchIds: ['b1'],
  latencyMs: 1234,
}

describe('priceCompletion', () => {
  it('prices a completion from the pinned rate', () => {
    const usage = priceCompletion({
      ...base,
      usage: { promptTokens: 1_000_000, completionTokens: 500_000, totalTokens: 1_500_000 },
      prices,
    })
    // 1M input @ $2/M + 0.5M output @ $10/M = $2 + $5 = $7
    expect(usage).toMatchObject({ costState: 'settled', settledCostUsd: 7 })
  })

  it('stays exact for small token counts', () => {
    const usage = priceCompletion({
      ...base,
      usage: { promptTokens: 1_500, completionTokens: 700, totalTokens: 2_200 },
      prices,
    })
    // 1500*2 + 700*10 = 10_000 micro-USD = $0.01
    expect(usage).toMatchObject({ costState: 'settled', settledCostUsd: 0.01 })
  })

  it('reports unknown — not zero — when the model has no pinned rate', () => {
    const usage = priceCompletion({
      ...base,
      model: 'kimi-unpriced' as ModelId,
      usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
      prices,
    })
    expect(usage).toMatchObject({ costState: 'unknown', settledCostUsd: null })
    // The token counts are still reported — only the COST is unproven.
    expect(usage.inputTokens).toBe(10)
  })

  it('reports unknown when the provider returned no usage block', () => {
    const usage = priceCompletion({ ...base, usage: undefined, prices })
    expect(usage).toMatchObject({
      costState: 'unknown',
      settledCostUsd: null,
      inputTokens: null,
      outputTokens: null,
    })
  })

  it('reports unknown for a non-finite or negative token count', () => {
    for (const promptTokens of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      const usage = priceCompletion({
        ...base,
        usage: { promptTokens, completionTokens: 5, totalTokens: 5 },
        prices,
      })
      expect(usage.costState).toBe('unknown')
    }
  })

  it('ships with an EMPTY pinned table, so an unconfigured server can never invent a price', () => {
    expect(PINNED_MODEL_PRICES.size).toBe(0)
    const usage = priceCompletion({
      ...base,
      usage: { promptTokens: 1000, completionTokens: 1000, totalTokens: 2000 },
    })
    expect(usage).toMatchObject({ costState: 'unknown', settledCostUsd: null })
  })

  it('always emits a value the shared contract accepts', () => {
    for (const input of [
      { ...base, usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 }, prices },
      { ...base, usage: undefined, prices },
    ]) {
      expect(() =>
        CandidateUsageSchema.parse(priceCompletion(input)),
      ).not.toThrow()
    }
  })

  it('rejects a nonsensical rate at table construction', () => {
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      expect(() =>
        createModelPriceTable([
          [provider, model, { inputUsdPerMillion: bad, outputUsdPerMillion: 1 }],
        ]),
      ).toThrow(/finite and non-negative/i)
    }
  })
})
