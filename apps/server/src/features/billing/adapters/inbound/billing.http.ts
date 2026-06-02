import type { AwilixContainer } from 'awilix'
import { os } from '@orpc/server'
import { withOrpcErrorMapping } from '../../../../platform/http/orpcError'
import type { CheckEntitlementUseCase } from '../../application/check-entitlement.usecase'
import type { CreateCheckoutSessionUseCase } from '../../application/create-checkout-session.usecase'
import type { CreatePortalSessionUseCase } from '../../application/create-portal-session.usecase'
import type { GetSubscriptionUseCase } from '../../application/get-subscription.usecase'

/**
 * The oRPC context for the billing router: the per-request Awilix scope. The verified `Principal`
 * (attached upstream by the auth principal hook) becomes the billing `customerId` once auth is wired.
 *
 * NOTE: the webhook ingress is NOT here — it needs the RAW request body (see `billing.webhook.ts`),
 * which an oRPC/JSON router would consume. This router carries the customer-facing operations only.
 */
export interface BillingRouterContext {
  scope: AwilixContainer
}

const base = os.$context<BillingRouterContext>()

/**
 * Contract-first router for billing, mirroring `capture.http.ts`'s error-mapping shape: resolve the
 * use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError` with the same
 * stable `code` + HTTP status. Checkout/portal return only provider session URLs — the client never
 * holds the provider key (BFF proxy).
 *
 * SKELETON: handlers resolve inert use-cases, and a proper oRPC CONTRACT (zod schemas in
 * `@repo/api-contracts`) is intentionally not authored yet. NOT mounted by the transport.
 */
export function buildBillingRouter() {
  return base.router({
    createCheckout: base.handler(async ({ context }) => {
      const checkout = context.scope.resolve<CreateCheckoutSessionUseCase>(
        'createCheckoutSessionUseCase',
      )
      return withOrpcErrorMapping(() =>
        checkout({
          customerId: '' as never,
          planId: '' as never,
          successUrl: '',
          cancelUrl: '',
        }),
      )
    }),
    createPortal: base.handler(async ({ context }) => {
      const portal = context.scope.resolve<CreatePortalSessionUseCase>('createPortalSessionUseCase')
      return withOrpcErrorMapping(() => portal({ customerId: '' as never, returnUrl: '' }))
    }),
    getSubscription: base.handler(async ({ context }) => {
      const getSubscription = context.scope.resolve<GetSubscriptionUseCase>('getSubscriptionUseCase')
      return withOrpcErrorMapping(() => getSubscription('' as never))
    }),
    checkEntitlement: base.handler(async ({ context }) => {
      const check = context.scope.resolve<CheckEntitlementUseCase>('checkEntitlementUseCase')
      return withOrpcErrorMapping(() => check('' as never, '' as never))
    }),
  })
}

export type BillingRouter = ReturnType<typeof buildBillingRouter>
