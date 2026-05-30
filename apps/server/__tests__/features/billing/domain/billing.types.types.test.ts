import { expectTypeOf } from 'vitest'
import type {
  CheckoutSession,
  Entitlement,
  Plan,
  PlanId,
  Subscription,
  SubscriptionId,
  SubscriptionStatus,
  UsageRecord,
  WebhookEvent,
} from '@/features/billing/domain/billing.types'
import type { PaymentProviderPort, VerifyWebhookInput } from '@/features/billing/domain/ports/payment-provider.port'

// Branded ids reject raw strings.
expectTypeOf<string>().not.toMatchTypeOf<PlanId>()
expectTypeOf<string>().not.toMatchTypeOf<SubscriptionId>()
expectTypeOf<PlanId>().toMatchTypeOf<string>()

// A subscription carries its plan + a status + billing period bounds.
expectTypeOf<Subscription>().toHaveProperty('planId').toEqualTypeOf<PlanId>()
expectTypeOf<Subscription>().toHaveProperty('status').toEqualTypeOf<SubscriptionStatus>()
expectTypeOf<SubscriptionStatus>().toEqualTypeOf<
  'trialing' | 'active' | 'past_due' | 'canceled' | 'incomplete' | 'unpaid'
>()

// A plan carries its entitlements + included quota (the catalog drives feature gating).
expectTypeOf<Plan>().toHaveProperty('entitlements')
expectTypeOf<Plan>().toHaveProperty('includedQuota').toEqualTypeOf<Readonly<Record<string, number>>>()

// Webhook verification consumes the RAW body + signature, returns a neutral event (signed-only).
expectTypeOf<VerifyWebhookInput>().toHaveProperty('rawBody').toEqualTypeOf<Uint8Array>()
expectTypeOf<PaymentProviderPort['verifyWebhook']>().returns.toEqualTypeOf<WebhookEvent>()

// Checkout returns only a hosted URL — the client never holds the provider key.
expectTypeOf<CheckoutSession>().toHaveProperty('url').toEqualTypeOf<string>()
expectTypeOf<CheckoutSession>().not.toHaveProperty('apiKey')

// Usage records carry an idempotency key (no double-counting on retry).
expectTypeOf<UsageRecord>().toHaveProperty('idempotencyKey').toEqualTypeOf<string>()

// An entitlement answers granted + remaining metered quota.
expectTypeOf<Entitlement>().toHaveProperty('granted').toEqualTypeOf<boolean>()
expectTypeOf<Entitlement>().toHaveProperty('remaining').toEqualTypeOf<number | null>()
