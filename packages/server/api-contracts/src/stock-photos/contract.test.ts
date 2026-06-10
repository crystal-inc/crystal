import { describe, expect, it } from 'vitest'
import { SearchStockPhotosResultSchema, StockPhotoSchema } from './contract'

describe('SearchStockPhotosResultSchema', () => {
  it('accepts a result with photos', () => {
    const result = {
      photos: [
        { url: 'https://cdn.example.com/a.jpg', width: 1200, height: 800, alt: 'mountain', provider: 'pexels' },
        { url: 'https://cdn.example.com/b.jpg', width: 800, height: 800, provider: 'unsplash' },
      ],
    }
    expect(() => SearchStockPhotosResultSchema.parse(result)).not.toThrow()
  })

  it('accepts an empty photo list', () => {
    expect(() => SearchStockPhotosResultSchema.parse({ photos: [] })).not.toThrow()
  })

  it('rejects a photo with a non-url', () => {
    expect(() =>
      StockPhotoSchema.parse({ url: 'not-a-url', width: 10, height: 10, provider: 'pexels' }),
    ).toThrow()
  })

  it('rejects a photo with a non-positive dimension', () => {
    expect(() =>
      StockPhotoSchema.parse({ url: 'https://x.com/a.jpg', width: 0, height: 10, provider: 'pexels' }),
    ).toThrow()
  })
})
