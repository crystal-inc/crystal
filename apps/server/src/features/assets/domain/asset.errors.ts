import { AppError } from '../../../shared/errors/base-error'

/**
 * Assets-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. They live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 *
 * SKELETON: declarations only — no error is thrown by any wired code path yet.
 */

/** The upload exceeded the configured maximum byte size. */
export class AssetTooLargeError extends AppError {
  readonly code = 'ASSET_TOO_LARGE'
  readonly httpStatus = 413
}

/** The upload's media type is not in the allow-list. */
export class UnsupportedMediaTypeError extends AppError {
  readonly code = 'UNSUPPORTED_MEDIA_TYPE'
  readonly httpStatus = 415
}

/** No asset exists for the requested id / content hash. */
export class AssetNotFoundError extends AppError {
  readonly code = 'ASSET_NOT_FOUND'
  readonly httpStatus = 404
}
