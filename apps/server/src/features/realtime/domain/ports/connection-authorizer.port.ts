import type { AuthorizationDecision, ConnectionContext } from '../realtime.types'

/**
 * Decides whether an inbound connection may join a room and at what {@link RoomAccess} level. Wraps
 * auth (token verification) + document permission lookup behind one seam — the realtime feature
 * never reaches into the auth/documents features directly; the concrete adapter composes those via
 * DI-registered ports at the boundary.
 *
 * SKELETON: interface only.
 */
export interface ConnectionAuthorizerPort {
  /** Verify credentials + resolve the room access level for this connection. Never throws for a
   *  plain "denied" — returns a decision with `allowed: false` + a reason. */
  authorize(context: ConnectionContext): Promise<AuthorizationDecision>

  /**
   * Re-evaluate an already-open connection's access (permission changes are pushed live as
   * `permissionChanged` / `kicked`). Cheap enough to call on a permission-change event.
   */
  reauthorize(context: ConnectionContext): Promise<AuthorizationDecision>
}
