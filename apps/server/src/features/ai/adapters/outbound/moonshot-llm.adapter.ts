import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type {
  CompletionRequest,
  CompletionResponse,
  ModelDescriptor,
  ObjectRequest,
  ObjectResponse,
  StreamChunk,
} from '../../domain/ai.types'
import type { LlmProviderPort } from '../../domain/ports/llm-provider.port'

export interface MoonshotLlmDeps {
  /** The Moonshot API key is resolved through the secrets seam — never `process.env`, never the client. */
  secrets: SecretsProvider
}

/**
 * Moonshot (Kimi) `LlmProviderPort`. Moonshot exposes an OpenAI-compatible API, so the future impl
 * reuses the OpenAI-shaped translation against the Moonshot base URL. The HTTP client dependency is
 * NOT added in the skeleton — only described here.
 *
 * SKELETON: implements {@link LlmProviderPort} with `not implemented` throws. The key would be read
 * via `deps.secrets.require('MOONSHOT_API_KEY')` inside the real methods — held server-side only.
 */
export function createMoonshotLlmAdapter(_deps: MoonshotLlmDeps): LlmProviderPort {
  return {
    provider: 'moonshot',
    complete(_request: CompletionRequest): Promise<CompletionResponse> {
      throw new Error('moonshotLlm.complete: not implemented')
    },
    stream(_request: CompletionRequest): AsyncIterable<StreamChunk> {
      throw new Error('moonshotLlm.stream: not implemented')
    },
    generateObject(_request: ObjectRequest): Promise<ObjectResponse> {
      throw new Error('moonshotLlm.generateObject: not implemented')
    },
    streamObject(_request: ObjectRequest): AsyncIterable<StreamChunk> {
      throw new Error('moonshotLlm.streamObject: not implemented')
    },
    listModels(): Promise<readonly ModelDescriptor[]> {
      throw new Error('moonshotLlm.listModels: not implemented')
    },
  }
}
