import { AppError } from '../../../shared/errors/base-error'

/**
 * Documents-feature domain errors. Each extends the cross-cutting `AppError` base and carries a
 * stable `code` + the HTTP status the transport maps it to.
 *
 * SKELETON: declarations only.
 */

/** No document with the given id exists (or the actor may not see it). */
export class DocumentNotFoundError extends AppError {
  readonly code = 'DOCUMENT_NOT_FOUND'
  readonly httpStatus = 404
}

/** A typed command failed a semantic validation / permission check and was NOT applied. */
export class CommandRejectedError extends AppError {
  readonly code = 'COMMAND_REJECTED'
  readonly httpStatus = 422
}

/** The command's `baseServerSeq` is stale — another writer advanced the document (optimistic
 *  concurrency conflict). The client resyncs and may rebase. */
export class VersionConflictError extends AppError {
  readonly code = 'VERSION_CONFLICT'
  readonly httpStatus = 409
}

/** A snapshot has malformed version metadata or no registered path to the current format. */
export class DocumentSchemaVersionError extends AppError {
  readonly code = 'UNSUPPORTED_DOCUMENT_SCHEMA_VERSION'
  readonly httpStatus = 422
  readonly version: unknown

  constructor(version: unknown) {
    super(`Unsupported document schema version: ${String(version)}`)
    this.version = version
  }
}

/** A registered migration failed or produced a format other than the step it declared. */
export class MigrationFailedError extends AppError {
  readonly code = 'MIGRATION_FAILED'
  readonly httpStatus = 500
}

/** A raw (non-command) update was rejected by a coarse pre-apply check (size/permission/rate). */
export class UpdateRejectedError extends AppError {
  readonly code = 'UPDATE_REJECTED'
  readonly httpStatus = 422
}
