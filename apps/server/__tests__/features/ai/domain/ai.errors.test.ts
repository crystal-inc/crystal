import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  ContentBlockedError,
  ProviderError,
  ProviderNotConfiguredError,
  RateLimitError,
} from '@/features/ai/domain/ai.errors'

describe('ai domain errors', () => {
  it('ProviderError → PROVIDER_ERROR / 502', () => {
    const err = new ProviderError('upstream down')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('PROVIDER_ERROR')
    expect(err.httpStatus).toBe(502)
  })

  it('RateLimitError → RATE_LIMITED / 429', () => {
    const err = new RateLimitError('slow down')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('RATE_LIMITED')
    expect(err.httpStatus).toBe(429)
  })

  it('ProviderNotConfiguredError → PROVIDER_NOT_CONFIGURED / 503', () => {
    const err = new ProviderNotConfiguredError('no key')
    expect(err.code).toBe('PROVIDER_NOT_CONFIGURED')
    expect(err.httpStatus).toBe(503)
  })

  it('ContentBlockedError → CONTENT_BLOCKED / 422', () => {
    const err = new ContentBlockedError('blocked')
    expect(err.code).toBe('CONTENT_BLOCKED')
    expect(err.httpStatus).toBe(422)
  })
})
