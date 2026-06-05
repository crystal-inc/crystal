import type { Logger } from 'pino'
import type { ContentHash, StoredObject } from '../../domain/asset.types'
import type {
  ObjectStorePort,
  PresignedDownloadGrant,
  PresignedUploadInput,
  PresignedUploadGrant,
} from '../../domain/ports/object-store.port'

export interface S3ObjectStoreDeps {
  logger?: Logger
}

/**
 * Object-storage (S3) `ObjectStorePort`. Future impl: store bytes under a content-hash-derived key,
 * mint presigned PUT/GET URLs signed against key + checksum + size + content-type (so the backend
 * rejects a payload that diverges from what the server approved). Placeholder for the real wiring
 * (no AWS SDK dependency added yet); R2/GCS are sibling adapters behind the same port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createS3ObjectStoreAdapter(_deps: S3ObjectStoreDeps): ObjectStorePort {
  return {
    put(_contentHash: ContentHash, _mimeType: string, _bytes: Uint8Array): Promise<StoredObject> {
      throw new Error('objectStore.put: not implemented')
    },
    get(_contentHash: ContentHash): Promise<Uint8Array | null> {
      throw new Error('objectStore.get: not implemented')
    },
    exists(_contentHash: ContentHash): Promise<boolean> {
      throw new Error('objectStore.exists: not implemented')
    },
    delete(_contentHash: ContentHash): Promise<void> {
      throw new Error('objectStore.delete: not implemented')
    },
    presignedUploadUrl(_input: PresignedUploadInput): Promise<PresignedUploadGrant> {
      throw new Error('objectStore.presignedUploadUrl: not implemented')
    },
    presignedDownloadUrl(
      _contentHash: ContentHash,
      _ttlSeconds: number,
    ): Promise<PresignedDownloadGrant> {
      throw new Error('objectStore.presignedDownloadUrl: not implemented')
    },
  }
}
