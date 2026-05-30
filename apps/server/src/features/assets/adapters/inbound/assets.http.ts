import type { AwilixContainer } from 'awilix'
import { ORPCError, os } from '@orpc/server'
import { AppError } from '../../../../shared/errors/base-error'
import type { CreateUploadUrlUseCase } from '../../application/create-upload-url.usecase'
import type { DeleteAssetUseCase } from '../../application/delete-asset.usecase'
import type { GetAssetUseCase } from '../../application/get-asset.usecase'
import type { UploadAssetUseCase } from '../../application/upload-asset.usecase'

/**
 * The oRPC context for the assets router: the per-request Awilix scope. The verified `Principal`
 * (attached upstream by the auth principal hook) becomes the asset `ownerId` once auth is wired.
 */
export interface AssetsRouterContext {
  scope: AwilixContainer
}

const base = os.$context<AssetsRouterContext>()

/**
 * Contract-first router for assets, mirroring `capture.http.ts`'s error-mapping shape: resolve the
 * use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError` with the same
 * stable `code` + HTTP status.
 *
 * The high-frequency byte transfer does NOT flow through this router: `createUploadUrl` hands the
 * client a presigned PUT URL it uploads to directly, and `getAsset` returns a presigned GET URL — so
 * the app server brokers grants, not bytes.
 *
 * SKELETON: handlers resolve inert use-cases, and a proper oRPC CONTRACT (zod schemas in
 * `@repo/api-contracts`) is intentionally not authored yet. NOT mounted by the transport.
 */
export function buildAssetsRouter() {
  return base.router({
    upload: base.handler(async ({ context }) => {
      const upload = context.scope.resolve<UploadAssetUseCase>('uploadAssetUseCase')
      return withErrorMapping(() =>
        upload({
          ownerId: '' as never,
          mimeType: '',
          byteSize: 0,
          filename: null,
          bytes: new Uint8Array(),
        }),
      )
    }),
    createUploadUrl: base.handler(async ({ context }) => {
      const createUploadUrl = context.scope.resolve<CreateUploadUrlUseCase>('createUploadUrlUseCase')
      return withErrorMapping(() =>
        createUploadUrl({
          ownerId: '' as never,
          contentHash: '' as never,
          mimeType: '',
          byteSize: 0,
          filename: null,
        }),
      )
    }),
    get: base.handler(async ({ context }) => {
      const getAsset = context.scope.resolve<GetAssetUseCase>('getAssetUseCase')
      return withErrorMapping(() => getAsset('' as never))
    }),
    delete: base.handler(async ({ context }) => {
      const deleteAsset = context.scope.resolve<DeleteAssetUseCase>('deleteAssetUseCase')
      return withErrorMapping(async () => {
        await deleteAsset('' as never)
        return { ok: true as const }
      })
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

export type AssetsRouter = ReturnType<typeof buildAssetsRouter>
