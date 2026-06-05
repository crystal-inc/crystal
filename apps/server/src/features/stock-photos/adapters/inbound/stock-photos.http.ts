import type { AwilixContainer } from 'awilix'
import { implement, ORPCError } from '@orpc/server'
import { apiContract } from '@repo/api-contracts'
import { AppError } from '../../../../shared/errors/base-error'
import type { SearchStockPhotosUseCase } from '../../application/search-stock-photos.usecase'

/** The oRPC context for this router: the per-request Awilix scope handed in by the transport. */
export interface StockPhotosRouterContext {
  scope: AwilixContainer
}

const os = implement(apiContract.stockPhotos).$context<StockPhotosRouterContext>()

/**
 * Contract-first oRPC router for the stock-photos feature (the BFF proxy). Resolves the use-case
 * from the per-REQUEST Awilix scope and maps any thrown domain `AppError` onto an `ORPCError`
 * carrying the SAME stable `code` + HTTP status. The provider API keys never leave the server — the
 * client receives only public CDN photo URLs.
 *
 * This builds the stock-photos SUB-router (`{ searchStockPhotos }`); `main/router.ts` nests it
 * under `stockPhotos`, so the RPCHandler (prefix `/rpc`) serves `POST /rpc/stockPhotos/searchStockPhotos`.
 */
export function buildStockPhotosRouter() {
  return os.router({
    searchStockPhotos: os.searchStockPhotos.handler(async ({ input, context }) => {
      const searchStockPhotos = context.scope.resolve<SearchStockPhotosUseCase>('searchStockPhotosUseCase')
      try {
        return await searchStockPhotos(input)
      } catch (err) {
        if (err instanceof AppError) {
          throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
        }
        throw err
      }
    }),
  })
}

export type StockPhotosRouter = ReturnType<typeof buildStockPhotosRouter>
