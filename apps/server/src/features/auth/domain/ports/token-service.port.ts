import type { AuthToken, Session, TokenClaims, User } from '../auth.types'

/**
 * Issues + verifies bearer credentials. Stateless JWT today (HS/RS signing), opaque-token-in-store
 * tomorrow — both implement this port, so the use-cases never depend on the token MECHANISM.
 *
 * Signing keys are resolved by the ADAPTER via the `SecretsProvider` seam (never read from
 * `process.env` here, never embedded in this port).
 *
 * SKELETON: interface only.
 */
export interface TokenServicePort {
  /** Mint an access+refresh pair binding a verified `User` to a live `Session`. */
  issue(user: User, session: Session): Promise<AuthToken>

  /** Verify + decode an access token's claims. Rejects on bad signature/shape/expiry. */
  verifyAccessToken(accessToken: string): Promise<TokenClaims>

  /**
   * Verify a refresh token and return the session id it points at, WITHOUT issuing a new pair
   * (the refresh use-case re-loads the session + user, then calls `issue`).
   */
  verifyRefreshToken(refreshToken: string): Promise<RefreshTokenSubject>
}

export interface RefreshTokenSubject {
  sessionId: Session['id']
  userId: User['id']
}

/** Re-exported for adapter ergonomics; the claim shape is owned by `auth.types`. */
export type { TokenClaims }
