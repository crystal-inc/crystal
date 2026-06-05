/**
 * Billing domain types — plans, subscriptions, metered usage, invoices, and entitlements. This
 * feature is the BFF seam over the payment provider (Stripe): the client never touches a provider
 * key; the server reads it through `SecretsProvider`, brokers checkout/portal sessions, ingests
 * verified webhooks, meters usage, and resolves what a subscription entitles.
 *
 * SKELETON: type definitions only. No runtime logic lives here. These shapes are the provider-neutral
 * vocabulary the use-cases + ports speak; the Stripe adapter maps Stripe objects onto these at the
 * boundary — so the payment provider can be swapped (Paddle/LemonSqueezy) behind the port.
 */

/** Opaque, stable plan id (a product tier — `free` | `pro` | `team` | …). Branded. */
export type PlanId = string & { readonly __brand: 'PlanId' }

/** Opaque, stable subscription id (our record; maps 1:1 to a provider subscription). Branded. */
export type SubscriptionId = string & { readonly __brand: 'SubscriptionId' }

/** The account a subscription belongs to (a user or org). Opaque mirror of the auth principal. */
export type CustomerId = string & { readonly __brand: 'CustomerId' }

/** A meterable usage dimension (`ai.tokens` | `exports.render` | `assets.bytes` | …). */
export type MeterId = string & { readonly __brand: 'MeterId' }

/** A capability a plan grants (`featureFlag`-style; resolved per-customer at request time). */
export type EntitlementKey = string & { readonly __brand: 'EntitlementKey' }

/** A purchasable product tier. `entitlements` is what a subscriber to this plan is allowed to do. */
export interface Plan {
  id: PlanId
  /** Provider price id this plan checks out against (opaque to consumers). */
  providerPriceId: string
  displayName: string
  /** Recurring price in the smallest currency unit (e.g. cents). */
  amount: number
  currency: string
  interval: 'month' | 'year'
  /** Capabilities a subscriber to this plan holds. */
  entitlements: readonly EntitlementKey[]
  /** Per-meter included quota (overage is billed via the usage meter). */
  includedQuota: Readonly<Record<string, number>>
}

/** Lifecycle of a subscription (mirrors the provider's status vocabulary, neutral-named). */
export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'incomplete'
  | 'unpaid'

/** A customer's live subscription to a plan. The authoritative "what is this account paying for". */
export interface Subscription {
  id: SubscriptionId
  customerId: CustomerId
  planId: PlanId
  status: SubscriptionStatus
  /** Current billing period bounds (epoch ms) — usage meters reset against these. */
  currentPeriodStart: number
  currentPeriodEnd: number
  /** Set when the customer scheduled cancellation at period end. */
  cancelAtPeriodEnd: boolean
  /** Provider subscription id (opaque; used by the adapter to reconcile webhooks). */
  providerSubscriptionId: string
  createdAt: number
  updatedAt: number
}

/** One metered-usage event recorded against a customer's subscription for a billing dimension. */
export interface UsageRecord {
  customerId: CustomerId
  subscriptionId: SubscriptionId
  meter: MeterId
  /** Quantity consumed (tokens, render units, bytes). */
  quantity: number
  /** When the usage occurred (epoch ms); the meter buckets it into the current period. */
  occurredAt: number
  /** Idempotency key so a retried report doesn't double-count. */
  idempotencyKey: string
}

/** An issued invoice for a billing period (a flattened view of the provider's invoice object). */
export interface Invoice {
  id: string
  customerId: CustomerId
  subscriptionId: SubscriptionId
  /** Total in the smallest currency unit. */
  amountDue: number
  currency: string
  status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible'
  periodStart: number
  periodEnd: number
  /** Hosted invoice URL the customer can view/pay at. */
  hostedUrl: string | null
  createdAt: number
}

/** The resolved answer to "may this customer do X right now", with remaining quota when metered. */
export interface Entitlement {
  key: EntitlementKey
  /** Whether the customer's active subscription grants the capability. */
  granted: boolean
  /** For metered entitlements: remaining quota in the current period (null for boolean caps). */
  remaining: number | null
}

/**
 * A hosted-checkout grant: the provider URL the client redirects to in order to subscribe. The
 * client never holds the provider key — the server creates the session and hands back only the URL.
 */
export interface CheckoutSession {
  /** Provider checkout session id (opaque; reconciled when the `checkout.session.completed` webhook lands). */
  sessionId: string
  /** Hosted checkout URL to redirect the customer to. */
  url: string
  expiresAt: number
}

/** A billing/portal-management grant: the provider URL where a customer self-manages their subscription. */
export interface PortalSession {
  url: string
  expiresAt: number
}

/**
 * A verified inbound provider webhook event, neutral-shaped. The adapter verifies the signature
 * against the RAW request body + the signing secret BEFORE constructing this — an unverified payload
 * never becomes a `WebhookEvent`.
 */
export interface WebhookEvent {
  /** Provider event id (idempotency — a redelivered event is processed once). */
  id: string
  /** Provider event type, e.g. `invoice.paid` | `customer.subscription.updated`. */
  type: string
  /** Opaque provider event payload the handler interprets into subscription/invoice updates. */
  data: Readonly<Record<string, unknown>>
  receivedAt: number
}
