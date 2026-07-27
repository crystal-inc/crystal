import { describe, expect, it } from 'vitest'
import {
  addMicros,
  microsToUsd,
  subMicros,
  usdToMicros,
} from '@/features/frontier-run/domain/money'

describe('micro-USD arithmetic', () => {
  it('round-trips a plain amount', () => {
    expect(microsToUsd(usdToMicros(1.23))).toBe(1.23)
  })

  it('returns exactly zero after reserve-then-release of an awkward amount', () => {
    const reserved = usdToMicros(0.1)
    let pool = 0
    for (let i = 0; i < 10; i += 1) pool = addMicros(pool, reserved)
    for (let i = 0; i < 10; i += 1) pool = subMicros(pool, reserved)
    expect(pool).toBe(0)
    expect(microsToUsd(pool)).toBe(0)
  })

  it('rounds to the nearest micro-dollar', () => {
    expect(usdToMicros(0.0000004)).toBe(0)
    expect(usdToMicros(0.0000006)).toBe(1)
  })

  it('rejects a non-finite amount', () => {
    expect(() => usdToMicros(Number.NaN)).toThrow(/finite/i)
    expect(() => usdToMicros(Number.POSITIVE_INFINITY)).toThrow(/finite/i)
  })

  it('rejects a negative amount', () => {
    expect(() => usdToMicros(-0.01)).toThrow(/negative/i)
  })

  it('refuses a subtraction that would go below zero', () => {
    expect(() => subMicros(usdToMicros(1), usdToMicros(2))).toThrow(
      /below zero/i,
    )
  })
})
