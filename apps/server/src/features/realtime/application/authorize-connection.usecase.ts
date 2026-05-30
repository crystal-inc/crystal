import type { AuthorizationDecision, ConnectionContext } from '../domain/realtime.types'
import type { ConnectionAuthorizerPort } from '../domain/ports/connection-authorizer.port'

export interface AuthorizeConnectionDeps {
  authorizer: ConnectionAuthorizerPort
}

/**
 * Gate an inbound WS connection before it joins a room: verify credentials + resolve the room access
 * level. Returns a decision; the inbound adapter turns a denial into a `rejected` hello response (or
 * a pre-upgrade HTTP 403) without throwing for the normal "denied" path.
 *
 * SKELETON: throws `not implemented`.
 */
export type AuthorizeConnectionUseCase = (
  context: ConnectionContext,
) => Promise<AuthorizationDecision>

export function createAuthorizeConnectionUseCase(
  _deps: AuthorizeConnectionDeps,
): AuthorizeConnectionUseCase {
  return () => {
    throw new Error('authorizeConnection: not implemented')
  }
}
