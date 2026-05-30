import type {
  CompletionRequest,
  CompletionResponse,
  ModelDescriptor,
  ObjectRequest,
  ObjectResponse,
  ProviderId,
  StreamChunk,
} from '../../domain/ai.types'
import type { LlmProviderPort } from '../../domain/ports/llm-provider.port'

/**
 * The no-provider fallback `LlmProviderPort`. When NO provider has a configured credential, the
 * registry holds this adapter so callers get a documented "no model configured" failure rather than a
 * crash. `listModels` reports an empty set; every call path throws `ProviderNotConfiguredError`-shaped
 * intent (surfaced here as the inert stub error until the use-cases map it).
 *
 * SKELETON: throws `not implemented` (the prod fallback throws `ProviderNotConfiguredError`).
 */
export function createNullLlmAdapter(provider: ProviderId = 'null'): LlmProviderPort {
  return {
    provider,
    complete(_request: CompletionRequest): Promise<CompletionResponse> {
      throw new Error('nullLlm.complete: not implemented')
    },
    stream(_request: CompletionRequest): AsyncIterable<StreamChunk> {
      throw new Error('nullLlm.stream: not implemented')
    },
    generateObject(_request: ObjectRequest): Promise<ObjectResponse> {
      throw new Error('nullLlm.generateObject: not implemented')
    },
    streamObject(_request: ObjectRequest): AsyncIterable<StreamChunk> {
      throw new Error('nullLlm.streamObject: not implemented')
    },
    listModels(): Promise<readonly ModelDescriptor[]> {
      throw new Error('nullLlm.listModels: not implemented')
    },
  }
}
