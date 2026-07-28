import { fc, it } from '@fast-check/vitest'
import { describe, expect } from 'vitest'
import type { FrontierRunLedgerV1 } from '@/contracts/frontier-run'
import { CostBudgetExceededError } from '@/features/frontier-run/domain/frontier-run.errors'
import {
  isLedgerDrained,
  moveReservationToUnknown,
  reconcileUnknownOnLedger,
  reserveOnLedger,
  settleOnLedger,
} from '@/features/frontier-run/domain/ledger'
import { usdToMicros } from '@/features/frontier-run/domain/money'

const amount = fc.double({
  min: 0,
  max: 5,
  noNaN: true,
  noDefaultInfinity: true,
})

function emptyLedger(maxCostUsd: number): FrontierRunLedgerV1 {
  return {
    maxCostUsd,
    reservedCostUsd: 0,
    settledCostUsd: 0,
    unknownCostReserveUsd: 0,
    deadlineAt: '2026-08-01T00:00:00.000Z',
  }
}

describe('ledger invariants', () => {
  it.prop([fc.array(amount, { minLength: 1, maxLength: 20 })])(
    'reserve-then-settle always drains the reserved pool to exactly zero',
    (amounts) => {
      let ledger = emptyLedger(1000)
      for (const a of amounts) ledger = reserveOnLedger(ledger, a)
      for (const a of amounts) ledger = settleOnLedger(ledger, a, a / 2)
      expect(ledger.reservedCostUsd).toBe(0)
      expect(isLedgerDrained(ledger)).toBe(true)
    },
  )

  it.prop([fc.array(amount, { minLength: 1, maxLength: 20 })])(
    'an unknown outcome never drains the budget until reconciliation',
    (amounts) => {
      let ledger = emptyLedger(1000)
      for (const a of amounts) ledger = reserveOnLedger(ledger, a)
      for (const a of amounts) ledger = moveReservationToUnknown(ledger, a)
      expect(ledger.reservedCostUsd).toBe(0)
      // The ledger quantizes to whole micro-dollars, so an amount below half a
      // micro-dollar reserves nothing and leaves the pool genuinely drained.
      // The invariant is about a pool that actually holds money.
      if (amounts.some((a) => usdToMicros(a) > 0))
        expect(isLedgerDrained(ledger)).toBe(false)
      for (const a of amounts) ledger = reconcileUnknownOnLedger(ledger, a, 0)
      expect(isLedgerDrained(ledger)).toBe(true)
    },
  )

  it.prop([
    fc.array(amount, { minLength: 1, maxLength: 30 }),
    fc.double({ min: 0.1, max: 20, noNaN: true }),
  ])(
    'committed cost never exceeds the budget, whatever the reservation sequence',
    (amounts, maxCostUsd) => {
      let ledger = emptyLedger(maxCostUsd)
      for (const a of amounts) {
        try {
          ledger = reserveOnLedger(ledger, a)
        } catch (err) {
          expect(err).toBeInstanceOf(CostBudgetExceededError)
        }
        const committed =
          ledger.settledCostUsd +
          ledger.reservedCostUsd +
          ledger.unknownCostReserveUsd
        expect(committed).toBeLessThanOrEqual(maxCostUsd + 0.000001)
      }
    },
  )

  it.prop([fc.array(amount, { minLength: 1, maxLength: 15 })])(
    'no pool is ever negative',
    (amounts) => {
      let ledger = emptyLedger(1000)
      for (const a of amounts) ledger = reserveOnLedger(ledger, a)
      for (const a of amounts) ledger = settleOnLedger(ledger, a, a)
      expect(ledger.reservedCostUsd).toBeGreaterThanOrEqual(0)
      expect(ledger.settledCostUsd).toBeGreaterThanOrEqual(0)
      expect(ledger.unknownCostReserveUsd).toBeGreaterThanOrEqual(0)
    },
  )
})
