import type { Asset, AssetId, ContentHash, OwnerId } from '../asset.types'

/**
 * Persists `Asset` METADATA (the logical references) — the dedup index lives here. The actual bytes
 * live in the {@link ObjectStorePort}. `findByContentHash` is the dedup lookup: when an upload's hash
 * already maps to a stored object, the upload use-case records a new logical reference (or returns
 * the existing one) instead of re-storing bytes. Postgres in prod, a stub in tests.
 *
 * SKELETON: interface only.
 */
export interface AssetRepositoryPort {
  findById(id: AssetId): Promise<Asset | null>

  /** Dedup lookup: has THIS owner already got an asset for these exact bytes? */
  findByContentHash(ownerId: OwnerId, contentHash: ContentHash): Promise<Asset | null>

  /** Record a new logical asset (pointing at an already-stored or freshly-stored content hash). */
  create(asset: Asset): Promise<Asset>

  /** Remove the metadata row. The caller decides whether the underlying object is now orphaned. */
  delete(id: AssetId): Promise<void>

  /** Count logical references to a content hash — used to decide if the object can be GC'd. */
  countReferences(contentHash: ContentHash): Promise<number>

  /** List an owner's assets (asset-browser UI). */
  listForOwner(ownerId: OwnerId): Promise<readonly Asset[]>
}
