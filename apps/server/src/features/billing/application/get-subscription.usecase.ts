import type { CustomerId, Subscription } from '../domain/billing.types'
import type { SubscriptionRepositoryPort } from '../domain/ports/subscription-repository.port'

export interface GetSubscriptionDeps {
  subscriptions: SubscriptionRepositoryPort
}

/**
 * Read a customer's current subscription from OUR store (kept in sync via webhooks — fast + provider-
 * outage-tolerant). Maps a customer with no subscription to `SubscriptionNotFoundError`.
 *
 * SKELETON: throws `not implemented`.
 */
export type GetSubscriptionUseCase = (customerId: CustomerId) => Promise<Subscription>

export function createGetSubscriptionUseCase(_deps: GetSubscriptionDeps): GetSubscriptionUseCase {
  return () => {
    throw new Error('getSubscription: not implemented')
  }
}
