export type StockPhotoOrientation = 'landscape' | 'portrait' | 'square'

/** A single normalized stock photo. `url` is a public CDN URL (no key) the client downloads directly. */
export interface Photo {
  url: string
  width: number
  height: number
  alt?: string
  provider: string
}

export interface SearchStockPhotosOptions {
  orientation?: StockPhotoOrientation
  perPage?: number
}
