import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import { ProviderError, RateLimitError } from '../../domain/ai.errors'
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResponse,
  FinishReason,
  ModelDescriptor,
  ModelId,
  ObjectRequest,
  ObjectResponse,
  StreamChunk,
  TokenUsage,
  ToolCall,
} from '../../domain/ai.types'
import type { LlmProviderPort } from '../../domain/ports/llm-provider.port'

/**
 * The kimi-for-coding endpoint. PINNED here rather than read from config: §25.1:4163 requires the
 * model route to be frozen and measurable by preflight, and a per-environment base URL would mean
 * two deployments could claim the same manifest hash while talking to different upstreams.
 */
export const MOONSHOT_BASE_URL = 'https://api.kimi.com/coding'

/** Upstream gates on this; the default agent string is rejected. */
export const MOONSHOT_USER_AGENT = 'KimiCLI/1.3'

/** The one model this adapter is pinned to. Adding a model is a deliberate, reviewable change. */
export const MOONSHOT_PINNED_MODEL = 'kimi-k2.5' as ModelId

const MOONSHOT_MODELS: readonly ModelDescriptor[] = Object.freeze([
  Object.freeze({
    id: MOONSHOT_PINNED_MODEL,
    provider: 'moonshot',
    displayName: 'Kimi K2.5',
    contextWindow: 256_000,
    capabilities: Object.freeze({
      streaming: true,
      tools: true,
      structuredOutput: true,
      vision: false,
    }),
  }),
])

/** Minimal `fetch` surface, injected so the adapter is testable without a network or a key. */
export type FetchLike = (
  input: string,
  init: {
    method: string
    headers: Record<string, string>
    body: string
  },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

export interface MoonshotLlmDeps {
  /** The Moonshot API key is resolved through the secrets seam — never `process.env`, never the client. */
  secrets: SecretsProvider
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike
  /** Test seam only. Production always uses the pinned {@link MOONSHOT_BASE_URL}. */
  baseUrl?: string
}

/** The OpenAI-compatible response fields this adapter reads. Everything else is ignored. */
interface MoonshotCompletionBody {
  choices?: readonly {
    message?: {
      content?: string | null
      tool_calls?: readonly {
        id?: string
        function?: { name?: string; arguments?: string }
      }[]
    }
    finish_reason?: string | null
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

function mapFinishReason(raw: string | null | undefined): FinishReason {
  switch (raw) {
    case 'stop':
      return 'stop'
    case 'length':
      return 'length'
    case 'tool_calls':
      return 'toolCalls'
    case 'content_filter':
      return 'contentFilter'
    default:
      return 'stop'
  }
}

/**
 * Tool arguments arrive as a JSON STRING. Malformed JSON is a provider fault, not an empty argument
 * bag — swallowing it would let a tool run with no arguments and look successful.
 */
function parseToolArguments(
  raw: string | undefined,
  toolName: string,
): Readonly<Record<string, unknown>> {
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    throw new ProviderError(
      `moonshot returned unparsable arguments for tool ${toolName}: ${String(cause)}`,
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProviderError(
      `moonshot returned non-object arguments for tool ${toolName}`,
    )
  }
  return parsed as Record<string, unknown>
}

/**
 * `undefined` whenever the provider does not report a usable count — never zeroed, so
 * `priceCompletion` classifies the call as `costState: 'unknown'` instead of inventing a free call.
 */
function mapUsage(
  usage: MoonshotCompletionBody['usage'],
): TokenUsage | undefined {
  if (!usage) return undefined
  const prompt = usage.prompt_tokens
  const completion = usage.completion_tokens
  if (typeof prompt !== 'number' || typeof completion !== 'number') {
    return undefined
  }
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: usage.total_tokens ?? prompt + completion,
  }
}

function toWireMessages(messages: readonly ChatMessage[]) {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
    ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
    ...(message.name ? { name: message.name } : {}),
  }))
}

/**
 * Moonshot (Kimi) `LlmProviderPort`, spoken over the provider's OpenAI-compatible
 * chat-completions API with plain `fetch` — no SDK, so the server takes no vendor dependency to
 * serve one route.
 *
 * The key is read through the secrets seam INSIDE the call, so an unconfigured server fails with a
 * typed error at request time rather than at construction; the registry can still list the adapter.
 *
 * Only the non-streaming `complete` path and `listModels` are implemented — that is F0's "minimal
 * priced model call through the real server path" (§27:5055). `stream` / `generateObject` /
 * `streamObject` remain the pre-existing skeleton throws: they belong to the `ai` feature's own
 * delivery, not to the frontier program's priced-path gate.
 */
export function createMoonshotLlmAdapter(
  deps: MoonshotLlmDeps,
): LlmProviderPort {
  const baseUrl = deps.baseUrl ?? MOONSHOT_BASE_URL
  const doFetch: FetchLike =
    deps.fetch ??
    ((input, init) => fetch(input, init) as unknown as ReturnType<FetchLike>)

  return {
    provider: 'moonshot',

    async complete(request: CompletionRequest): Promise<CompletionResponse> {
      const apiKey = deps.secrets.require('MOONSHOT_API_KEY')

      const response = await doFetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
          'user-agent': MOONSHOT_USER_AGENT,
        },
        body: JSON.stringify({
          model: request.model,
          messages: toWireMessages(request.messages),
          max_tokens: request.params.maxTokens,
          ...(request.params.temperature !== undefined
            ? { temperature: request.params.temperature }
            : {}),
          ...(request.params.topP !== undefined
            ? { top_p: request.params.topP }
            : {}),
          ...(request.params.stop?.length
            ? { stop: [...request.params.stop] }
            : {}),
          ...(request.tools?.length
            ? {
                tools: request.tools.map((tool) => ({
                  type: 'function',
                  function: {
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                  },
                })),
              }
            : {}),
          stream: false,
        }),
      })

      const raw = await response.text()
      if (!response.ok) {
        // 429 is separated because it is retryable at a different layer; every other status is a
        // provider fault the caller must see, never a silently empty completion.
        if (response.status === 429) {
          throw new RateLimitError(`moonshot rate limited the request: ${raw}`)
        }
        throw new ProviderError(
          `moonshot completion failed with status ${response.status}: ${raw}`,
        )
      }

      let body: MoonshotCompletionBody
      try {
        body = JSON.parse(raw) as MoonshotCompletionBody
      } catch (cause) {
        throw new ProviderError(
          `moonshot returned a non-JSON completion body: ${String(cause)}`,
        )
      }

      const choice = body.choices?.[0]
      if (!choice) {
        throw new ProviderError('moonshot returned no completion choice')
      }

      const toolCalls: ToolCall[] = (choice.message?.tool_calls ?? []).map(
        (call, index) => {
          const name = call.function?.name
          if (!name) {
            throw new ProviderError(
              `moonshot tool call ${index} is missing a function name`,
            )
          }
          return {
            id: call.id ?? `${request.requestId}-tool-${index}`,
            name,
            arguments: parseToolArguments(call.function?.arguments, name),
          }
        },
      )

      const usage = mapUsage(body.usage)
      return {
        requestId: request.requestId,
        provider: 'moonshot',
        model: request.model,
        content: choice.message?.content ?? '',
        toolCalls,
        finishReason: mapFinishReason(choice.finish_reason),
        // Absent stays absent all the way to pricing.
        ...(usage ? { usage } : {}),
      }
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
      return Promise.resolve(MOONSHOT_MODELS)
    },
  }
}
