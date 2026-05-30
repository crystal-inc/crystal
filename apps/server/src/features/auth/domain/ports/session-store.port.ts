import type { Session, SessionContext, SessionId, UserId } from '../auth.types'

/**
 * Persists server-side session records. The authoritative source for "is this session still alive".
 * Backed by Redis/Postgres in prod, an in-memory map in tests — both implement this port.
 *
 * SKELETON: interface only.
 */
export interface SessionStorePort {
  /** Mint + persist a fresh session for a verified user. */
  create(context: SessionContext, expiresAt: number): Promise<Session>

  /** Look up a session by id. Returns null when absent (never throws for "not found"). */
  read(id: SessionId): Promise<Session | null>

  /** Bump `lastSeenAt` and (for sliding sessions) push `expiresAt` forward. */
  touch(id: SessionId, expiresAt: number): Promise<Session | null>

  /** Mark a single session revoked (sign-out). Idempotent. */
  revoke(id: SessionId): Promise<void>

  /** Revoke EVERY session for a user (sign-out-everywhere / security event). */
  revokeAllForUser(userId: UserId): Promise<void>

  /** List a user's live sessions for the "active devices" UI. */
  listForUser(userId: UserId): Promise<readonly Session[]>
}
