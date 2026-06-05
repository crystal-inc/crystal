import type { AwilixContainer } from 'awilix'
import type { HandleWebhookUseCase } from '../../application/handle-webhook.usecase'

/**
 * Inbound provider-webhook ingress for billing. Deliberately SEPARATE from `billing.http.ts` because
 * webhook verification requires the EXACT RAW request body bytes — the signature is computed over
 * them, so the transport MUST NOT JSON-parse the body before this handler (a parse-then-reserialize
 * round-trip changes the bytes and breaks `verifyWebhook`). When billing is mounted, the platform
 * HTTP layer registers this route with a raw-body parser (e.g. Fastify `addContentTypeParser` /
 * `rawBody`) ahead of the JSON oRPC mount.
 *
 * The handler hands the raw body + signature header straight to the use-case, which verifies the
 * signature (→ `WebhookVerificationError` on failure) before reconciling subscription state.
 *
 * SKELETON: resolves the inert `handleWebhook` use-case. Not mounted by any transport.
 */
export interface BillingWebhookContext {
  scope: AwilixContainer
}

export function buildBillingWebhookHandler(context: BillingWebhookContext) {
  const handleWebhook = context.scope.resolve<HandleWebhookUseCase>('handleWebhookUseCase')
  return {
    /** Verify + process one raw provider webhook delivery. */
    onWebhook(rawBody: Uint8Array, signature: string): Promise<{ handled: boolean }> {
      return handleWebhook({ rawBody, signature })
    },
  }
}

export type BillingWebhookHandler = ReturnType<typeof buildBillingWebhookHandler>
