import type { Photo, SearchStockPhotosOptions } from '../stock-photo.types'

/** Searches a stock-photo provider and returns normalized `Photo`s (public CDN URLs, no key). */
export interface StockPhotoSearchPort {
  search(query: string, options: SearchStockPhotosOptions): Promise<Photo[]>
}
