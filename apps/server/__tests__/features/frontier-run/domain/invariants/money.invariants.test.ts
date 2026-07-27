import { fc, it } from '@fast-check/vitest'
import { describe, expect } from 'vitest'
import {
  addMicros,
  microsToUsd,
  subMicros,
  usdToMicros,
} from '@/features/frontier-run/domain/money'

const usdAmount = fc.double({
  min: 0,
  max: 1000,
  noNaN: true,
  noDefaultInfinity: true,
})

describe('micro-USD invariants', () => {
  it.prop([fc.array(usdAmount, { minLength: 1, maxLength: 50 })])(
    'a pool that reserves then releases every amount returns to exactly zero',
    (amounts) => {
      const micros = amounts.map(usdToMicros)
      let pool = 0
      for (const m of micros) pool = addMicros(pool, m)
      for (const m of micros) pool = subMicros(pool, m)
      expect(pool).toBe(0)
      expect(microsToUsd(pool)).toBe(0)
    },
  )

  it.prop([usdAmount])(
    'conversion round-trips within half a micro-dollar',
    (usd) => {
      expect(Math.abs(microsToUsd(usdToMicros(usd)) - usd)).toBeLessThanOrEqual(
        0.0000005,
      )
    },
  )

  it.prop([fc.array(usdAmount, { minLength: 1, maxLength: 20 })])(
    'summation order does not change the total',
    (amounts) => {
      const micros = amounts.map(usdToMicros)
      const forward = micros.reduce(addMicros, 0)
      const backward = [...micros].reverse().reduce(addMicros, 0)
      expect(forward).toBe(backward)
    },
  )
})
