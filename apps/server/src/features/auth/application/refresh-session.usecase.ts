import type { AuthToken } from '../domain/auth.types'
import type { SessionStorePort } from '../domain/ports/session-store.port'
import type { TokenServicePort } from '../domain/ports/token-service.port'
import type { UserRepositoryPort } from '../domain/ports/user-repository.port'

export interface RefreshSessionDeps {
  tokens: TokenServicePort
  sessions: SessionStorePort
  users: UserRepositoryPort
}

/**
 * Exchange a valid refresh token for a fresh access+refresh pair: verify the refresh token, confirm
 * the session is still live + not revoked, bump `lastSeenAt`/expiry, then re-issue. Rotates the
 * refresh token so a leaked one can't be replayed after use.
 *
 * SKELETON: throws `not implemented`.
 */
export type RefreshSessionUseCase = (refreshToken: string) => Promise<{ token: AuthToken }>

export function createRefreshSessionUseCase(_deps: RefreshSessionDeps): RefreshSessionUseCase {
  return () => {
    throw new Error('refreshSession: not implemented')
  }
}
