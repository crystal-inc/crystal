import type {
  CustomerId,
  Subscription,
  SubscriptionId,
  SubscriptionStatus,
} from '../billing.types'

/**
 * Persists our authoritative `Subscription` records (kept in sync with the provider via webhooks).
 * Reading subscription state from OUR store rather than the provider on every request keeps the hot
 * path fast + provider-outage-tolerant. Postgres in prod, a stub in tests.
 *
 * SKELETON: interface only.
 */
export interface SubscriptionRepositoryPort {
  findById(id: SubscriptionId): Promise<Subscription | null>

  /** The customer's current subscription (one active subscription per customer in our model). */
  findByCustomer(customerId: CustomerId): Promise<Subscription | null>

  /** Resolve by the provider's subscription id (webhook reconciliation). */
  findByProviderId(providerSubscriptionId: string): Promise<Subscription | null>

  /** Insert or update from a webhook-derived view (idempotent on the provider id). */
  upsert(subscription: Subscription): Promise<Subscription>

  /** Patch status + period bounds from a `customer.subscription.*` webhook. */
  setStatus(
    id: SubscriptionId,
    status: SubscriptionStatus,
    periodStart: number,
    periodEnd: number,
  ): Promise<Subscription>
}
