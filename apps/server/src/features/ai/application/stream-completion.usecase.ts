import type { CompletionRequest, StreamChunk } from '../domain/ai.types'
import type { ProviderRegistryPort } from '../domain/ports/llm-provider.port'
import type { RateLimiterPort } from '../domain/ports/rate-limiter.port'

export interface StreamCompletionDeps {
  providers: ProviderRegistryPort
  rateLimiter: RateLimiterPort
}

/**
 * The streaming proxy entrypoint: same validate → rate-limit → resolve-provider flow as the
 * non-streaming path, but returns an `AsyncIterable<StreamChunk>` the inbound adapter relays to the
 * client as SSE. The terminal `kind: 'done'` chunk carries usage so metering happens after the last
 * delta. The provider key is read server-side by the adapter; the client never holds it.
 *
 * SKELETON: throws `not implemented`. (Sync throw — the iterable is never constructed in the stub.)
 */
export type StreamCompletionUseCase = (
  input: StreamCompletionInput,
) => AsyncIterable<StreamChunk>

export interface StreamCompletionInput {
  request: CompletionRequest
  /** The authenticated actor the rate limit + usage metering are scoped to. */
  actorId: string
}

export function createStreamCompletionUseCase(
  _deps: StreamCompletionDeps,
): StreamCompletionUseCase {
  return () => {
    throw new Error('streamCompletion: not implemented')
  }
}
