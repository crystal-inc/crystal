import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  CommandRejectedError,
  DocumentSchemaVersionError,
  DocumentNotFoundError,
  MigrationFailedError,
  UpdateRejectedError,
  VersionConflictError,
} from '@/features/documents/domain/document.errors'

describe('documents domain errors', () => {
  it('DocumentNotFoundError → DOCUMENT_NOT_FOUND / 404', () => {
    const err = new DocumentNotFoundError('gone')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('DOCUMENT_NOT_FOUND')
    expect(err.httpStatus).toBe(404)
  })

  it('CommandRejectedError → COMMAND_REJECTED / 422', () => {
    const err = new CommandRejectedError('invalid')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('COMMAND_REJECTED')
    expect(err.httpStatus).toBe(422)
  })

  it('VersionConflictError → VERSION_CONFLICT / 409', () => {
    const err = new VersionConflictError('stale base seq')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('VERSION_CONFLICT')
    expect(err.httpStatus).toBe(409)
  })

  it('DocumentSchemaVersionError exposes the rejected version', () => {
    const err = new DocumentSchemaVersionError(2)
    expect(err.code).toBe('UNSUPPORTED_DOCUMENT_SCHEMA_VERSION')
    expect(err.httpStatus).toBe(422)
    expect(err.version).toBe(2)
  })

  it('MigrationFailedError → MIGRATION_FAILED / 500', () => {
    const err = new MigrationFailedError('broken step')
    expect(err.code).toBe('MIGRATION_FAILED')
    expect(err.httpStatus).toBe(500)
  })

  it('UpdateRejectedError → UPDATE_REJECTED / 422', () => {
    const err = new UpdateRejectedError('too large')
    expect(err.code).toBe('UPDATE_REJECTED')
    expect(err.httpStatus).toBe(422)
  })
})
