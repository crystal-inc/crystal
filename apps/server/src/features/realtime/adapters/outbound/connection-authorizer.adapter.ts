import type { AuthorizationDecision, ConnectionContext } from '../../domain/realtime.types'
import type { ConnectionAuthorizerPort } from '../../domain/ports/connection-authorizer.port'

/**
 * The default `ConnectionAuthorizerPort`. The real impl composes auth (token verification) +
 * document permission lookup, BOTH injected as DI-registered ports owned by the auth + documents
 * features — this adapter is the only place those cross-feature seams meet, satisfying the
 * "no feature imports another feature's internals" rule (it depends on injected port instances, not
 * on sibling source).
 *
 * The injected dependencies are deliberately left untyped in the skeleton (no cross-feature import)
 * — they are added when auth + documents expose their authorization ports.
 *
 * SKELETON: throws `not implemented`.
 */
export function createConnectionAuthorizerAdapter(): ConnectionAuthorizerPort {
  return {
    authorize(_context: ConnectionContext): Promise<AuthorizationDecision> {
      throw new Error('connectionAuthorizer.authorize: not implemented')
    },
    reauthorize(_context: ConnectionContext): Promise<AuthorizationDecision> {
      throw new Error('connectionAuthorizer.reauthorize: not implemented')
    },
  }
}
