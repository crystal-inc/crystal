import { describe, expect, it, vi } from 'vitest'
import type { StockPhotoSearchPort } from '@/features/stock-photos/domain/ports/stock-photo-search.port'
import type { Photo } from '@/features/stock-photos/domain/stock-photo.types'
import { createSearchStockPhotosUseCase } from '@/features/stock-photos/application/search-stock-photos.usecase'

const fakePhotos: Photo[] = [
  { url: 'https://cdn.example.com/a.jpg', width: 1200, height: 800, alt: 'mountain', provider: 'pexels' },
]

describe('searchStockPhotos use-case', () => {
  it('delegates to the port and wraps the photos in the result envelope', async () => {
    const port: StockPhotoSearchPort = { search: vi.fn().mockResolvedValue(fakePhotos) }
    const useCase = createSearchStockPhotosUseCase({ stockPhotoSearch: port })

    const result = await useCase({ query: 'mountain', orientation: 'landscape', perPage: 5 })

    expect(result).toEqual({ photos: fakePhotos })
    expect(port.search).toHaveBeenCalledWith('mountain', { orientation: 'landscape', perPage: 5 })
  })

  it('passes through with no options', async () => {
    const port: StockPhotoSearchPort = { search: vi.fn().mockResolvedValue([]) }
    const useCase = createSearchStockPhotosUseCase({ stockPhotoSearch: port })

    const result = await useCase({ query: 'team' })

    expect(result).toEqual({ photos: [] })
    expect(port.search).toHaveBeenCalledWith('team', { orientation: undefined, perPage: undefined })
  })
})
