import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createEnvSecretsProvider } from '@/shared/secrets/env-secrets-provider'
import { createLogger } from '@/shared/observability/logger'
import { parseConfig } from '@/shared/config/env'
import { registerBillingModule } from '@/features/billing/billing.module'
import type { CreateCheckoutSessionUseCase } from '@/features/billing/application/create-checkout-session.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The billing module is a SKELETON: registration wires the keys, but every resolved adapter/use-case
 * method throws `not implemented`. These tests assert the wiring is resolvable (so it's ready to flip
 * on) while confirming it stays inert — invoking a use-case throws the documented stub error. The
 * Stripe adapter reads its key through the injected `secretsProvider` (never `process.env`).
 */
describe('billing module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      logger: asValue(createLogger(config.logLevel)),
      secretsProvider: asValue(createEnvSecretsProvider(config)),
    })
    registerBillingModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'paymentProvider',
      'subscriptionRepository',
      'usageMeter',
      'planRegistry',
      'entitlement',
      'createCheckoutSessionUseCase',
      'createPortalSessionUseCase',
      'handleWebhookUseCase',
      'recordUsageUseCase',
      'getSubscriptionUseCase',
      'checkEntitlementUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const checkout = scope.resolve<CreateCheckoutSessionUseCase>('createCheckoutSessionUseCase')
    expect(() =>
      checkout({
        customerId: 'c' as never,
        planId: 'pro' as never,
        successUrl: '',
        cancelUrl: '',
      }),
    ).toThrow('createCheckoutSession: not implemented')
  })
})
