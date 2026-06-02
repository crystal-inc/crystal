import type { UploadRequest, UploadResult } from '../domain/asset.types'
import type { AssetRepositoryPort } from '../domain/ports/asset-repository.port'
import type { AssetValidatorPort } from '../domain/ports/asset-validator.port'
import type { ObjectStorePort } from '../domain/ports/object-store.port'

export interface UploadAssetDeps {
  validator: AssetValidatorPort
  store: ObjectStorePort
  repository: AssetRepositoryPort
}

/**
 * Server-proxied upload (small files): validate mime/size → hash the bytes → dedupe against the
 * repository (return the existing asset on a hash hit, skipping the store write) → otherwise store
 * the object + record the metadata. Returns the {@link UploadResult} with a `deduplicated` flag.
 *
 * SKELETON: throws `not implemented`. No validation, hashing, storage, or dedup happen yet.
 */
export type UploadAssetUseCase = (request: UploadRequest) => Promise<UploadResult>

export function createUploadAssetUseCase(_deps: UploadAssetDeps): UploadAssetUseCase {
  return () => {
    throw new Error('uploadAsset: not implemented')
  }
}
