import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  NoStockPhotoProviderError,
  StockPhotoSearchFailedError,
} from '@/features/stock-photos/domain/stock-photo.errors'

describe('stock-photos domain errors', () => {
  it('NoStockPhotoProviderError → NO_STOCK_PHOTO_PROVIDER / 503', () => {
    const err = new NoStockPhotoProviderError('no key')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('NO_STOCK_PHOTO_PROVIDER')
    expect(err.httpStatus).toBe(503)
  })

  it('StockPhotoSearchFailedError → STOCK_PHOTO_SEARCH_FAILED / 502', () => {
    const err = new StockPhotoSearchFailedError('upstream HTTP 500')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('STOCK_PHOTO_SEARCH_FAILED')
    expect(err.httpStatus).toBe(502)
    expect(err.message).toContain('500')
  })
})
