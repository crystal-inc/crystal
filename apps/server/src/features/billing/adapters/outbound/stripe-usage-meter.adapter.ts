import type { CustomerId, MeterId, UsageRecord } from '../../domain/billing.types'
import type { UsageMeterPort } from '../../domain/ports/usage-meter.port'

/**
 * Stripe Billing Meter `UsageMeterPort`. Future impl: `stripe.billing.meterEvents.create` for the
 * high-throughput usage ingestion path, with the record's `idempotencyKey` passed as Stripe's
 * idempotency key so retries don't double-count; current-period reads come from the meter's
 * aggregated value. Placeholder for the real wiring (no `stripe` dependency added yet).
 *
 * SKELETON: throws `not implemented`.
 */
export function createStripeUsageMeterAdapter(): UsageMeterPort {
  return {
    record(_usage: UsageRecord): Promise<void> {
      throw new Error('usageMeter.record: not implemented')
    },
    currentPeriodUsage(_customerId: CustomerId, _meter: MeterId): Promise<number> {
      throw new Error('usageMeter.currentPeriodUsage: not implemented')
    },
  }
}
