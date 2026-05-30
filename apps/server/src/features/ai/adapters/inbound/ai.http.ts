import type { AwilixContainer } from 'awilix'
import { ORPCError, os } from '@orpc/server'
import { AppError } from '../../../../shared/errors/base-error'
import type { ListModelsUseCase } from '../../application/list-models.usecase'
import type { ProxyCompletionUseCase } from '../../application/proxy-completion.usecase'
import type { StreamCompletionUseCase } from '../../application/stream-completion.usecase'

/**
 * The oRPC context for the ai router: the per-request Awilix scope. The verified `Principal`
 * (attached upstream by the auth principal hook) becomes the `actorId` the rate limiter + usage
 * metering are scoped to once auth is wired — so the secret stays server-side and every proxied call
 * is attributed to a real user.
 */
export interface AiRouterContext {
  scope: AwilixContainer
  /** Set once the request-scoped principal hook is installed; the proxy attributes usage to it. */
  actorId?: string
}

const base = os.$context<AiRouterContext>()

/**
 * Contract-first router for the ai BFF proxy, mirroring `capture.http.ts`'s error-mapping shape:
 * resolve the use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError`
 * carrying the SAME stable `code` + HTTP status.
 *
 * STREAMING-READY: `stream` resolves a use-case returning `AsyncIterable<StreamChunk>`. oRPC supports
 * async-generator/event-iterator handlers; the transport relays the chunks to the client as SSE. The
 * skeleton returns the iterable as-is — the concrete SSE wiring lands when ai is mounted.
 *
 * SKELETON: handlers resolve inert use-cases, and a proper oRPC CONTRACT (zod schemas in
 * `@repo/api-contracts`) is intentionally not authored yet. NOT mounted by the transport (see
 * `main/compose.ts`).
 */
export function buildAiRouter() {
  return base.router({
    complete: base.handler(async ({ context }) => {
      const proxy = context.scope.resolve<ProxyCompletionUseCase>('proxyCompletionUseCase')
      return withErrorMapping(() =>
        proxy({
          actorId: context.actorId ?? '',
          request: {
            provider: 'anthropic',
            model: '' as never,
            messages: [],
            params: { maxTokens: 0 },
            requestId: '' as never,
          },
        }),
      )
    }),
    stream: base.handler(({ context }) => {
      const stream = context.scope.resolve<StreamCompletionUseCase>('streamCompletionUseCase')
      // Streaming path: the use-case returns an AsyncIterable the transport relays as SSE.
      return stream({
        actorId: context.actorId ?? '',
        request: {
          provider: 'anthropic',
          model: '' as never,
          messages: [],
          params: { maxTokens: 0 },
          requestId: '' as never,
        },
      })
    }),
    listModels: base.handler(async ({ context }) => {
      const listModels = context.scope.resolve<ListModelsUseCase>('listModelsUseCase')
      return withErrorMapping(() => listModels())
    }),
  })
}

/** Map a thrown domain `AppError` onto an `ORPCError` with the same stable code + status. */
async function withErrorMapping<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof AppError) {
      throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
    }
    throw err
  }
}

export type AiRouter = ReturnType<typeof buildAiRouter>
