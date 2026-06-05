import type { Principal } from '../domain/auth.types'
import type { SessionStorePort } from '../domain/ports/session-store.port'
import type { TokenServicePort } from '../domain/ports/token-service.port'
import type { UserRepositoryPort } from '../domain/ports/user-repository.port'

export interface VerifySessionDeps {
  tokens: TokenServicePort
  sessions: SessionStorePort
  users: UserRepositoryPort
}

/**
 * Verify an access token → resolve the live `Principal` attached to the request scope. This is the
 * gate every authenticated route / WS connection runs through. It re-checks the session is live in
 * the store (not just that the token signature verifies) so a revoked session is rejected
 * immediately, before its access token's natural expiry.
 *
 * SKELETON: throws `not implemented`.
 */
export type VerifySessionUseCase = (accessToken: string) => Promise<Principal>

export function createVerifySessionUseCase(_deps: VerifySessionDeps): VerifySessionUseCase {
  return () => {
    throw new Error('verifySession: not implemented')
  }
}
