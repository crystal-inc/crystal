import { AppError } from '../../../shared/errors/base-error'

/**
 * Exports-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. They live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 *
 * SKELETON: declarations only — no error is thrown by any wired code path yet.
 */

/** The render engine failed to produce output (headless renderer crash / timeout / OOM). */
export class ExportFailedError extends AppError {
  readonly code = 'EXPORT_FAILED'
  readonly httpStatus = 502
}

/** The requested output format is not supported by the renderer. */
export class UnsupportedFormatError extends AppError {
  readonly code = 'UNSUPPORTED_FORMAT'
  readonly httpStatus = 415
}

/** A requested render target (slice/page node) does not exist in the document. */
export class RenderTargetNotFoundError extends AppError {
  readonly code = 'RENDER_TARGET_NOT_FOUND'
  readonly httpStatus = 404
}
