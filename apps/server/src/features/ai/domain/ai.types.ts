/**
 * AI domain types — the provider-neutral vocabulary for the BFF (backend-for-frontend) proxy seam
 * over LLM providers. This feature is the SECURE boundary the client talks to instead of a provider
 * directly: the client never holds a provider key, the server reads it through `SecretsProvider` and
 * proxies the call, returning only the RESULT (or a stream of result chunks).
 *
 * SKELETON: type definitions only. No runtime logic lives here. These shapes are the unified request/
 * response contract the use-cases + ports speak; per-provider adapters (Anthropic, OpenAI, Google,
 * Moonshot) translate their wire format onto these at the boundary — so swapping or adding a provider
 * is a new adapter, zero use-case changes.
 *
 * ── Provider stays behind the port ────────────────────────────────────────────────────────────────
 * No provider SDK type appears in any port signature. A completion is described by {@link
 * CompletionRequest} / {@link CompletionResponse}; a stream is an `AsyncIterable<StreamChunk>` of
 * opaque-to-the-caller delta events. The transport (SSE today) and the provider mechanism live
 * entirely inside the adapters.
 */

/** Identifier of an LLM provider, e.g. `anthropic` | `openai` | `google` | `moonshot`. Branded. */
export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'moonshot'
  | (string & { readonly __brand?: 'ProviderId' })

/** Opaque, provider-qualified model identifier (e.g. `claude-opus-4`, `gpt-5`). Branded. */
export type ModelId = string & { readonly __brand: 'ModelId' }

/** Stable id correlating a proxied request across logs, usage metering, and the record buffer. */
export type RequestId = string & { readonly __brand: 'RequestId' }

/** Conversation role for a single message in a completion request. */
export type MessageRole = 'system' | 'user' | 'assistant' | 'tool'

/** One message in the prompt. `content` is plain text at this layer; multimodal parts are a future concern. */
export interface ChatMessage {
  role: MessageRole
  content: string
  /** Set on `role: 'tool'` results — the id of the tool call this message answers. */
  toolCallId?: string
  /** Optional display/author name (provider-dependent; ignored by providers that don't support it). */
  name?: string
}

/** A declared tool the model may call (provider-neutral JSON-schema function shape). */
export interface ToolDefinition {
  name: string
  description: string
  /** JSON-schema for the tool's arguments — opaque object, validated by the caller/runtime. */
  parameters: Readonly<Record<string, unknown>>
}

/** A model-emitted request to invoke a declared tool. */
export interface ToolCall {
  id: string
  name: string
  /** Parsed/structured tool arguments (the adapter JSON-parses the provider's argument string). */
  arguments: Readonly<Record<string, unknown>>
}

/** Knobs shared by completion + structured-output requests. */
export interface SamplingParams {
  /** Hard cap on generated tokens. */
  maxTokens: number
  /** 0–1ish creativity knob; provider clamps to its own range. */
  temperature?: number
  topP?: number
  /** Provider stop sequences. */
  stop?: readonly string[]
}

/** A non-streaming completion request — the unified shape every provider adapter consumes. */
export interface CompletionRequest {
  provider: ProviderId
  model: ModelId
  messages: readonly ChatMessage[]
  params: SamplingParams
  /** Tools the model may call; empty/absent for plain text generation. */
  tools?: readonly ToolDefinition[]
  /** Correlates this request across logs/usage/records. */
  requestId: RequestId
}

/**
 * A structured-output request: like {@link CompletionRequest} but the model is constrained to emit
 * JSON matching `schema`. Adapters map this to the provider's native JSON-mode / tool-forcing.
 */
export interface ObjectRequest extends CompletionRequest {
  /** JSON-schema the response object must satisfy (opaque; the caller validates the parsed result). */
  schema: Readonly<Record<string, unknown>>
}

/** Why the model stopped generating. */
export type FinishReason = 'stop' | 'length' | 'toolCalls' | 'contentFilter' | 'error'

/** Token accounting for one proxied call — fed to the billing feature's usage meter (via DI). */
export interface TokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** A completed, non-streaming response. */
export interface CompletionResponse {
  requestId: RequestId
  provider: ProviderId
  model: ModelId
  /** Final assistant text (may be empty when the turn produced only tool calls). */
  content: string
  /** Tool calls the model emitted, if any. */
  toolCalls: readonly ToolCall[]
  finishReason: FinishReason
  /**
   * ABSENT when the provider reported no usable token accounting.
   *
   * Optional rather than zeroed: a zero here is indistinguishable from a genuinely
   * free call, and §23.6:3918 forbids reporting a cost that cannot be proven. The
   * absence flows into `priceCompletion`, which classifies the call as
   * `costState: 'unknown'` and lets P2's ledger hold the reservation until
   * reconciliation.
   */
  usage?: TokenUsage
}

/** The parsed result of an {@link ObjectRequest}. `object` already satisfies the request `schema`. */
export interface ObjectResponse {
  requestId: RequestId
  provider: ProviderId
  model: ModelId
  /** The validated structured object. */
  object: Readonly<Record<string, unknown>>
  finishReason: FinishReason
  usage: TokenUsage
}

/**
 * One element of a streamed completion — the unit yielded by an `AsyncIterable<StreamChunk>`. The
 * adapter normalizes each provider's SSE event into one of these. A stream ends with a single
 * `kind: 'done'` chunk carrying the terminal usage + finish reason.
 */
export type StreamChunk =
  | { kind: 'textDelta'; requestId: RequestId; delta: string }
  | { kind: 'toolCallDelta'; requestId: RequestId; index: number; idDelta?: string; nameDelta?: string; argumentsDelta?: string }
  | { kind: 'done'; requestId: RequestId; finishReason: FinishReason; usage: TokenUsage }

/** Descriptor of a model exposed by a provider (from `listModels` — drives the client's model picker). */
export interface ModelDescriptor {
  id: ModelId
  provider: ProviderId
  displayName: string
  /** Max combined prompt+completion tokens. */
  contextWindow: number
  /** Coarse capability flags the UI gates on. */
  capabilities: ModelCapabilities
}

export interface ModelCapabilities {
  streaming: boolean
  tools: boolean
  structuredOutput: boolean
  vision: boolean
}
