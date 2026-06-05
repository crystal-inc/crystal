import type { AwilixContainer } from 'awilix'
import { implement } from '@orpc/server'
import { apiContract } from '@repo/api-contracts'
import { withOrpcErrorMapping } from '../../../../platform/http/orpcError'
import type { CaptureWebPageUseCase } from '../../application/capture-web-page.usecase'

/** The oRPC context for this router: the per-request Awilix scope handed in by the transport. */
export interface CaptureRouterContext {
  scope: AwilixContainer
}

const os = implement(apiContract.capture).$context<CaptureRouterContext>()

/**
 * Contract-first oRPC router for the capture feature. Resolves the use-case from the per-REQUEST
 * Awilix scope (handed in as the oRPC `context.scope`) and maps any thrown domain `AppError` onto
 * an `ORPCError` carrying the SAME stable `code` and HTTP status, so transport responses are
 * predictable for clients/tests.
 *
 * This builds the capture SUB-router (`{ renderWebLayers }`); `main/router.ts` nests it under
 * `capture`, so the RPCHandler (prefix `/rpc`) serves `POST /rpc/capture/renderWebLayers`.
 *   request  body: {"json": <input>}
 *   success  body: {"json": <CaptureResult>}            status 200
 *   error    body: {"json": {"defined":false,"code","status","message"}}  status = err.httpStatus
 */
export function buildCaptureRouter() {
  return os.router({
    renderWebLayers: os.renderWebLayers.handler(async ({ input, context }) => {
      const captureWebPage = context.scope.resolve<CaptureWebPageUseCase>('captureWebPageUseCase')
      return withOrpcErrorMapping(() => captureWebPage(input))
    }),
  })
}

export type CaptureRouter = ReturnType<typeof buildCaptureRouter>
