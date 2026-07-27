import { z } from 'zod'

const UsdSchema = z.number().finite().nonnegative()

/**
 * The cumulative run ledger (§10.8:2169–2175). `unknownCostReserveUsd` is held separately from
 * `reservedCostUsd` because an `outcome-unknown` branch "retains its full reservation until
 * reconciliation; it is never treated as free" (§10.8:2240) — the two pools drain on different
 * events and both must reach zero before any terminal state.
 */
export const FrontierRunLedgerSchema = z
  .object({
    maxCostUsd: UsdSchema,
    reservedCostUsd: UsdSchema,
    settledCostUsd: UsdSchema,
    unknownCostReserveUsd: UsdSchema,
    deadlineAt: z.string().datetime(),
  })
  .strict()

export type FrontierRunLedgerV1 = z.infer<typeof FrontierRunLedgerSchema>
