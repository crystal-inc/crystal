import type { AwilixContainer } from 'awilix'
import { implement, ORPCError } from '@orpc/server'
import { apiContract } from '@repo/api-contracts'
import { AppError } from '../../../../shared/errors/base-error'
import type { CaptureWebPageUseCase } from '../../application/capture-web-page.usecase'

const os = implement(apiContract.capture)

/**
 * Contract-first oRPC router for the capture feature. Resolves the use-case from the container per
 * request and maps any thrown domain `AppError` onto an `ORPCError` carrying the SAME stable `code`
 * and HTTP status, so transport responses are predictable for clients/tests.
 *
 * Derived RPC route (RPCHandler under prefix `/rpc`): `POST /rpc/renderWebLayers`
 *   request  body: {"json": <input>}
 *   success  body: {"json": <CaptureResult>}            status 200
 *   error    body: {"json": {"defined":false,"code","status","message"}}  status = err.httpStatus
 */
export function buildCaptureRouter(container: AwilixContainer) {
  return os.router({
    renderWebLayers: os.renderWebLayers.handler(async ({ input }) => {
      const captureWebPage = container.resolve<CaptureWebPageUseCase>('captureWebPageUseCase')
      try {
        return await captureWebPage(input)
      } catch (err) {
        if (err instanceof AppError) {
          throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
        }
        throw err
      }
    }),
  })
}

export type CaptureRouter = ReturnType<typeof buildCaptureRouter>
