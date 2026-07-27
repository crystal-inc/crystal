/**
 * Ledger arithmetic in integer micro-USD.
 *
 * The wire contract carries USD as `number` (§10.8:2169–2175), but §10.8:2231–2232 requires
 * `ledger.reservedCostUsd === 0` and `ledger.unknownCostReserveUsd === 0` EXACTLY at every terminal
 * state. Repeatedly adding and subtracting dollar floats does not reliably return to exactly zero,
 * so every reservation, settlement and release is computed on integers here and converted back only
 * at the contract boundary.
 */
export type MicroUsd = number

const MICROS_PER_USD = 1_000_000

export function usdToMicros(usd: number): MicroUsd {
  if (!Number.isFinite(usd))
    throw new RangeError(`expected a finite USD amount, received ${usd}`)
  if (usd < 0)
    throw new RangeError(`expected a non-negative USD amount, received ${usd}`)
  return Math.round(usd * MICROS_PER_USD)
}

export function microsToUsd(micros: MicroUsd): number {
  return micros / MICROS_PER_USD
}

export function addMicros(a: MicroUsd, b: MicroUsd): MicroUsd {
  return a + b
}

/** Subtraction is checked: a pool can never go negative, so an unbalanced release is a bug, not a rounding artefact. */
export function subMicros(a: MicroUsd, b: MicroUsd): MicroUsd {
  const result = a - b
  if (result < 0)
    throw new RangeError(
      `subtraction would take the pool below zero: ${a} - ${b}`,
    )
  return result
}
