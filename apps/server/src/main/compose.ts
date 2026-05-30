import { asValue, createContainer, type AwilixContainer } from 'awilix'
import type { AppConfig } from '../shared/config/env'
import { createLogger } from '../shared/observability/logger'
import { createEnvSecretsProvider } from '../shared/secrets/env-secrets-provider'
import { registerCaptureModule } from '../features/capture/capture.module'

/**
 * Build the root DI container: register `config` and a fallback root `logger` as values, then wire
 * each feature module. The root `logger` is the fallback for scoped resolutions that have no
 * per-request override (e.g. work outside an HTTP request); inside a request the `onRequest` hook
 * overrides it with the request-scoped pino child (carrying `reqId`).
 *
 * Tests can `composeContainer(testConfig)` and override individual ports (e.g. `browserCapture`)
 * to keep IO out of the test while still exercising the real registration keys.
 *
 * `secretsProvider` is the source-agnostic secret seam (env-backed here). Feature outbound adapters
 * that proxy a provider read keys through it, so the secret source can be swapped (Vault/AWS-SM)
 * without touching consumers — and no key ever reaches the client.
 */
export function composeContainer(config: AppConfig): AwilixContainer {
  const container = createContainer()
  container.register({
    config: asValue(config),
    logger: asValue(createLogger(config.logLevel)),
    secretsProvider: asValue(createEnvSecretsProvider(config)),
  })
  registerCaptureModule(container)

  // ── Scaffolded-but-UNWIRED features ───────────────────────────────────────────────────────────
  // The following features have EXTENSIVE hexagonal skeletons (domain types + ports, application
  // use-case stubs, outbound adapter stubs, an inbound router stub, and a ready `register*Module`)
  // but are intentionally NOT registered here and NOT mounted by the transport. Every stub method
  // throws `not implemented`, so the server boots and behaves exactly as before. Flip one on by
  // importing its `register*Module` and calling it below (and mounting its router in `main/api.ts`)
  // once the feature's logic is built:
  //
  //   - auth       → registerAuthModule       (features/auth/auth.module.ts)
  //   - realtime   → registerRealtimeModule   (features/realtime/realtime.module.ts)
  //   - documents  → registerDocumentsModule  (features/documents/documents.module.ts)
  //   - ai         → registerAiModule         (features/ai/ai.module.ts)
  //   - assets     → registerAssetsModule     (features/assets/assets.module.ts)
  //   - exports    → registerExportsModule    (features/exports/exports.module.ts)
  //   - comments   → registerCommentsModule   (features/comments/comments.module.ts)
  //   - billing    → registerBillingModule    (features/billing/billing.module.ts)
  //
  // Still pure `.gitkeep` placeholder (no skeleton yet): web-import.
  return container
}
