import type { SecretsProvider } from '../../../../shared/secrets/secrets.port'
import type { AuthorizationRequest, ProviderId, VerifiedIdentity } from '../../domain/auth.types'
import type {
  IdentityProviderPort,
  StartAuthorizationInput,
  VerifyCallbackInput,
} from '../../domain/ports/identity-provider.port'

export interface OidcIdentityProviderDeps {
  provider: ProviderId
  /** Client id/secret + discovery URL are resolved through the secrets seam, never `process.env`. */
  secrets: SecretsProvider
}

/**
 * OAuth2/OIDC identity-provider adapter (Google/GitHub/etc.). Future impl: discovery doc fetch,
 * authorization-URL + PKCE construction, token exchange, ID-token verification, userinfo mapping.
 *
 * SKELETON: implements {@link IdentityProviderPort} with `not implemented` throws. Credentials would
 * be read via `deps.secrets.require(...)` inside the real methods — held server-side only.
 */
export function createOidcIdentityProviderAdapter(
  deps: OidcIdentityProviderDeps,
): IdentityProviderPort {
  return {
    provider: deps.provider,
    startAuthorization(_input: StartAuthorizationInput): Promise<AuthorizationRequest> {
      throw new Error('oidcIdentityProvider.startAuthorization: not implemented')
    },
    verifyCallback(_input: VerifyCallbackInput): Promise<VerifiedIdentity> {
      throw new Error('oidcIdentityProvider.verifyCallback: not implemented')
    },
  }
}
