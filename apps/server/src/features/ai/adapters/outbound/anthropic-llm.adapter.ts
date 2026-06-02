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

export interface AnthropicLlmDeps {
  /** The Anthropic API key is resolved through the secrets seam — never `process.env`, never the client. */
  secrets: SecretsProvider
}

/**
 * Anthropic (Claude) `LlmProviderPort`. Future impl: POST the unified {@link CompletionRequest} to the
 * Messages API, translate roles/tools onto Anthropic's wire shape, parse the SSE event stream into
 * normalized {@link StreamChunk}s, map `usage` onto {@link CompletionResponse}. The `@anthropic-ai/sdk`
 * dependency is NOT added in the skeleton — only described here.
 *
 * SKELETON: implements {@link LlmProviderPort} with `not implemented` throws. The key would be read
 * via `deps.secrets.require('ANTHROPIC_API_KEY')` inside the real methods — held server-side only.
 */
export function createAnthropicLlmAdapter(_deps: AnthropicLlmDeps): LlmProviderPort {
  return {
    provider: 'anthropic',
    complete(_request: CompletionRequest): Promise<CompletionResponse> {
      throw new Error('anthropicLlm.complete: not implemented')
    },
    stream(_request: CompletionRequest): AsyncIterable<StreamChunk> {
      throw new Error('anthropicLlm.stream: not implemented')
    },
    generateObject(_request: ObjectRequest): Promise<ObjectResponse> {
      throw new Error('anthropicLlm.generateObject: not implemented')
    },
    streamObject(_request: ObjectRequest): AsyncIterable<StreamChunk> {
      throw new Error('anthropicLlm.streamObject: not implemented')
    },
    listModels(): Promise<readonly ModelDescriptor[]> {
      throw new Error('anthropicLlm.listModels: not implemented')
    },
  }
}
