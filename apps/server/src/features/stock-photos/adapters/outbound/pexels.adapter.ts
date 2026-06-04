import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type { StockPhotoSearchPort } from '../../domain/ports/stock-photo-search.port'
import type { Photo, SearchStockPhotosOptions } from '../../domain/stock-photo.types'
import { StockPhotoSearchFailedError } from '../../domain/stock-photo.errors'

const PEXELS_SEARCH_URL = 'https://api.pexels.com/v1/search'
const DEFAULT_PER_PAGE = 15

interface PexelsPhoto {
  width: number
  height: number
  alt?: string
  src: { large2x?: string; large?: string; original?: string; medium?: string }
}

interface PexelsSearchResponse {
  photos?: PexelsPhoto[]
}

export interface PexelsDeps {
  secrets: SecretsProvider
  /** Injected for testing; defaults to the global fetch. */
  fetchImpl?: typeof globalThis.fetch
}

/**
 * Pexels outbound adapter. Reads `PEXELS_API_KEY` through the `SecretsProvider` seam — never
 * `config` or `process.env` directly — so the key stays server-side and the secret SOURCE can be
 * swapped (Vault/AWS-SM) by registering a different provider, with this adapter untouched. The key
 * is sent in the `Authorization` header; only the public CDN `url` is returned to the client.
 */
export function createPexelsAdapter(deps: PexelsDeps): StockPhotoSearchPort {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  return {
    async search(query: string, options: SearchStockPhotosOptions): Promise<Photo[]> {
      const apiKey = deps.secrets.require('PEXELS_API_KEY')
      const params = new URLSearchParams({
        query,
        per_page: String(options.perPage ?? DEFAULT_PER_PAGE),
      })
      if (options.orientation) params.set('orientation', options.orientation)

      let resp: Response
      try {
        resp = await fetchImpl(`${PEXELS_SEARCH_URL}?${params.toString()}`, {
          headers: { Authorization: apiKey },
        })
      } catch (err) {
        throw new StockPhotoSearchFailedError(
          `Pexels search failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      if (!resp.ok) {
        throw new StockPhotoSearchFailedError(`Pexels search failed: HTTP ${resp.status}`)
      }

      const data = (await resp.json()) as PexelsSearchResponse
      const photos = data.photos ?? []
      return photos.map((photo) => ({
        url: photo.src.large2x ?? photo.src.large ?? photo.src.original ?? photo.src.medium ?? '',
        width: photo.width,
        height: photo.height,
        alt: photo.alt,
        provider: 'pexels',
      }))
    },
  }
}
