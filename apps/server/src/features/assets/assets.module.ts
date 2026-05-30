import { asFunction, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import { createPolicyAssetValidatorAdapter } from './adapters/outbound/policy-asset-validator.adapter'
import { createPostgresAssetRepositoryAdapter } from './adapters/outbound/postgres-asset-repository.adapter'
import { createS3ObjectStoreAdapter } from './adapters/outbound/s3-object-store.adapter'
import { createCreateUploadUrlUseCase } from './application/create-upload-url.usecase'
import { createDeleteAssetUseCase } from './application/delete-asset.usecase'
import { createGetAssetUseCase } from './application/get-asset.usecase'
import { createUploadAssetUseCase } from './application/upload-asset.usecase'

/**
 * Wire the assets feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and the
 * router is NOT mounted by the transport. Every adapter/use-case throws `not implemented`, so the
 * running server is unaffected until assets is implemented.
 *
 * Lifetimes: the object store + repository hold per-PROCESS connections (S3 client, DB pool), so they
 * are SINGLETON; the validator is a stateless policy, also SINGLETON. Use-cases are SCOPED (built per
 * request, pick up the scoped logger).
 */
export function registerAssetsModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters — process-lived resources → SINGLETON
    objectStore: asFunction(({ logger }: { logger: Logger }) =>
      createS3ObjectStoreAdapter({ logger }),
    ).singleton(),
    assetRepository: asFunction(({ logger }: { logger: Logger }) =>
      createPostgresAssetRepositoryAdapter({ logger }),
    ).singleton(),
    assetValidator: asFunction(() => createPolicyAssetValidatorAdapter()).singleton(),

    // use-cases (close over the ports above) → SCOPED
    uploadAssetUseCase: asFunction(({ assetValidator, objectStore, assetRepository }) =>
      createUploadAssetUseCase({
        validator: assetValidator,
        store: objectStore,
        repository: assetRepository,
      }),
    ).scoped(),
    createUploadUrlUseCase: asFunction(({ assetValidator, objectStore, assetRepository }) =>
      createCreateUploadUrlUseCase({
        validator: assetValidator,
        store: objectStore,
        repository: assetRepository,
      }),
    ).scoped(),
    getAssetUseCase: asFunction(({ assetRepository, objectStore }) =>
      createGetAssetUseCase({ repository: assetRepository, store: objectStore }),
    ).scoped(),
    deleteAssetUseCase: asFunction(({ assetRepository, objectStore }) =>
      createDeleteAssetUseCase({ repository: assetRepository, store: objectStore }),
    ).scoped(),
  })
}
