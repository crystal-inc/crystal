import type { CompletionRequest, CompletionResponse } from '../domain/ai.types'
import type { ProviderRegistryPort } from '../domain/ports/llm-provider.port'
import type { RateLimiterPort } from '../domain/ports/rate-limiter.port'

export interface ProxyCompletionDeps {
  providers: ProviderRegistryPort
  rateLimiter: RateLimiterPort
}

/**
 * The non-streaming proxy entrypoint: validate input → check the gateway rate limit → resolve the
 * provider adapter from the registry (mapping an absent one to `ProviderNotConfiguredError`) → proxy
 * the call → return only the {@link CompletionResponse}. The provider key is read server-side by the
 * adapter via `SecretsProvider`; the client never sees it (BFF proxy).
 *
 * SKELETON: returns the contract shape; throws `not implemented`. No provider call, no rate-limit
 * check, no usage metering happen yet.
 */
export type ProxyCompletionUseCase = (
  input: ProxyCompletionInput,
) => Promise<CompletionResponse>

export interface ProxyCompletionInput {
  request: CompletionRequest
  /** The authenticated actor the rate limit + usage metering are scoped to. */
  actorId: string
}

export function createProxyCompletionUseCase(_deps: ProxyCompletionDeps): ProxyCompletionUseCase {
  return () => {
    throw new Error('proxyCompletion: not implemented')
  }
}
