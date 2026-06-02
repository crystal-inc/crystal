import type { ModelDescriptor, ProviderId } from '../domain/ai.types'
import type { ProviderRegistryPort } from '../domain/ports/llm-provider.port'

export interface ListModelsDeps {
  providers: ProviderRegistryPort
}

/**
 * List the models available across configured providers (drives the client's model picker). With no
 * `provider` filter it fans out over every registered provider; with one it lists just that
 * provider's models (mapping an absent provider to `ProviderNotConfiguredError`). Returns only model
 * METADATA — never a credential.
 *
 * SKELETON: throws `not implemented`.
 */
export type ListModelsUseCase = (provider?: ProviderId) => Promise<readonly ModelDescriptor[]>

export function createListModelsUseCase(_deps: ListModelsDeps): ListModelsUseCase {
  return () => {
    throw new Error('listModels: not implemented')
  }
}
