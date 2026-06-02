import type { ProviderId } from '../../domain/ai.types'
import type {
  LlmProviderPort,
  ProviderRegistryPort,
} from '../../domain/ports/llm-provider.port'

/**
 * In-memory `ProviderId → LlmProviderPort` registry. Composed in the module from the configured
 * provider adapters (only the ones whose credential is present). Pure map lookup — no business logic
 * of its own, so it is implemented (not stubbed); it exercises nothing until providers are
 * registered, and the proxy use-cases map an absent provider to `ProviderNotConfiguredError`.
 *
 * SKELETON SCOPE: trivial routing only. No provider is registered here yet.
 */
export function createProviderRegistry(
  providers: readonly LlmProviderPort[],
): ProviderRegistryPort {
  const byId = new Map<ProviderId, LlmProviderPort>(
    providers.map((p) => [p.provider, p]),
  )
  return {
    get(provider) {
      return byId.get(provider)
    },
    list() {
      return [...byId.keys()]
    },
  }
}
