import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  AssetNotFoundError,
  AssetTooLargeError,
  UnsupportedMediaTypeError,
} from '@/features/assets/domain/asset.errors'

describe('assets domain errors', () => {
  it('AssetTooLargeError → ASSET_TOO_LARGE / 413', () => {
    const err = new AssetTooLargeError('too big')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('ASSET_TOO_LARGE')
    expect(err.httpStatus).toBe(413)
  })

  it('UnsupportedMediaTypeError → UNSUPPORTED_MEDIA_TYPE / 415', () => {
    const err = new UnsupportedMediaTypeError('nope')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('UNSUPPORTED_MEDIA_TYPE')
    expect(err.httpStatus).toBe(415)
  })

  it('AssetNotFoundError → ASSET_NOT_FOUND / 404', () => {
    const err = new AssetNotFoundError('missing')
    expect(err.code).toBe('ASSET_NOT_FOUND')
    expect(err.httpStatus).toBe(404)
  })
})
