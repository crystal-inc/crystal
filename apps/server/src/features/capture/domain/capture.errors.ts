import { AppError } from '../../../shared/errors/base-error'

/**
 * Capture-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. These live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 */
export class UnsafeUrlError extends AppError {
  readonly code = 'UNSAFE_URL'
  readonly httpStatus = 400
}

export class CaptureFailedError extends AppError {
  readonly code = 'CAPTURE_FAILED'
  readonly httpStatus = 502
}

export class CaptureLimitExceededError extends AppError {
  readonly code = 'CAPTURE_LIMIT_EXCEEDED'
  readonly httpStatus = 413
}
