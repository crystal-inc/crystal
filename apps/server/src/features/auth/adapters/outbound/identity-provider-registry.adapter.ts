import type { ProviderId } from '../../domain/auth.types'
import type {
  IdentityProviderPort,
  IdentityProviderRegistryPort,
} from '../../domain/ports/identity-provider.port'

/**
 * In-memory `ProviderId → IdentityProviderPort` registry. Composed in the module from the configured
 * provider adapters. Pure map lookup — fine to ship for real once the providers exist; it carries no
 * business logic of its own, so it is implemented (not stubbed) but exercises nothing until
 * providers are registered.
 *
 * SKELETON SCOPE: trivial routing only. No provider is registered here yet.
 */
export function createIdentityProviderRegistry(
  providers: readonly IdentityProviderPort[],
): IdentityProviderRegistryPort {
  const byId = new Map<ProviderId, IdentityProviderPort>(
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
