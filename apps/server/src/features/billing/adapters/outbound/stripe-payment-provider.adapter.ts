import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type {
  CheckoutSession,
  CustomerId,
  PortalSession,
  WebhookEvent,
} from '../../domain/billing.types'
import type {
  CreateCheckoutInput,
  PaymentProviderPort,
  VerifyWebhookInput,
} from '../../domain/ports/payment-provider.port'

export interface StripePaymentProviderDeps {
  /** The Stripe secret key + webhook signing secret are resolved through the secrets seam — never
   *  `process.env`, never the client. */
  secrets: SecretsProvider
}

/**
 * Stripe `PaymentProviderPort`. Future impl: `stripe.checkout.sessions.create` for hosted checkout,
 * `stripe.billingPortal.sessions.create` for the portal, and `stripe.webhooks.constructEvent(rawBody,
 * signature, webhookSecret)` for signature verification over the RAW body. The `stripe` dependency is
 * NOT added in the skeleton — only described here. Swapping to Paddle/LemonSqueezy is a sibling
 * adapter behind this port.
 *
 * SKELETON: implements {@link PaymentProviderPort} with `not implemented` throws. The key + webhook
 * secret would be read via `deps.secrets.require('STRIPE_API_KEY' | 'STRIPE_WEBHOOK_SECRET')` inside
 * the real methods — held server-side only.
 */
export function createStripePaymentProviderAdapter(
  _deps: StripePaymentProviderDeps,
): PaymentProviderPort {
  return {
    createCheckoutSession(_input: CreateCheckoutInput): Promise<CheckoutSession> {
      throw new Error('paymentProvider.createCheckoutSession: not implemented')
    },
    createPortalSession(_customerId: CustomerId, _returnUrl: string): Promise<PortalSession> {
      throw new Error('paymentProvider.createPortalSession: not implemented')
    },
    verifyWebhook(_input: VerifyWebhookInput): WebhookEvent {
      throw new Error('paymentProvider.verifyWebhook: not implemented')
    },
  }
}
