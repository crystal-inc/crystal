import type { SearchStockPhotosResult } from '@repo/api-contracts'
import type { StockPhotoSearchPort } from '../domain/ports/stock-photo-search.port'
import type { SearchStockPhotosOptions } from '../domain/stock-photo.types'

export interface SearchStockPhotosDeps {
  stockPhotoSearch: StockPhotoSearchPort
}

export interface SearchStockPhotosInput {
  query: string
  orientation?: SearchStockPhotosOptions['orientation']
  perPage?: SearchStockPhotosOptions['perPage']
}

export type SearchStockPhotosUseCase = (input: SearchStockPhotosInput) => Promise<SearchStockPhotosResult>

export function createSearchStockPhotosUseCase(deps: SearchStockPhotosDeps): SearchStockPhotosUseCase {
  return async ({ query, orientation, perPage }) => {
    const photos = await deps.stockPhotoSearch.search(query, { orientation, perPage })
    return { photos }
  }
}
