import type { AwilixContainer } from 'awilix'
import { ORPCError, os } from '@orpc/server'
import { AppError } from '../../../../shared/errors/base-error'
import type { GetExportUseCase } from '../../application/get-export.usecase'
import type { RenderExportUseCase } from '../../application/render-export.usecase'

/**
 * The oRPC context for the exports router: the per-request Awilix scope. The verified `Principal`
 * (attached upstream by the auth principal hook) gates which documents the actor may export once auth
 * is wired.
 */
export interface ExportsRouterContext {
  scope: AwilixContainer
}

const base = os.$context<ExportsRouterContext>()

/**
 * Contract-first router for exports, mirroring `capture.http.ts`'s error-mapping shape: resolve the
 * use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError` with the same
 * stable `code` + HTTP status.
 *
 * `render` kicks off the job (sync for small single-target exports, async/queued for large batches —
 * the queue wiring lands in `platform/queue/`); `get` polls status + returns signed download refs.
 * Bytes download straight from the export store, not through this router.
 *
 * SKELETON: handlers resolve inert use-cases, and a proper oRPC CONTRACT (zod schemas in
 * `@repo/api-contracts`) is intentionally not authored yet. NOT mounted by the transport.
 */
export function buildExportsRouter() {
  return base.router({
    render: base.handler(async ({ context }) => {
      const render = context.scope.resolve<RenderExportUseCase>('renderExportUseCase')
      return withErrorMapping(() =>
        render({
          documentId: '' as never,
          targets: [],
          format: 'png',
          scale: 1,
        }),
      )
    }),
    get: base.handler(async ({ context }) => {
      const getExport = context.scope.resolve<GetExportUseCase>('getExportUseCase')
      return withErrorMapping(() => getExport('' as never))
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

export type ExportsRouter = ReturnType<typeof buildExportsRouter>
