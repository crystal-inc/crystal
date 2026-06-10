import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type { StockPhotoSearchPort } from '../../domain/ports/stock-photo-search.port'
import type { Photo, SearchStockPhotosOptions } from '../../domain/stock-photo.types'
import { NoStockPhotoProviderError } from '../../domain/stock-photo.errors'
import { createPexelsAdapter } from './pexels.adapter'
import { createUnsplashAdapter } from './unsplash.adapter'

export interface ProviderSelectingDeps {
  secrets: SecretsProvider
  fetchImpl?: typeof globalThis.fetch
}

/**
 * The composite `StockPhotoSearchPort` registered for the feature. It picks whichever provider has
 * a key configured (Pexels preferred, Unsplash as fallback) by consulting the `SecretsProvider`. If
 * NEITHER key is present, it throws a clear `NoStockPhotoProviderError` (503) so callers/tests get a
 * stable code instead of a generic 500. Provider selection happens per call (cheap — a `get`), so a
 * key added at runtime is picked up without a restart.
 */
export function createProviderSelectingAdapter(deps: ProviderSelectingDeps): StockPhotoSearchPort {
  const { secrets, fetchImpl } = deps
  return {
    async search(query: string, options: SearchStockPhotosOptions): Promise<Photo[]> {
      if (secrets.get('PEXELS_API_KEY') !== undefined) {
        return createPexelsAdapter({ secrets, fetchImpl }).search(query, options)
      }
      if (secrets.get('UNSPLASH_ACCESS_KEY') !== undefined) {
        return createUnsplashAdapter({ secrets, fetchImpl }).search(query, options)
      }
      throw new NoStockPhotoProviderError(
        'No stock photo provider configured. Set PEXELS_API_KEY or UNSPLASH_ACCESS_KEY.',
      )
    },
  }
}
