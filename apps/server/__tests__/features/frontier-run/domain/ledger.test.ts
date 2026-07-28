import { describe, expect, it } from 'vitest'
import type { FrontierRunLedgerV1 } from '@/contracts/frontier-run'
import { CostBudgetExceededError } from '@/features/frontier-run/domain/frontier-run.errors'
import {
  isLedgerDrained,
  moveReservationToUnknown,
  reconcileUnknownOnLedger,
  reserveOnLedger,
  settleOnLedger,
} from '@/features/frontier-run/domain/ledger'

function makeLedger(
  overrides: Partial<FrontierRunLedgerV1> = {},
): FrontierRunLedgerV1 {
  return {
    maxCostUsd: 5,
    reservedCostUsd: 0,
    settledCostUsd: 0,
    unknownCostReserveUsd: 0,
    deadlineAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('ledger operations', () => {
  it('reserves worst-case cost before paid work', () => {
    expect(reserveOnLedger(makeLedger(), 1.5).reservedCostUsd).toBe(1.5)
  })

  it('refuses a reservation that would exceed the budget', () => {
    expect(() =>
      reserveOnLedger(makeLedger({ settledCostUsd: 4 }), 1.5),
    ).toThrow(CostBudgetExceededError)
  })

  it('counts settled, reserved and unknown against one budget', () => {
    const ledger = makeLedger({
      settledCostUsd: 2,
      reservedCostUsd: 1,
      unknownCostReserveUsd: 1.5,
    })
    expect(() => reserveOnLedger(ledger, 1)).toThrow(CostBudgetExceededError)
    expect(reserveOnLedger(ledger, 0.5).reservedCostUsd).toBe(1.5)
  })

  it('settles by releasing the reservation and committing the actual', () => {
    const reserved = reserveOnLedger(makeLedger(), 1.5)
    const settled = settleOnLedger(reserved, 1.5, 0.9)
    expect(settled.reservedCostUsd).toBe(0)
    expect(settled.settledCostUsd).toBe(0.9)
  })

  it('settles an actual above the reservation without going negative', () => {
    const reserved = reserveOnLedger(makeLedger(), 1)
    const settled = settleOnLedger(reserved, 1, 1.4)
    expect(settled.reservedCostUsd).toBe(0)
    expect(settled.settledCostUsd).toBe(1.4)
  })

  it('moves a reservation into the unknown pool without freeing it', () => {
    const reserved = reserveOnLedger(makeLedger(), 2)
    const unknown = moveReservationToUnknown(reserved, 2)
    expect(unknown.reservedCostUsd).toBe(0)
    expect(unknown.unknownCostReserveUsd).toBe(2)
    expect(isLedgerDrained(unknown)).toBe(false)
  })

  it('drains the unknown pool only on reconciliation', () => {
    const unknown = moveReservationToUnknown(
      reserveOnLedger(makeLedger(), 2),
      2,
    )
    const reconciled = reconcileUnknownOnLedger(unknown, 2, 1.25)
    expect(reconciled.unknownCostReserveUsd).toBe(0)
    expect(reconciled.settledCostUsd).toBe(1.25)
    expect(isLedgerDrained(reconciled)).toBe(true)
  })

  it('treats a fully drained ledger as terminal-eligible', () => {
    expect(isLedgerDrained(makeLedger({ settledCostUsd: 3 }))).toBe(true)
    expect(isLedgerDrained(makeLedger({ reservedCostUsd: 0.000001 }))).toBe(
      false,
    )
  })
})
