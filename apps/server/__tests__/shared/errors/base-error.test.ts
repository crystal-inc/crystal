import { describe, expect, it } from 'vitest'
import { AppError, ConfigError } from '../../../src/shared/errors/base-error'

class TestError extends AppError {
  readonly code = 'TEST_ERROR'
  readonly httpStatus = 418
}

describe('AppError', () => {
  it('carries a stable code + httpStatus and names itself after the subclass', () => {
    const err = new TestError('boom: 10.0.0.1')
    expect(err).toBeInstanceOf(AppError)
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe('TEST_ERROR')
    expect(err.httpStatus).toBe(418)
    expect(err.name).toBe('TestError')
    expect(err.message).toContain('10.0.0.1')
  })

  it('ConfigError is a generic 500', () => {
    const err = new ConfigError('bad env')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('CONFIG_ERROR')
    expect(err.httpStatus).toBe(500)
  })
})
