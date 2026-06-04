import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type { StockPhotoSearchPort } from '../../domain/ports/stock-photo-search.port'
import type { Photo, SearchStockPhotosOptions } from '../../domain/stock-photo.types'
import { StockPhotoSearchFailedError } from '../../domain/stock-photo.errors'

const UNSPLASH_SEARCH_URL = 'https://api.unsplash.com/search/photos'
const DEFAULT_PER_PAGE = 15

interface UnsplashPhoto {
  width: number
  height: number
  alt_description?: string | null
  description?: string | null
  urls: { raw?: string; full?: string; regular?: string; small?: string }
}

interface UnsplashSearchResponse {
  results?: UnsplashPhoto[]
}

export interface UnsplashDeps {
  secrets: SecretsProvider
  /** Injected for testing; defaults to the global fetch. */
  fetchImpl?: typeof globalThis.fetch
}

/**
 * Unsplash outbound adapter. Reads `UNSPLASH_ACCESS_KEY` through the `SecretsProvider` seam — never
 * `config` or `process.env` directly. The key rides the `Authorization: Client-ID …` header; only
 * the public CDN `url` is returned to the client. Unsplash uses `squarish` for the square
 * orientation, so we map ours onto theirs.
 */
export function createUnsplashAdapter(deps: UnsplashDeps): StockPhotoSearchPort {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  return {
    async search(query: string, options: SearchStockPhotosOptions): Promise<Photo[]> {
      const accessKey = deps.secrets.require('UNSPLASH_ACCESS_KEY')
      const params = new URLSearchParams({
        query,
        per_page: String(options.perPage ?? DEFAULT_PER_PAGE),
      })
      if (options.orientation) {
        params.set('orientation', options.orientation === 'square' ? 'squarish' : options.orientation)
      }

      let resp: Response
      try {
        resp = await fetchImpl(`${UNSPLASH_SEARCH_URL}?${params.toString()}`, {
          headers: { Authorization: `Client-ID ${accessKey}`, 'Accept-Version': 'v1' },
        })
      } catch (err) {
        throw new StockPhotoSearchFailedError(
          `Unsplash search failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      if (!resp.ok) {
        throw new StockPhotoSearchFailedError(`Unsplash search failed: HTTP ${resp.status}`)
      }

      const data = (await resp.json()) as UnsplashSearchResponse
      const results = data.results ?? []
      return results.map((photo) => ({
        url: photo.urls.regular ?? photo.urls.full ?? photo.urls.raw ?? photo.urls.small ?? '',
        width: photo.width,
        height: photo.height,
        alt: photo.alt_description ?? photo.description ?? undefined,
        provider: 'unsplash',
      }))
    },
  }
}
