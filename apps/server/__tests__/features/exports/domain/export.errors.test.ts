import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  ExportFailedError,
  RenderTargetNotFoundError,
  UnsupportedFormatError,
} from '@/features/exports/domain/export.errors'

describe('exports domain errors', () => {
  it('ExportFailedError → EXPORT_FAILED / 502', () => {
    const err = new ExportFailedError('renderer crashed')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('EXPORT_FAILED')
    expect(err.httpStatus).toBe(502)
  })

  it('UnsupportedFormatError → UNSUPPORTED_FORMAT / 415', () => {
    const err = new UnsupportedFormatError('no tiff')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('UNSUPPORTED_FORMAT')
    expect(err.httpStatus).toBe(415)
  })

  it('RenderTargetNotFoundError → RENDER_TARGET_NOT_FOUND / 404', () => {
    const err = new RenderTargetNotFoundError('no slice')
    expect(err.code).toBe('RENDER_TARGET_NOT_FOUND')
    expect(err.httpStatus).toBe(404)
  })
})
