import type { SessionId, UserId } from '../domain/auth.types'
import type { SessionStorePort } from '../domain/ports/session-store.port'

export interface SignOutDeps {
  sessions: SessionStorePort
}

/**
 * Revoke sessions. `current` ends just the calling session; `everywhere` ends every session for the
 * user (security event / "sign out all devices"). Idempotent — signing out a dead session is a no-op.
 *
 * SKELETON: throws `not implemented`.
 */
export interface SignOutUseCase {
  current(sessionId: SessionId): Promise<void>
  everywhere(userId: UserId): Promise<void>
}

export function createSignOutUseCase(_deps: SignOutDeps): SignOutUseCase {
  return {
    current() {
      throw new Error('signOut.current: not implemented')
    },
    everywhere() {
      throw new Error('signOut.everywhere: not implemented')
    },
  }
}
