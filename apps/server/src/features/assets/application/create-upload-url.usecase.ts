import type { ContentHash, OwnerId, PresignedUpload } from '../domain/asset.types'
import type { AssetRepositoryPort } from '../domain/ports/asset-repository.port'
import type { AssetValidatorPort } from '../domain/ports/asset-validator.port'
import type { ObjectStorePort } from '../domain/ports/object-store.port'

export interface CreateUploadUrlDeps {
  validator: AssetValidatorPort
  store: ObjectStorePort
  repository: AssetRepositoryPort
}

/**
 * Direct-to-storage upload (large files): the CLIENT computes the content hash + size, the server
 * validates mime/size and — on a dedup hit — can short-circuit to the existing asset. Otherwise it
 * mints a {@link PresignedUpload} signed against the fixed key + hash + size + mime, so the storage
 * backend rejects any payload that diverges from what the server approved. The client PUTs bytes
 * straight to storage, then calls a finalize step (a separate `uploadAsset`-style commit).
 *
 * SKELETON: throws `not implemented`.
 */
export type CreateUploadUrlUseCase = (input: CreateUploadUrlInput) => Promise<PresignedUpload>

export interface CreateUploadUrlInput {
  ownerId: OwnerId
  /** Client-computed SHA-256 of the bytes about to be uploaded (the signed dedup key). */
  contentHash: ContentHash
  mimeType: string
  byteSize: number
  filename: string | null
}

export function createCreateUploadUrlUseCase(_deps: CreateUploadUrlDeps): CreateUploadUrlUseCase {
  return () => {
    throw new Error('createUploadUrl: not implemented')
  }
}
