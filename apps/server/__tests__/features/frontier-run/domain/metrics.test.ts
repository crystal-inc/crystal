import { describe, expect, it } from 'vitest'
import type { FrontierRunProjectionV1 } from '@/contracts/frontier-run'
import {
  branchOutcomeDenominators,
  summarizeRunCost,
} from '@/features/frontier-run/domain/metrics'

function projection(
  overrides: Partial<FrontierRunProjectionV1>,
): FrontierRunProjectionV1 {
  return {
    ledger: {
      maxCostUsd: 5,
      reservedCostUsd: 0,
      settledCostUsd: 1.5,
      unknownCostReserveUsd: 0,
      deadlineAt: '2026-08-01T00:00:00.000Z',
    },
    branches: [],
    ...overrides,
  } as FrontierRunProjectionV1
}

const branch = (state: string) => ({ state, branchId: state }) as never

describe('run cost summary', () => {
  it('reports settled when nothing is outstanding', () => {
    expect(summarizeRunCost(projection({}))).toEqual({
      costState: 'settled',
      settledCostUsd: 1.5,
      unknownReserveUsd: 0,
    })
  })

  it('reports unknown — never zero — while an unknown reserve is held', () => {
    const p = projection({
      ledger: {
        maxCostUsd: 5,
        reservedCostUsd: 0,
        settledCostUsd: 0,
        unknownCostReserveUsd: 2,
        deadlineAt: '2026-08-01T00:00:00.000Z',
      },
    })
    const summary = summarizeRunCost(p)
    expect(summary.costState).toBe('unknown')
    expect(summary.unknownReserveUsd).toBe(2)
  })

  it('reports unknown while a reservation is still live', () => {
    const p = projection({
      ledger: {
        maxCostUsd: 5,
        reservedCostUsd: 1,
        settledCostUsd: 0,
        unknownCostReserveUsd: 0,
        deadlineAt: '2026-08-01T00:00:00.000Z',
      },
    })
    expect(summarizeRunCost(p).costState).toBe('unknown')
  })

  it('still reports unknown when a partial amount has already settled', () => {
    // The number alone would read as a finished cost; the state is what stops that.
    const p = projection({
      ledger: {
        maxCostUsd: 5,
        reservedCostUsd: 0,
        settledCostUsd: 1.5,
        unknownCostReserveUsd: 0.25,
        deadlineAt: '2026-08-01T00:00:00.000Z',
      },
    })
    expect(summarizeRunCost(p)).toEqual({
      costState: 'unknown',
      settledCostUsd: 1.5,
      unknownReserveUsd: 0.25,
    })
  })
})

describe('branch denominators', () => {
  it('counts every branch exactly once', () => {
    const p = projection({
      branches: [
        branch('reserved'),
        branch('running'),
        branch('succeeded'),
        branch('failed'),
        branch('cancelled'),
        branch('outcome-unknown'),
      ],
    })
    const d = branchOutcomeDenominators(p)
    expect(d.total).toBe(6)
    expect(
      d.live + d.succeeded + d.failed + d.cancelled + d.outcomeUnknown,
    ).toBe(d.total)
    expect(d.outcomeUnknown).toBe(1)
  })

  it('never silently drops an unknown outcome from the denominator', () => {
    const p = projection({
      branches: [branch('succeeded'), branch('outcome-unknown')],
    })
    const d = branchOutcomeDenominators(p)
    expect(d.total).toBe(2)
    expect(d.knownTerminal).toBe(1)
  })

  it('reports all-zero buckets for a run with no branches', () => {
    const d = branchOutcomeDenominators(projection({}))
    expect(d).toEqual({
      total: 0,
      live: 0,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      outcomeUnknown: 0,
      knownTerminal: 0,
    })
  })
})
