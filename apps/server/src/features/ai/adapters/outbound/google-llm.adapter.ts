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

export interface GoogleLlmDeps {
  /** The Google API key is resolved through the secrets seam — never `process.env`, never the client. */
  secrets: SecretsProvider
}

/**
 * Google (Gemini) `LlmProviderPort`. Future impl: call the `generateContent` / `streamGenerateContent`
 * endpoints, translate roles onto Gemini's `contents`/`parts`, parse the streamed candidates into
 * normalized {@link StreamChunk}s, use response-schema for `generateObject`. The `@google/genai`
 * dependency is NOT added in the skeleton — only described here.
 *
 * SKELETON: implements {@link LlmProviderPort} with `not implemented` throws. The key would be read
 * via `deps.secrets.require('GOOGLE_API_KEY')` inside the real methods — held server-side only.
 */
export function createGoogleLlmAdapter(_deps: GoogleLlmDeps): LlmProviderPort {
  return {
    provider: 'google',
    complete(_request: CompletionRequest): Promise<CompletionResponse> {
      throw new Error('googleLlm.complete: not implemented')
    },
    stream(_request: CompletionRequest): AsyncIterable<StreamChunk> {
      throw new Error('googleLlm.stream: not implemented')
    },
    generateObject(_request: ObjectRequest): Promise<ObjectResponse> {
      throw new Error('googleLlm.generateObject: not implemented')
    },
    streamObject(_request: ObjectRequest): AsyncIterable<StreamChunk> {
      throw new Error('googleLlm.streamObject: not implemented')
    },
    listModels(): Promise<readonly ModelDescriptor[]> {
      throw new Error('googleLlm.listModels: not implemented')
    },
  }
}
