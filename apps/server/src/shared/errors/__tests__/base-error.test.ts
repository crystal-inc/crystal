import { describe, expect, it } from 'vitest'
import { AppError, CaptureLimitExceededError, UnsafeUrlError } from '../base-error'

describe('AppError', () => {
  it('carries a stable code and httpStatus', () => {
    const err = new UnsafeUrlError('blocked: 10.0.0.1')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('UNSAFE_URL')
    expect(err.httpStatus).toBe(400)
    expect(err.message).toContain('10.0.0.1')
  })

  it('exposes CAPTURE_LIMIT_EXCEEDED with a 413 status', () => {
    const err = new CaptureLimitExceededError('too many nodes')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('CAPTURE_LIMIT_EXCEEDED')
    expect(err.httpStatus).toBe(413)
  })
})
