import { ORPCError } from '@orpc/server'
import { AppError } from '../../shared/errors/base-error'

/**
 * Inbound error boundary shared by EVERY oRPC router. A thrown domain `AppError` maps to an
 * `ORPCError` carrying the SAME stable `code` + HTTP status, so transport responses stay predictable
 * for clients/tests; anything that isn't ours rethrows unchanged (it surfaces as a generic 500 from
 * the oRPC handler).
 *
 * Single source of truth — feature routers call these wrappers instead of each hand-rolling the same
 * try/catch, so a new feature can't drift to a different error shape. Lives in `platform/` because
 * the mapping is framework glue (oRPC ↔ `AppError`), not feature logic; `platform` may import
 * `shared` (where the `AppError` hierarchy lives), so the dependency rule holds.
 */
function rethrowAsOrpc(err: unknown): never {
  if (err instanceof AppError) {
    throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
  }
  throw err
}

/**
 * Map errors from a UNARY handler body: wrap the use-case call, await + return its result, and
 * translate any thrown `AppError` on the way out.
 */
export async function withOrpcErrorMapping<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    rethrowAsOrpc(err)
  }
}

/**
 * Streaming counterpart. A streaming handler can't `await`-then-wrap its result (that would buffer
 * the whole stream), so the error boundary moves INTO the iteration: an `AppError` thrown while
 * opening the stream OR while producing chunks maps to the same `ORPCError` shape the unary path
 * uses. The `ai` router uses this for its `stream` proc so the SSE relay surfaces domain errors with
 * stable codes the moment they occur — same contract as the unary procs, no per-handler try/catch.
 */
export async function* withStreamErrorMapping<T>(
  source: () => AsyncIterable<T> | Promise<AsyncIterable<T>>,
): AsyncGenerator<T> {
  try {
    const iterable = await source()
    for await (const chunk of iterable) {
      yield chunk
    }
  } catch (err) {
    rethrowAsOrpc(err)
  }
}
