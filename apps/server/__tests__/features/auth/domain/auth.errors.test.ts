import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  AccountDisabledError,
  IdentityProviderError,
  InvalidAuthStateError,
  InvalidTokenError,
  SessionExpiredError,
  UnauthorizedError,
} from '@/features/auth/domain/auth.errors'

describe('auth domain errors', () => {
  it('UnauthorizedError → UNAUTHORIZED / 401', () => {
    const err = new UnauthorizedError('no principal')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('UNAUTHORIZED')
    expect(err.httpStatus).toBe(401)
  })

  it('SessionExpiredError → SESSION_EXPIRED / 401', () => {
    const err = new SessionExpiredError('expired')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('SESSION_EXPIRED')
    expect(err.httpStatus).toBe(401)
  })

  it('InvalidTokenError → INVALID_TOKEN / 401', () => {
    const err = new InvalidTokenError('bad signature')
    expect(err.code).toBe('INVALID_TOKEN')
    expect(err.httpStatus).toBe(401)
  })

  it('InvalidAuthStateError → INVALID_AUTH_STATE / 400', () => {
    const err = new InvalidAuthStateError('csrf')
    expect(err.code).toBe('INVALID_AUTH_STATE')
    expect(err.httpStatus).toBe(400)
  })

  it('IdentityProviderError → IDENTITY_PROVIDER_ERROR / 502', () => {
    const err = new IdentityProviderError('provider down')
    expect(err.code).toBe('IDENTITY_PROVIDER_ERROR')
    expect(err.httpStatus).toBe(502)
  })

  it('AccountDisabledError → ACCOUNT_DISABLED / 403', () => {
    const err = new AccountDisabledError('disabled')
    expect(err.code).toBe('ACCOUNT_DISABLED')
    expect(err.httpStatus).toBe(403)
  })
})
