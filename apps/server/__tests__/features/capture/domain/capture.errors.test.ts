import { describe, expect, it } from 'vitest'
import { AppError } from '../../../../src/shared/errors/base-error'
import { CaptureFailedError, CaptureLimitExceededError, UnsafeUrlError } from '../../../../src/features/capture/domain/capture.errors'

describe('capture domain errors', () => {
  it('UnsafeUrlError → UNSAFE_URL / 400', () => {
    const err = new UnsafeUrlError('blocked: 10.0.0.1')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('UNSAFE_URL')
    expect(err.httpStatus).toBe(400)
    expect(err.message).toContain('10.0.0.1')
  })

  it('CaptureFailedError → CAPTURE_FAILED / 502', () => {
    const err = new CaptureFailedError('render failed')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('CAPTURE_FAILED')
    expect(err.httpStatus).toBe(502)
  })

  it('CaptureLimitExceededError → CAPTURE_LIMIT_EXCEEDED / 413', () => {
    const err = new CaptureLimitExceededError('too many nodes')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('CAPTURE_LIMIT_EXCEEDED')
    expect(err.httpStatus).toBe(413)
  })
})
