import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type { AuthToken, Session, TokenClaims, User } from '../../domain/auth.types'
import type {
  RefreshTokenSubject,
  TokenServicePort,
} from '../../domain/ports/token-service.port'

export interface JwtTokenServiceDeps {
  /** Signing key(s) resolved through the secrets seam — never embedded, never from `process.env`. */
  secrets: SecretsProvider
}

/**
 * JWT-backed `TokenServicePort`. Future impl: sign short-lived access tokens (HS256/RS256) carrying
 * {@link TokenClaims}, sign rotating refresh tokens, verify signature/audience/expiry on read.
 *
 * SKELETON: throws `not implemented`. The signing secret would come from `deps.secrets.require(...)`.
 */
export function createJwtTokenServiceAdapter(_deps: JwtTokenServiceDeps): TokenServicePort {
  return {
    issue(_user: User, _session: Session): Promise<AuthToken> {
      throw new Error('jwtTokenService.issue: not implemented')
    },
    verifyAccessToken(_accessToken: string): Promise<TokenClaims> {
      throw new Error('jwtTokenService.verifyAccessToken: not implemented')
    },
    verifyRefreshToken(_refreshToken: string): Promise<RefreshTokenSubject> {
      throw new Error('jwtTokenService.verifyRefreshToken: not implemented')
    },
  }
}
