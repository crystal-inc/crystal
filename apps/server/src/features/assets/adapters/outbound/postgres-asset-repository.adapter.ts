import type { Logger } from 'pino'
import type { Asset, AssetId, ContentHash, OwnerId } from '../../domain/asset.types'
import type { AssetRepositoryPort } from '../../domain/ports/asset-repository.port'

export interface PostgresAssetRepositoryDeps {
  logger?: Logger
}

/**
 * Postgres-backed `AssetRepositoryPort`. Future impl: a `(owner_id, content_hash)` unique index gives
 * the dedup lookup for free; `countReferences` queries how many logical rows point at a hash before
 * the object is GC'd. Placeholder for the real DB wiring (no `pg`/Prisma dependency added yet).
 *
 * SKELETON: throws `not implemented`.
 */
export function createPostgresAssetRepositoryAdapter(
  _deps: PostgresAssetRepositoryDeps,
): AssetRepositoryPort {
  return {
    findById(_id: AssetId): Promise<Asset | null> {
      throw new Error('assetRepository.findById: not implemented')
    },
    findByContentHash(_ownerId: OwnerId, _contentHash: ContentHash): Promise<Asset | null> {
      throw new Error('assetRepository.findByContentHash: not implemented')
    },
    create(_asset: Asset): Promise<Asset> {
      throw new Error('assetRepository.create: not implemented')
    },
    delete(_id: AssetId): Promise<void> {
      throw new Error('assetRepository.delete: not implemented')
    },
    countReferences(_contentHash: ContentHash): Promise<number> {
      throw new Error('assetRepository.countReferences: not implemented')
    },
    listForOwner(_ownerId: OwnerId): Promise<readonly Asset[]> {
      throw new Error('assetRepository.listForOwner: not implemented')
    },
  }
}
