/**
 * Assets domain types — uploaded image/file storage with content-hash dedup + presigned uploads.
 * This feature owns binary asset lifecycle: validate → hash → dedupe → store, plus direct-to-storage
 * presigned upload URLs so large files never proxy through the app server.
 *
 * SKELETON: type definitions only. No runtime logic lives here. These shapes are the neutral
 * vocabulary the use-cases + ports speak; concrete adapters (S3 object store, Postgres metadata)
 * map their wire/storage formats onto these at the boundary.
 *
 * ── Content-addressed dedup ───────────────────────────────────────────────────────────────────────
 * Identical bytes hash to the same {@link ContentHash} (SHA-256). The repository is keyed on that
 * hash, so re-uploading the same image returns the EXISTING {@link Asset} instead of storing a
 * duplicate object — one stored blob, many logical references. The presigned-upload contract signs a
 * fixed key + content hash so the storage backend rejects any payload that doesn't match what the
 * server approved.
 */

/** Opaque, stable asset id (the logical reference; many ids may point at one content hash). Branded. */
export type AssetId = string & { readonly __brand: 'AssetId' }

/** Lowercase hex SHA-256 of the asset bytes — the content-address dedup key. Branded. */
export type ContentHash = string & { readonly __brand: 'ContentHash' }

/** The actor (user/agent) that owns / uploaded an asset. */
export type OwnerId = string & { readonly __brand: 'OwnerId' }

/** Stored metadata for one logical asset. The bytes live in object storage keyed by `contentHash`. */
export interface Asset {
  id: AssetId
  ownerId: OwnerId
  /** Dedup key — identical bytes share one stored object. */
  contentHash: ContentHash
  /** IANA media type (e.g. `image/png`), validated at upload. */
  mimeType: string
  /** Size in bytes. */
  byteSize: number
  /** Original client-supplied filename (display only; never trusted for the storage key). */
  filename: string | null
  /** Intrinsic pixel dimensions for raster/vector images, when known. */
  width: number | null
  height: number | null
  createdAt: number
}

/** Inputs to upload an asset's bytes through the server (small files; large ones use presigned URLs). */
export interface UploadRequest {
  ownerId: OwnerId
  mimeType: string
  byteSize: number
  filename: string | null
  /** The raw bytes (server-proxied path). Presigned uploads carry no bytes here. */
  bytes: Uint8Array
}

/** Result of an upload — the stored (or deduped-to-existing) asset + whether it was a new object. */
export interface UploadResult {
  asset: Asset
  /** True when the content hash already existed and the bytes were NOT re-stored (dedup hit). */
  deduplicated: boolean
}

/** A reference to an object in storage, addressed by its content hash. */
export interface StoredObject {
  contentHash: ContentHash
  mimeType: string
  byteSize: number
}

/**
 * A direct-to-storage upload grant: the client PUTs bytes straight to `uploadUrl`, then calls back to
 * finalize the {@link Asset}. The URL is signed against a fixed key + content hash + size + mime, so
 * the storage backend rejects any payload that diverges from what the server approved.
 */
export interface PresignedUpload {
  assetId: AssetId
  contentHash: ContentHash
  /** Pre-signed PUT URL the client uploads to directly. */
  uploadUrl: string
  /** Headers the client MUST send for the signature to match (Content-Type, checksum, …). */
  requiredHeaders: Readonly<Record<string, string>>
  /** Epoch ms the URL stops working. */
  expiresAt: number
}

/** A short-lived signed URL to read an asset's bytes (rendered straight from object storage). */
export interface AssetDownload {
  assetId: AssetId
  downloadUrl: string
  expiresAt: number
}

/** Outcome of validating an upload's mime/size before any storage work. */
export interface ValidationResult {
  ok: boolean
  /** Set when `ok === false` — which check failed (drives `AssetTooLargeError` / `UnsupportedMediaTypeError`). */
  reason: 'too-large' | 'unsupported-media-type' | null
}
