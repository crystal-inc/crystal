import type { Logger } from 'pino'
import type {
  CustomerId,
  Subscription,
  SubscriptionId,
  SubscriptionStatus,
} from '../../domain/billing.types'
import type { SubscriptionRepositoryPort } from '../../domain/ports/subscription-repository.port'

export interface PostgresSubscriptionRepositoryDeps {
  logger?: Logger
}

/**
 * Postgres-backed `SubscriptionRepositoryPort` — our authoritative mirror of provider subscriptions,
 * reconciled by webhooks. A unique index on the provider subscription id makes `upsert` idempotent.
 * Placeholder for the real DB wiring (no `pg`/Prisma dependency added yet).
 *
 * SKELETON: throws `not implemented`.
 */
export function createPostgresSubscriptionRepositoryAdapter(
  _deps: PostgresSubscriptionRepositoryDeps,
): SubscriptionRepositoryPort {
  return {
    findById(_id: SubscriptionId): Promise<Subscription | null> {
      throw new Error('subscriptionRepository.findById: not implemented')
    },
    findByCustomer(_customerId: CustomerId): Promise<Subscription | null> {
      throw new Error('subscriptionRepository.findByCustomer: not implemented')
    },
    findByProviderId(_providerSubscriptionId: string): Promise<Subscription | null> {
      throw new Error('subscriptionRepository.findByProviderId: not implemented')
    },
    upsert(_subscription: Subscription): Promise<Subscription> {
      throw new Error('subscriptionRepository.upsert: not implemented')
    },
    setStatus(
      _id: SubscriptionId,
      _status: SubscriptionStatus,
      _periodStart: number,
      _periodEnd: number,
    ): Promise<Subscription> {
      throw new Error('subscriptionRepository.setStatus: not implemented')
    },
  }
}
