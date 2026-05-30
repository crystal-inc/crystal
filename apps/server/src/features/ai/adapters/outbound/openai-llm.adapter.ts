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

export interface OpenAiLlmDeps {
  /** The OpenAI API key is resolved through the secrets seam — never `process.env`, never the client. */
  secrets: SecretsProvider
}

/**
 * OpenAI `LlmProviderPort`. Future impl: POST the unified {@link CompletionRequest} to the
 * Chat Completions / Responses API, map tools onto function-calling, parse the SSE `delta` stream
 * into normalized {@link StreamChunk}s, use structured-outputs / JSON-mode for `generateObject`. The
 * `openai` dependency is NOT added in the skeleton — only described here.
 *
 * SKELETON: implements {@link LlmProviderPort} with `not implemented` throws. The key would be read
 * via `deps.secrets.require('OPENAI_API_KEY')` inside the real methods — held server-side only.
 */
export function createOpenAiLlmAdapter(_deps: OpenAiLlmDeps): LlmProviderPort {
  return {
    provider: 'openai',
    complete(_request: CompletionRequest): Promise<CompletionResponse> {
      throw new Error('openAiLlm.complete: not implemented')
    },
    stream(_request: CompletionRequest): AsyncIterable<StreamChunk> {
      throw new Error('openAiLlm.stream: not implemented')
    },
    generateObject(_request: ObjectRequest): Promise<ObjectResponse> {
      throw new Error('openAiLlm.generateObject: not implemented')
    },
    streamObject(_request: ObjectRequest): AsyncIterable<StreamChunk> {
      throw new Error('openAiLlm.streamObject: not implemented')
    },
    listModels(): Promise<readonly ModelDescriptor[]> {
      throw new Error('openAiLlm.listModels: not implemented')
    },
  }
}
