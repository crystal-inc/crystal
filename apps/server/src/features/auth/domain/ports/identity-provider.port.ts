import type {
  AuthorizationRequest,
  ProviderId,
  VerifiedIdentity,
} from '../auth.types'

/**
 * Verifies external identities (OAuth/OIDC providers, magic-link). One adapter per provider family;
 * the use-cases never know which concrete provider answered. Swapping Google for an enterprise SSO,
 * or adding a magic-link provider, is a new adapter behind this port — zero use-case changes.
 *
 * SKELETON: interface only.
 */
export interface IdentityProviderPort {
  /** Provider this adapter speaks for (used by the registry to route by `ProviderId`). */
  readonly provider: ProviderId

  /**
   * Begin an interactive sign-in: build the provider authorization URL + CSRF `state` (+ PKCE
   * verifier where supported). For magic-link this sends the email and returns a pending request.
   */
  startAuthorization(input: StartAuthorizationInput): Promise<AuthorizationRequest>

  /**
   * Complete sign-in: exchange the provider's grant (OAuth `code`, or magic-link token) for a
   * verified profile. The caller is responsible for validating the round-tripped `state` first.
   */
  verifyCallback(input: VerifyCallbackInput): Promise<VerifiedIdentity>
}

export interface StartAuthorizationInput {
  /** Where the provider redirects back to after consent. */
  redirectUri: string
  /** Optional opaque payload echoed back to the client post-login (e.g. return path). */
  returnTo?: string
}

export interface VerifyCallbackInput {
  /** Provider authorization code (OAuth) or single-use token (magic-link). */
  grant: string
  /** PKCE verifier produced in `startAuthorization`, when the provider uses PKCE. */
  codeVerifier?: string
  redirectUri: string
}

/**
 * Resolves the right `IdentityProviderPort` by `ProviderId`. Lets the sign-in use-case stay generic
 * over the configured provider set.
 */
export interface IdentityProviderRegistryPort {
  get(provider: ProviderId): IdentityProviderPort | undefined
  list(): readonly ProviderId[]
}
