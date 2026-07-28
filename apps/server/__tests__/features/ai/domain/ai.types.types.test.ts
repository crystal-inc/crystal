import { expectTypeOf } from 'vitest'
import type {
  CompletionRequest,
  CompletionResponse,
  ModelDescriptor,
  ModelId,
  ObjectResponse,
  RequestId,
  StreamChunk,
  TokenUsage,
  ToolCall,
} from '@/features/ai/domain/ai.types'
import type { LlmProviderPort } from '@/features/ai/domain/ports/llm-provider.port'

// Branded ids are NOT assignable from a raw string (catches accidental untyped id passing).
expectTypeOf<string>().not.toMatchTypeOf<ModelId>()
expectTypeOf<string>().not.toMatchTypeOf<RequestId>()
// ...but a branded id IS a string at the structural level.
expectTypeOf<ModelId>().toMatchTypeOf<string>()

// The provider port's streaming methods expose an AsyncIterable of StreamChunk — never a provider type.
expectTypeOf<LlmProviderPort['stream']>().returns.toEqualTypeOf<AsyncIterable<StreamChunk>>()
expectTypeOf<LlmProviderPort['complete']>().returns.resolves.toEqualTypeOf<CompletionResponse>()

// StreamChunk is a discriminated union on `kind`; the terminal chunk carries usage + finish reason.
expectTypeOf<StreamChunk>().toHaveProperty('kind')
expectTypeOf<Extract<StreamChunk, { kind: 'textDelta' }>>().toHaveProperty('delta').toEqualTypeOf<string>()
expectTypeOf<Extract<StreamChunk, { kind: 'done' }>>().toHaveProperty('usage').toEqualTypeOf<TokenUsage>()

// A completion request carries the unified vocabulary (provider + model + messages + params).
expectTypeOf<CompletionRequest>().toHaveProperty('model').toEqualTypeOf<ModelId>()
expectTypeOf<CompletionRequest>().toHaveProperty('requestId').toEqualTypeOf<RequestId>()

// Responses carry token usage (fed to billing's usage meter) + structured tool calls.
// `usage` is OPTIONAL: a provider that reports no usable accounting must be
// distinguishable from one that reported a genuinely free call, because §23.6:3918
// forbids reporting a cost that cannot be proven. Absence flows into
// `priceCompletion`, which classifies the call as `costState: 'unknown'`.
expectTypeOf<CompletionResponse>()
  .toHaveProperty('usage')
  .toEqualTypeOf<TokenUsage | undefined>()
expectTypeOf<CompletionResponse>().toHaveProperty('toolCalls').toEqualTypeOf<readonly ToolCall[]>()
expectTypeOf<ObjectResponse>().toHaveProperty('object').toEqualTypeOf<Readonly<Record<string, unknown>>>()

// Model descriptors are pure metadata — never a credential.
expectTypeOf<ModelDescriptor>().toHaveProperty('id').toEqualTypeOf<ModelId>()
expectTypeOf<ModelDescriptor>().not.toHaveProperty('apiKey')
