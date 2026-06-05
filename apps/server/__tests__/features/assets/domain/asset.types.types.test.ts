import { expectTypeOf } from 'vitest'
import type {
  Asset,
  AssetId,
  ContentHash,
  PresignedUpload,
  StoredObject,
  UploadResult,
} from '@/features/assets/domain/asset.types'
import type { AssetRepositoryPort } from '@/features/assets/domain/ports/asset-repository.port'
import type { ObjectStorePort } from '@/features/assets/domain/ports/object-store.port'

// Branded ids reject raw strings (catches accidental untyped id passing).
expectTypeOf<string>().not.toMatchTypeOf<AssetId>()
expectTypeOf<string>().not.toMatchTypeOf<ContentHash>()
// ...but a branded id IS a string structurally.
expectTypeOf<ContentHash>().toMatchTypeOf<string>()

// An asset is content-addressed: it carries the dedup hash, never the raw bytes.
expectTypeOf<Asset>().toHaveProperty('contentHash').toEqualTypeOf<ContentHash>()
expectTypeOf<Asset>().not.toHaveProperty('bytes')

// The dedup lookup is keyed on (owner, content hash).
expectTypeOf<AssetRepositoryPort['findByContentHash']>().returns.resolves.toEqualTypeOf<Asset | null>()

// The object store is addressed by content hash + mints presigned grants (bytes never proxy here).
expectTypeOf<ObjectStorePort['put']>().parameters.toEqualTypeOf<[ContentHash, string, Uint8Array]>()
expectTypeOf<ObjectStorePort>().toHaveProperty('presignedUploadUrl')
expectTypeOf<StoredObject>().toHaveProperty('contentHash').toEqualTypeOf<ContentHash>()

// The upload result flags whether dedup short-circuited the store write.
expectTypeOf<UploadResult>().toHaveProperty('deduplicated').toEqualTypeOf<boolean>()

// A presigned upload signs against a fixed content hash + required headers.
expectTypeOf<PresignedUpload>().toHaveProperty('contentHash').toEqualTypeOf<ContentHash>()
expectTypeOf<PresignedUpload>()
  .toHaveProperty('requiredHeaders')
  .toEqualTypeOf<Readonly<Record<string, string>>>()
