import { AppError } from '../../../shared/errors/base-error'

/**
 * AI-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. They live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 *
 * SKELETON: declarations only — no error is thrown by any wired code path yet.
 */

/** The upstream provider returned an error / was unreachable (proxy could not fulfil the call). */
export class ProviderError extends AppError {
  readonly code = 'PROVIDER_ERROR'
  readonly httpStatus = 502
}

/** The caller exceeded the per-actor / per-provider rate limit (the gateway's own throttle). */
export class RateLimitError extends AppError {
  readonly code = 'RATE_LIMITED'
  readonly httpStatus = 429
}

/** The requested provider has no configured credential (its key is absent from the secrets seam). */
export class ProviderNotConfiguredError extends AppError {
  readonly code = 'PROVIDER_NOT_CONFIGURED'
  readonly httpStatus = 503
}

/** The provider's safety system blocked the request or response content. */
export class ContentBlockedError extends AppError {
  readonly code = 'CONTENT_BLOCKED'
  readonly httpStatus = 422
}
