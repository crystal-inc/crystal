import type { UsageRecord } from '../domain/billing.types'
import type { SubscriptionRepositoryPort } from '../domain/ports/subscription-repository.port'
import type { UsageMeterPort } from '../domain/ports/usage-meter.port'

export interface RecordUsageDeps {
  meter: UsageMeterPort
  subscriptions: SubscriptionRepositoryPort
}

/**
 * Record metered usage for overage billing: confirm the customer has an active subscription, then
 * report the event to the meter (idempotent on the record's key). Other features call this through a
 * DI-injected billing port after doing paid work (the ai proxy reports `ai.tokens`, exports reports
 * `exports.render`).
 *
 * SKELETON: throws `not implemented`.
 */
export type RecordUsageUseCase = (usage: UsageRecord) => Promise<void>

export function createRecordUsageUseCase(_deps: RecordUsageDeps): RecordUsageUseCase {
  return () => {
    throw new Error('recordUsage: not implemented')
  }
}
