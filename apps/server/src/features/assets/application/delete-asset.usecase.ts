import type { AssetId } from '../domain/asset.types'
import type { AssetRepositoryPort } from '../domain/ports/asset-repository.port'
import type { ObjectStorePort } from '../domain/ports/object-store.port'

export interface DeleteAssetDeps {
  repository: AssetRepositoryPort
  store: ObjectStorePort
}

/**
 * Delete a logical asset: drop the metadata row, then — only when no other logical asset references
 * the same content hash (`countReferences === 0`) — delete the underlying object. Dedup means the
 * shared blob outlives any single reference. Maps a missing asset to `AssetNotFoundError`.
 *
 * SKELETON: throws `not implemented`.
 */
export type DeleteAssetUseCase = (id: AssetId) => Promise<void>

export function createDeleteAssetUseCase(_deps: DeleteAssetDeps): DeleteAssetUseCase {
  return () => {
    throw new Error('deleteAsset: not implemented')
  }
}
