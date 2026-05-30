import type { PaymentProviderPort, VerifyWebhookInput } from '../domain/ports/payment-provider.port'
import type { PlanRegistryPort } from '../domain/ports/plan-registry.port'
import type { SubscriptionRepositoryPort } from '../domain/ports/subscription-repository.port'

export interface HandleWebhookDeps {
  provider: PaymentProviderPort
  subscriptions: SubscriptionRepositoryPort
  plans: PlanRegistryPort
}

/**
 * Ingest a provider webhook: VERIFY the signature against the raw body + signing secret FIRST (a
 * failed verify → `WebhookVerificationError`), then reconcile our subscription store from the event
 * (`checkout.session.completed` → create, `customer.subscription.updated` → status/period,
 * `invoice.paid` → keep active, …). Idempotent on the provider event id so a redelivery is a no-op.
 *
 * The inbound adapter MUST pass the RAW (unparsed) request body — parsing before verification breaks
 * the signature.
 *
 * SKELETON: throws `not implemented`.
 */
export type HandleWebhookUseCase = (input: VerifyWebhookInput) => Promise<{ handled: boolean }>

export function createHandleWebhookUseCase(_deps: HandleWebhookDeps): HandleWebhookUseCase {
  return () => {
    throw new Error('handleWebhook: not implemented')
  }
}
