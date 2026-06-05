import type { CheckoutSession, CustomerId, PlanId } from '../domain/billing.types'
import type { PaymentProviderPort } from '../domain/ports/payment-provider.port'
import type { PlanRegistryPort } from '../domain/ports/plan-registry.port'

export interface CreateCheckoutSessionDeps {
  provider: PaymentProviderPort
  plans: PlanRegistryPort
}

/**
 * Start a subscription: validate the plan exists in the catalog → ask the provider for a hosted
 * checkout session → return only the redirect URL (the client never holds the provider key). The
 * subscription record is created later, when the `checkout.session.completed` webhook lands.
 *
 * SKELETON: throws `not implemented`.
 */
export type CreateCheckoutSessionUseCase = (
  input: CreateCheckoutSessionInput,
) => Promise<CheckoutSession>

export interface CreateCheckoutSessionInput {
  customerId: CustomerId
  planId: PlanId
  successUrl: string
  cancelUrl: string
}

export function createCreateCheckoutSessionUseCase(
  _deps: CreateCheckoutSessionDeps,
): CreateCheckoutSessionUseCase {
  return () => {
    throw new Error('createCheckoutSession: not implemented')
  }
}
