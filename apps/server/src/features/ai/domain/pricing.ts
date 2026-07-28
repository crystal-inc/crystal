import type { CandidateUsageV1 } from '@repo/api-contracts'
import type { ModelId, ProviderId, TokenUsage } from './ai.types'

/**
 * Per-model token pricing, in USD per MILLION tokens.
 *
 * Rates are per (provider, model) because a provider's models are priced
 * independently, and a model's price changes over its life — which is exactly
 * why this is CONFIGURATION, never a constant compiled into the server. See
 * `PINNED_MODEL_PRICES`.
 */
export interface ModelPrice {
  readonly inputUsdPerMillion: number
  readonly outputUsdPerMillion: number
}

/** `provider/model` → the rate pinned for that exact pair. */
export type ModelPriceTable = ReadonlyMap<string, ModelPrice>

export function modelPriceKey(provider: ProviderId, model: ModelId): string {
  return `${provider}/${model}`
}

/**
 * The pinned table ships EMPTY on purpose.
 *
 * §23.6:3918–3920 — "A run does not report `0.0000` when pricing or usage is
 * unknown; it reports `unknown`". A hardcoded rate table silently violates that
 * the moment a vendor changes a price: the server would keep reporting a
 * confident number computed from a stale constant, and nothing would catch it.
 * §25.1:4165–4167 makes the same point structurally — preflight must compare
 * MEASURED values against an independent signed anchor, so embedded constants
 * are not a trust source.
 *
 * So an unpriced model is not an error and not a zero: it is `costState:
 * 'unknown'`, which P2's ledger already holds in a reserve that only
 * reconciliation may drain. The operator supplies real rates through
 * `createModelPriceTable`, sourced from the signed anchor.
 */
export const PINNED_MODEL_PRICES: ModelPriceTable = new Map()

/** Build a price table from operator-supplied rates, rejecting nonsense up front. */
export function createModelPriceTable(
  entries: Iterable<
    readonly [provider: ProviderId, model: ModelId, price: ModelPrice]
  >,
): ModelPriceTable {
  const table = new Map<string, ModelPrice>()
  for (const [provider, model, price] of entries) {
    for (const [field, value] of [
      ['inputUsdPerMillion', price.inputUsdPerMillion],
      ['outputUsdPerMillion', price.outputUsdPerMillion],
    ] as const) {
      if (!Number.isFinite(value) || value < 0) {
        throw new RangeError(
          `price for ${provider}/${model}.${field} must be finite and non-negative, received ${value}`,
        )
      }
    }
    table.set(modelPriceKey(provider, model), price)
  }
  return table
}

const MICROS_PER_USD = 1_000_000

export interface PriceCompletionInput {
  readonly provider: ProviderId
  readonly model: ModelId
  /** Absent when the provider returned no usage block at all. */
  readonly usage: TokenUsage | undefined
  readonly branchIds: readonly string[]
  readonly latencyMs: number
  readonly prices?: ModelPriceTable
}

/**
 * Convert one completed provider call into the shared `CandidateUsageV1`.
 *
 * Returns `costState: 'unknown'` — never a zero — whenever the cost cannot be
 * PROVEN, which is any of:
 *   - the provider reported no usage block;
 *   - the (provider, model) pair has no pinned rate;
 *   - a reported token count is not a finite, non-negative number.
 *
 * The arithmetic runs in integer micro-USD for the same reason P2's ledger does:
 * the result feeds a pool that must reach exactly zero at a terminal state, and
 * float dollars do not reliably return to zero.
 */
export function priceCompletion(
  input: PriceCompletionInput,
): CandidateUsageV1 {
  const { usage } = input
  const branchIds = [...input.branchIds]
  const latencyMs = input.latencyMs

  const countable = (value: number | undefined): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : null

  const inputTokens = countable(usage?.promptTokens)
  const outputTokens = countable(usage?.completionTokens)

  const unknown = (): CandidateUsageV1 => ({
    branchIds,
    inputTokens,
    outputTokens,
    latencyMs,
    costState: 'unknown',
    settledCostUsd: null,
  })

  if (inputTokens === null || outputTokens === null) return unknown()

  const price = (input.prices ?? PINNED_MODEL_PRICES).get(
    modelPriceKey(input.provider, input.model),
  )
  if (!price) return unknown()

  // `tokens × (USD per MILLION tokens)` IS the cost in micro-USD: the 1e6 that
  // divides the token count and the 1e6 that converts dollars to micros cancel.
  // So the whole calculation stays in integers and never sees a dollar float.
  const costMicros = Math.round(
    inputTokens * price.inputUsdPerMillion +
      outputTokens * price.outputUsdPerMillion,
  )

  return {
    branchIds,
    inputTokens,
    outputTokens,
    latencyMs,
    costState: 'settled',
    settledCostUsd: costMicros / MICROS_PER_USD,
  }
}
