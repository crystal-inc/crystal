import type { AuthToken, AuthorizationRequest, ProviderId } from '../domain/auth.types'
import type {
  IdentityProviderRegistryPort,
  StartAuthorizationInput,
  VerifyCallbackInput,
} from '../domain/ports/identity-provider.port'
import type { SessionStorePort } from '../domain/ports/session-store.port'
import type { TokenServicePort } from '../domain/ports/token-service.port'
import type { UserRepositoryPort } from '../domain/ports/user-repository.port'

export interface SignInWithProviderDeps {
  providers: IdentityProviderRegistryPort
  users: UserRepositoryPort
  sessions: SessionStorePort
  tokens: TokenServicePort
}

/**
 * Two-step interactive sign-in (OAuth/OIDC/magic-link):
 *  1. `start(provider, …)` → an {@link AuthorizationRequest} the inbound adapter turns into a redirect.
 *  2. `complete(provider, callback)` → verify the grant, find-or-create the user, mint a session +
 *     token pair.
 *
 * SKELETON: returns the contract shape; methods throw `not implemented`. No provider calls, no
 * persistence, no token minting happen yet.
 */
export interface SignInWithProviderUseCase {
  start(provider: ProviderId, input: StartAuthorizationInput): Promise<AuthorizationRequest>
  complete(
    provider: ProviderId,
    input: CompleteSignInInput,
  ): Promise<{ token: AuthToken }>
}

export interface CompleteSignInInput extends VerifyCallbackInput {
  /** The CSRF `state` echoed back by the provider; validated against the one issued in `start`. */
  state: string
  userAgent: string | null
  ipHash: string | null
}

export function createSignInWithProviderUseCase(
  _deps: SignInWithProviderDeps,
): SignInWithProviderUseCase {
  return {
    start() {
      throw new Error('signInWithProvider.start: not implemented')
    },
    complete() {
      throw new Error('signInWithProvider.complete: not implemented')
    },
  }
}
