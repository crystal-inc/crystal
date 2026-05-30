import type {
  CheckoutSession,
  CustomerId,
  PlanId,
  PortalSession,
  WebhookEvent,
} from '../billing.types'

/**
 * The payment-provider seam (Stripe today; Paddle/LemonSqueezy behind the same port tomorrow). Owns
 * hosted checkout, the self-serve billing portal, and — critically — webhook signature verification.
 * The provider key + webhook signing secret are resolved by the ADAPTER through `SecretsProvider`
 * (never `process.env`, never the client). The client receives only session URLs, never a key (BFF
 * proxy).
 *
 * SKELETON: interface only.
 */
export interface PaymentProviderPort {
  /** Create a hosted-checkout session for a customer subscribing to a plan. Returns the redirect URL. */
  createCheckoutSession(input: CreateCheckoutInput): Promise<CheckoutSession>

  /** Create a billing-portal session where the customer self-manages their subscription. */
  createPortalSession(customerId: CustomerId, returnUrl: string): Promise<PortalSession>

  /**
   * Verify a raw inbound webhook against its signature header + the signing secret, returning the
   * neutral {@link WebhookEvent} ONLY when valid. Throws (→ `WebhookVerificationError`) otherwise.
   * The RAW (unparsed) body is required — parsing before verification breaks the signature.
   */
  verifyWebhook(input: VerifyWebhookInput): WebhookEvent
}

export interface CreateCheckoutInput {
  customerId: CustomerId
  planId: PlanId
  /** Where the provider redirects on success / cancel. */
  successUrl: string
  cancelUrl: string
}

export interface VerifyWebhookInput {
  /** The exact raw request body bytes (NOT JSON-parsed) — the signature is computed over these. */
  rawBody: Uint8Array
  /** The provider signature header value (e.g. `Stripe-Signature`). */
  signature: string
}
