import { asValue, createContainer, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import type { AppConfig } from '../shared/config/env'
import { createRootLogger } from '../shared/observability/logger'
import { createLoggerRegistry } from '../shared/observability/loggerRegistry'
import { MODULE_LOG_LEVELS } from '../shared/observability/moduleLogLevels'
import { createEnvSecretsProvider } from '../shared/secrets/env-secrets-provider'
import { registerCaptureModule } from '../features/capture/capture.module'
import { registerFrontierRunModule } from '../features/frontier-run/frontier-run.module'

/**
 * Build the root DI container: register `config`, the root `logger`, the `loggerRegistry`, and the
 * secret seam, then wire each feature module. The root `logger` is the fallback for scoped
 * resolutions that have no per-request override (work outside an HTTP request); inside a request the
 * `onRequest` hook overrides it with the request-scoped pino child (carrying `reqId`). Feature
 * modules wrap that with `loggerRegistry.child(logger, '<module>')` so their lines also carry
 * `module` at the module's level.
 *
 * The entrypoint passes its `rootLogger` (so Fastify and the DI container share ONE pino instance);
 * tests call `composeContainer(testConfig)` and get a default root, then override individual ports
 * (e.g. `browserCapture`) to keep IO out of the test while exercising the real registration keys.
 *
 * `secretsProvider` is the source-agnostic secret seam (env-backed here). Feature outbound adapters
 * that proxy a provider read keys through it, so the secret source can be swapped (Vault/AWS-SM)
 * without touching consumers — and no key ever reaches the client.
 */
export function composeContainer(
  config: AppConfig,
  rootLogger: Logger = createRootLogger({ service: 'api', config }),
): AwilixContainer {
  const container = createContainer()
  container.register({
    config: asValue(config),
    logger: asValue(rootLogger),
    loggerRegistry: asValue(createLoggerRegistry(rootLogger, MODULE_LOG_LEVELS)),
    secretsProvider: asValue(createEnvSecretsProvider(config)),
  })
  registerCaptureModule(container)
  registerFrontierRunModule(container)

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
  // TODO: Mount plugin-network after authenticated server-side installation grants can issue and
  // validate digest-bound broker tokens; never trust browser-persisted grants at this boundary.
  return container
}
