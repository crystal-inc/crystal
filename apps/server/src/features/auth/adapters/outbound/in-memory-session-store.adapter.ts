import type { Session, SessionContext, SessionId, UserId } from '../../domain/auth.types'
import type { SessionStorePort } from '../../domain/ports/session-store.port'

/**
 * In-memory `SessionStorePort` — placeholder for the prod Redis/Postgres adapter. Kept as a stub
 * (NOT a working map) so no half-real session lifecycle ships before the design is settled; the prod
 * outbound adapter (`redis-session-store.adapter.ts`) lands later behind the same port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createInMemorySessionStore(): SessionStorePort {
  return {
    create(_context: SessionContext, _expiresAt: number): Promise<Session> {
      throw new Error('sessionStore.create: not implemented')
    },
    read(_id: SessionId): Promise<Session | null> {
      throw new Error('sessionStore.read: not implemented')
    },
    touch(_id: SessionId, _expiresAt: number): Promise<Session | null> {
      throw new Error('sessionStore.touch: not implemented')
    },
    revoke(_id: SessionId): Promise<void> {
      throw new Error('sessionStore.revoke: not implemented')
    },
    revokeAllForUser(_userId: UserId): Promise<void> {
      throw new Error('sessionStore.revokeAllForUser: not implemented')
    },
    listForUser(_userId: UserId): Promise<readonly Session[]> {
      throw new Error('sessionStore.listForUser: not implemented')
    },
  }
}
