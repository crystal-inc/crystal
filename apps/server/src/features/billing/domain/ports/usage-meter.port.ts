import type { CustomerId, MeterId, UsageRecord } from '../billing.types'

/**
 * Records metered usage for overage billing (the provider's Billing Meter API in prod) and reads back
 * consumption in the current period. The `idempotencyKey` on each {@link UsageRecord} guards against
 * double-counting on retries. A high-throughput event store fronts the provider in prod; a stub in
 * tests.
 *
 * SKELETON: interface only.
 */
export interface UsageMeterPort {
  /** Report one usage event (idempotent on `record.idempotencyKey`). */
  record(usage: UsageRecord): Promise<void>

  /** Consumption for a customer on a meter within the current billing period (quota math). */
  currentPeriodUsage(customerId: CustomerId, meter: MeterId): Promise<number>
}
