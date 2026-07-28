import { fc, it } from '@fast-check/vitest'
import { describe, expect } from 'vitest'
import { CandidateUsageSchema } from '@repo/api-contracts'
import type { ModelId, ProviderId } from '@/features/ai/domain/ai.types'
import {
  createModelPriceTable,
  priceCompletion,
} from '@/features/ai/domain/pricing'

const provider = 'moonshot' as ProviderId
const pricedModel = 'priced' as ModelId
const unpricedModel = 'unpriced' as ModelId

const prices = createModelPriceTable([
  [provider, pricedModel, { inputUsdPerMillion: 3, outputUsdPerMillion: 15 }],
])

const tokenArb = fc.integer({ min: 0, max: 5_000_000 })
const maybeTokenArb = fc.oneof(
  tokenArb,
  fc.constant(Number.NaN),
  fc.constant(-1),
  fc.constant(Number.POSITIVE_INFINITY),
)

describe('pricing invariants', () => {
  it.prop([
    fc.oneof(fc.constant(pricedModel), fc.constant(unpricedModel)),
    fc.option(fc.record({ promptTokens: maybeTokenArb, completionTokens: maybeTokenArb }), {
      nil: undefined,
    }),
    fc.integer({ min: 0, max: 60_000 }),
  ])(
    'an unknown cost is never a number, and a settled cost is never null',
    (model, usage, latencyMs) => {
      const result = priceCompletion({
        provider,
        model,
        usage: usage
          ? { ...usage, totalTokens: 0 }
          : undefined,
        branchIds: ['b1'],
        latencyMs,
        prices,
      })

      // §23.6:3918 — the two states are exclusive by construction, at the source.
      if (result.costState === 'unknown') {
        expect(result.settledCostUsd).toBeNull()
      } else {
        expect(typeof result.settledCostUsd).toBe('number')
        expect(Number.isFinite(result.settledCostUsd)).toBe(true)
        expect(result.settledCostUsd).toBeGreaterThanOrEqual(0)
      }

      // Whatever the inputs, the output is a valid shared contract value.
      expect(() => CandidateUsageSchema.parse(result)).not.toThrow()
    },
  )

  it.prop([tokenArb, tokenArb])(
    'an unpriced model is unknown no matter how well-formed the usage is',
    (promptTokens, completionTokens) => {
      const result = priceCompletion({
        provider,
        model: unpricedModel,
        usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
        branchIds: [],
        latencyMs: 0,
        prices,
      })
      expect(result.costState).toBe('unknown')
      expect(result.settledCostUsd).toBeNull()
    },
  )

  it.prop([tokenArb, tokenArb])(
    'a settled cost is monotonic in token count',
    (promptTokens, completionTokens) => {
      const at = (p: number, c: number) =>
        priceCompletion({
          provider,
          model: pricedModel,
          usage: { promptTokens: p, completionTokens: c, totalTokens: p + c },
          branchIds: [],
          latencyMs: 0,
          prices,
        }).settledCostUsd as number

      expect(at(promptTokens, completionTokens)).toBeGreaterThanOrEqual(
        at(promptTokens, 0),
      )
      expect(at(promptTokens + 1, completionTokens)).toBeGreaterThanOrEqual(
        at(promptTokens, completionTokens),
      )
    },
  )
})
