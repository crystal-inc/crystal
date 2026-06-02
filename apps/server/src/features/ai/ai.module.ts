import { asFunction, type AwilixContainer } from 'awilix'
import type { SecretsProvider } from '../../shared/secrets/secrets.port'
import { createAnthropicLlmAdapter } from './adapters/outbound/anthropic-llm.adapter'
import { createGoogleLlmAdapter } from './adapters/outbound/google-llm.adapter'
import { createMoonshotLlmAdapter } from './adapters/outbound/moonshot-llm.adapter'
import { createNullLlmAdapter } from './adapters/outbound/null-llm.adapter'
import { createOpenAiLlmAdapter } from './adapters/outbound/openai-llm.adapter'
import { createProviderRegistry } from './adapters/outbound/provider-registry.adapter'
import { createRedisRateLimiterAdapter } from './adapters/outbound/redis-rate-limiter.adapter'
import { createListModelsUseCase } from './application/list-models.usecase'
import { createProxyCompletionUseCase } from './application/proxy-completion.usecase'
import { createStreamCompletionUseCase } from './application/stream-completion.usecase'

/**
 * Wire the ai feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and the
 * router is NOT mounted by the transport. Every adapter/use-case throws `not implemented`, so the
 * running server is unaffected until ai is implemented.
 *
 * This is the long-deferred BFF proxy seam over LLM providers. Provider adapters read their key
 * through the `secretsProvider` seam (`SecretsProvider.require(...)`), never `process.env` — so the
 * key stays server-side and the client only ever receives the RESULT. The provider registry holds
 * only providers with a configured credential; the skeleton registers an EMPTY set, so the
 * `nullLlm` fallback is the standing behavior until real keys/providers are added.
 *
 * Lifetimes: provider adapters + the registry + the rate limiter hold per-PROCESS connections/state,
 * so they are SINGLETON. Use-cases are SCOPED (built per request, pick up the scoped logger + the
 * request actor).
 */
export function registerAiModule(container: AwilixContainer): void {
  container.register({
    // Per-provider adapters. Each reads its own key via the secrets seam; an absent key means the
    // provider simply isn't added to the registry below (the real composition filters on presence).
    anthropicLlm: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createAnthropicLlmAdapter({ secrets: secretsProvider }),
    ).singleton(),
    openAiLlm: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createOpenAiLlmAdapter({ secrets: secretsProvider }),
    ).singleton(),
    googleLlm: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createGoogleLlmAdapter({ secrets: secretsProvider }),
    ).singleton(),
    moonshotLlm: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createMoonshotLlmAdapter({ secrets: secretsProvider }),
    ).singleton(),
    nullLlm: asFunction(() => createNullLlmAdapter()).singleton(),

    // No provider has a verified credential in the skeleton, so the registry routes an empty set —
    // the proxy use-cases fall back to `nullLlm` / `ProviderNotConfiguredError`.
    providerRegistry: asFunction(() => createProviderRegistry([])).singleton(),
    rateLimiter: asFunction(() => createRedisRateLimiterAdapter()).singleton(),

    // use-cases (close over the ports above) → SCOPED
    proxyCompletionUseCase: asFunction(({ providerRegistry, rateLimiter }) =>
      createProxyCompletionUseCase({ providers: providerRegistry, rateLimiter }),
    ).scoped(),
    streamCompletionUseCase: asFunction(({ providerRegistry, rateLimiter }) =>
      createStreamCompletionUseCase({ providers: providerRegistry, rateLimiter }),
    ).scoped(),
    listModelsUseCase: asFunction(({ providerRegistry }) =>
      createListModelsUseCase({ providers: providerRegistry }),
    ).scoped(),
  })
}
