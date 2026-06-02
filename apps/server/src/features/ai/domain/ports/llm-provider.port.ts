import type {
  CompletionRequest,
  CompletionResponse,
  ModelDescriptor,
  ObjectRequest,
  ObjectResponse,
  ProviderId,
  StreamChunk,
} from '../ai.types'

/**
 * The single-provider seam. One adapter per provider family (Anthropic, OpenAI, Google, Moonshot);
 * the use-cases never know which concrete provider answered — they hold a `LlmProviderPort` resolved
 * from the registry by {@link ProviderId}. Adding a provider is a new adapter behind this port.
 *
 * The provider credential is resolved by the ADAPTER through the `SecretsProvider` seam (never read
 * from `process.env`, never embedded in this port). The client therefore never holds a key — it
 * calls the inbound endpoint, the adapter proxies with the server-side key, the client gets the
 * RESULT (BFF proxy pattern).
 *
 * SKELETON: interface only.
 */
export interface LlmProviderPort {
  /** Provider this adapter speaks for (used by the registry to route by `ProviderId`). */
  readonly provider: ProviderId

  /** A single, non-streaming chat completion. */
  complete(request: CompletionRequest): Promise<CompletionResponse>

  /**
   * A streaming chat completion. Returns an `AsyncIterable` of {@link StreamChunk}s — text deltas +
   * tool-call deltas, terminated by one `kind: 'done'`. The adapter owns the provider's SSE parsing;
   * the caller just `for await`s the normalized chunks.
   */
  stream(request: CompletionRequest): AsyncIterable<StreamChunk>

  /** A structured-output (JSON-mode) completion constrained to the request schema. */
  generateObject(request: ObjectRequest): Promise<ObjectResponse>

  /** A streaming structured-output completion (partial-object deltas as `StreamChunk`s). */
  streamObject(request: ObjectRequest): AsyncIterable<StreamChunk>

  /** The models this provider exposes (drives the unified `listModels` use-case). */
  listModels(): Promise<readonly ModelDescriptor[]>
}

/**
 * Resolves the right `LlmProviderPort` by `ProviderId`, so the proxy use-cases stay generic over the
 * configured provider set. Only providers whose credential is present are registered; an absent
 * provider returns `undefined` (the use-case maps that to `ProviderNotConfiguredError`).
 */
export interface ProviderRegistryPort {
  get(provider: ProviderId): LlmProviderPort | undefined
  list(): readonly ProviderId[]
}
