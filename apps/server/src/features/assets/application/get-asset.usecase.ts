import type { AssetDownload, AssetId } from '../domain/asset.types'
import type { AssetRepositoryPort } from '../domain/ports/asset-repository.port'
import type { ObjectStorePort } from '../domain/ports/object-store.port'

export interface GetAssetDeps {
  repository: AssetRepositoryPort
  store: ObjectStorePort
}

/**
 * Resolve an asset id to a short-lived signed download URL (clients render bytes straight from object
 * storage rather than proxying through the app). Maps a missing asset to `AssetNotFoundError`.
 *
 * SKELETON: throws `not implemented`.
 */
export type GetAssetUseCase = (id: AssetId) => Promise<AssetDownload>

export function createGetAssetUseCase(_deps: GetAssetDeps): GetAssetUseCase {
  return () => {
    throw new Error('getAsset: not implemented')
  }
}
