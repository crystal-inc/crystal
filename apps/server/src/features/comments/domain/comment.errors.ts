import { AppError } from '../../../shared/errors/base-error'

/**
 * Comments-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. They live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 *
 * SKELETON: declarations only — no error is thrown by any wired code path yet.
 */

/** No comment / thread exists for the requested id. */
export class CommentNotFoundError extends AppError {
  readonly code = 'COMMENT_NOT_FOUND'
  readonly httpStatus = 404
}

/** A reply (or mutation) was attempted on a thread that is resolved (reopen it first). */
export class ThreadResolvedError extends AppError {
  readonly code = 'THREAD_RESOLVED'
  readonly httpStatus = 409
}

/** The actor is not the comment's author (only the author may edit / delete their comment). */
export class CommentEditForbiddenError extends AppError {
  readonly code = 'COMMENT_EDIT_FORBIDDEN'
  readonly httpStatus = 403
}
