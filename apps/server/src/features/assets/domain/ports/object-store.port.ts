import type { ContentHash, StoredObject } from '../asset.types'

/**
 * The binary blob store seam — object storage (S3/R2/GCS) addressed by {@link ContentHash}. Holds the
 * raw bytes; the {@link AssetRepositoryPort} holds the metadata that points at them. Swapping S3 for
 * another provider is a new adapter behind this port.
 *
 * SKELETON: interface only.
 */
export interface ObjectStorePort {
  /** Store bytes under their content hash. Idempotent — re-putting the same hash is a no-op. */
  put(contentHash: ContentHash, mimeType: string, bytes: Uint8Array): Promise<StoredObject>

  /** Read bytes back (server-proxied path; large reads prefer a presigned download URL). */
  get(contentHash: ContentHash): Promise<Uint8Array | null>

  /** True when an object already exists for this hash (drives the dedup check). */
  exists(contentHash: ContentHash): Promise<boolean>

  /** Remove an object. Called only when NO logical asset references the hash anymore. */
  delete(contentHash: ContentHash): Promise<void>

  /**
   * Mint a direct-to-storage PUT URL the client uploads to without proxying through the app. The URL
   * is signed against the fixed key (derived from the hash) + size + mime, so the backend rejects a
   * payload that diverges from what was approved.
   */
  presignedUploadUrl(input: PresignedUploadInput): Promise<PresignedUploadGrant>

  /** Mint a short-lived signed GET URL for reading the bytes directly from storage. */
  presignedDownloadUrl(contentHash: ContentHash, ttlSeconds: number): Promise<PresignedDownloadGrant>
}

export interface PresignedUploadInput {
  contentHash: ContentHash
  mimeType: string
  byteSize: number
  ttlSeconds: number
}

export interface PresignedUploadGrant {
  uploadUrl: string
  requiredHeaders: Readonly<Record<string, string>>
  expiresAt: number
}

export interface PresignedDownloadGrant {
  downloadUrl: string
  expiresAt: number
}
