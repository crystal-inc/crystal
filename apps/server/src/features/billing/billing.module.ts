import { asFunction, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import type { SecretsProvider } from '../../shared/secrets/secrets.port'
import { createConfigPlanRegistryAdapter } from './adapters/outbound/config-plan-registry.adapter'
import { createPlanEntitlementAdapter } from './adapters/outbound/plan-entitlement.adapter'
import { createPostgresSubscriptionRepositoryAdapter } from './adapters/outbound/postgres-subscription-repository.adapter'
import { createStripePaymentProviderAdapter } from './adapters/outbound/stripe-payment-provider.adapter'
import { createStripeUsageMeterAdapter } from './adapters/outbound/stripe-usage-meter.adapter'
import { createCheckEntitlementUseCase } from './application/check-entitlement.usecase'
import { createCreateCheckoutSessionUseCase } from './application/create-checkout-session.usecase'
import { createCreatePortalSessionUseCase } from './application/create-portal-session.usecase'
import { createGetSubscriptionUseCase } from './application/get-subscription.usecase'
import { createHandleWebhookUseCase } from './application/handle-webhook.usecase'
import { createRecordUsageUseCase } from './application/record-usage.usecase'

/**
 * Wire the billing feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and
 * neither the router nor the webhook handler is mounted. Every adapter/use-case throws
 * `not implemented`, so the running server is unaffected until billing is implemented.
 *
 * The Stripe adapter reads its secret key + webhook signing secret through the `secretsProvider` seam
 * (`SecretsProvider.require('STRIPE_API_KEY' | 'STRIPE_WEBHOOK_SECRET')`) — never `process.env`, never
 * the client. The client receives only session URLs / results (BFF proxy).
 *
 * Lifetimes: the payment provider (Stripe client), subscription repository (DB pool), usage meter,
 * plan registry, and entitlement resolver hold per-PROCESS resources/config, so they are SINGLETON.
 * Use-cases are SCOPED (built per request, scoped logger).
 */
export function registerBillingModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters — process-lived resources/config → SINGLETON
    paymentProvider: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createStripePaymentProviderAdapter({ secrets: secretsProvider }),
    ).singleton(),
    subscriptionRepository: asFunction(({ logger }: { logger: Logger }) =>
      createPostgresSubscriptionRepositoryAdapter({ logger }),
    ).singleton(),
    usageMeter: asFunction(() => createStripeUsageMeterAdapter()).singleton(),
    planRegistry: asFunction(() => createConfigPlanRegistryAdapter()).singleton(),
    entitlement: asFunction(() => createPlanEntitlementAdapter()).singleton(),

    // use-cases (close over the ports above) → SCOPED
    createCheckoutSessionUseCase: asFunction(({ paymentProvider, planRegistry }) =>
      createCreateCheckoutSessionUseCase({ provider: paymentProvider, plans: planRegistry }),
    ).scoped(),
    createPortalSessionUseCase: asFunction(({ paymentProvider, subscriptionRepository }) =>
      createCreatePortalSessionUseCase({
        provider: paymentProvider,
        subscriptions: subscriptionRepository,
      }),
    ).scoped(),
    handleWebhookUseCase: asFunction(
      ({ paymentProvider, subscriptionRepository, planRegistry }) =>
        createHandleWebhookUseCase({
          provider: paymentProvider,
          subscriptions: subscriptionRepository,
          plans: planRegistry,
        }),
    ).scoped(),
    recordUsageUseCase: asFunction(({ usageMeter, subscriptionRepository }) =>
      createRecordUsageUseCase({ meter: usageMeter, subscriptions: subscriptionRepository }),
    ).scoped(),
    getSubscriptionUseCase: asFunction(({ subscriptionRepository }) =>
      createGetSubscriptionUseCase({ subscriptions: subscriptionRepository }),
    ).scoped(),
    checkEntitlementUseCase: asFunction(({ entitlement }) =>
      createCheckEntitlementUseCase({ entitlements: entitlement }),
    ).scoped(),
  })
}
