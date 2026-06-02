import type { CustomerId, PortalSession } from '../domain/billing.types'
import type { PaymentProviderPort } from '../domain/ports/payment-provider.port'
import type { SubscriptionRepositoryPort } from '../domain/ports/subscription-repository.port'

export interface CreatePortalSessionDeps {
  provider: PaymentProviderPort
  subscriptions: SubscriptionRepositoryPort
}

/**
 * Open the self-serve billing portal: confirm the customer has a subscription (→
 * `SubscriptionNotFoundError` otherwise) → ask the provider for a portal session → return the URL.
 * The client gets only the URL, never the provider key.
 *
 * SKELETON: throws `not implemented`.
 */
export type CreatePortalSessionUseCase = (
  input: CreatePortalSessionInput,
) => Promise<PortalSession>

export interface CreatePortalSessionInput {
  customerId: CustomerId
  returnUrl: string
}

export function createCreatePortalSessionUseCase(
  _deps: CreatePortalSessionDeps,
): CreatePortalSessionUseCase {
  return () => {
    throw new Error('createPortalSession: not implemented')
  }
}
