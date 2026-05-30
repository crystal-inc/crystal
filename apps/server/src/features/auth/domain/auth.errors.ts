import { AppError } from '../../../shared/errors/base-error'

/**
 * Auth-feature domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. They live with the feature (not in `shared`)
 * so `shared` stays free of feature-specific subclasses.
 *
 * SKELETON: declarations only — no error is thrown by any wired code path yet.
 */

/** No valid principal could be established (missing/garbage credentials, absent session). */
export class UnauthorizedError extends AppError {
  readonly code = 'UNAUTHORIZED'
  readonly httpStatus = 401
}

/** A previously-valid session has passed its absolute expiry or was revoked. */
export class SessionExpiredError extends AppError {
  readonly code = 'SESSION_EXPIRED'
  readonly httpStatus = 401
}

/** An access/refresh token failed signature, audience, or shape verification. */
export class InvalidTokenError extends AppError {
  readonly code = 'INVALID_TOKEN'
  readonly httpStatus = 401
}

/** The OAuth/OIDC `state` did not round-trip (possible CSRF / replay). */
export class InvalidAuthStateError extends AppError {
  readonly code = 'INVALID_AUTH_STATE'
  readonly httpStatus = 400
}

/** The external identity provider rejected the grant or returned an unusable profile. */
export class IdentityProviderError extends AppError {
  readonly code = 'IDENTITY_PROVIDER_ERROR'
  readonly httpStatus = 502
}

/** The provider identity is valid but the account is disabled / not permitted to sign in. */
export class AccountDisabledError extends AppError {
  readonly code = 'ACCOUNT_DISABLED'
  readonly httpStatus = 403
}
