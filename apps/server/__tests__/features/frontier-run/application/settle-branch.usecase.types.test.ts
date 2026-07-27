import { describe, expectTypeOf, it } from 'vitest'
import type { SettleBranchUsage } from '@/features/frontier-run/application/settle-branch.usecase'

/**
 * The whole point of `CandidateUsageV1` being a discriminated union is that an unproven cost cannot
 * be laundered into the ledger (§23.6:3918). A non-distributive `Pick` over that union would widen
 * the pair and silently reopen the hole, so the correlation is asserted at type level.
 */
describe('SettleBranchUsage', () => {
  it('accepts each correlated member', () => {
    expectTypeOf<{
      costState: 'settled'
      settledCostUsd: number
    }>().toExtend<SettleBranchUsage>()
    expectTypeOf<{
      costState: 'unknown'
      settledCostUsd: null
    }>().toExtend<SettleBranchUsage>()
  })

  it('rejects a cross-paired cost state', () => {
    expectTypeOf<{
      costState: 'unknown'
      settledCostUsd: number
    }>().not.toExtend<SettleBranchUsage>()
    expectTypeOf<{
      costState: 'settled'
      settledCostUsd: null
    }>().not.toExtend<SettleBranchUsage>()
  })
})
