/**
 * Auth domain types — identity, sessions, principals, and tokens.
 *
 * SKELETON: type definitions only. No runtime logic lives here. These shapes are the neutral
 * vocabulary the use-cases + ports speak; concrete adapters (OAuth provider, JWT lib, session
 * store, user DB) map their wire/storage formats onto these at the boundary.
 *
 * Identity is provider-agnostic by design: a `User` is the canonical account, an `Identity` is a
 * link to ONE external identity provider (Google, GitHub, a magic-link email, …). One user may
 * carry several identities — the same human signing in via Google or email resolves to one `User`.
 */

/** Opaque, stable account id. Branded so a raw string can't be passed where a UserId is required. */
export type UserId = string & { readonly __brand: 'UserId' }

/** Opaque session id (the server-side session record key, NOT the bearer token). */
export type SessionId = string & { readonly __brand: 'SessionId' }

/** Identifier of an external identity provider, e.g. `google` | `github` | `magic-link`. */
export type ProviderId =
  | 'google'
  | 'github'
  | 'magic-link'
  | (string & { readonly __brand?: 'ProviderId' })

/** The canonical account record. PII kept minimal; profile expansion is a future concern. */
export interface User {
  id: UserId
  /** Primary email; may be unverified for magic-link first-touch. */
  email: string
  emailVerified: boolean
  displayName: string | null
  avatarUrl: string | null
  createdAt: number
  updatedAt: number
}

/**
 * A link between a `User` and ONE external identity provider. `subject` is the provider's stable
 * id for the user (the OIDC `sub`). The pair (`provider`, `subject`) is globally unique.
 */
export interface Identity {
  userId: UserId
  provider: ProviderId
  subject: string
  /** Provider-supplied email at link time (may differ from the canonical `User.email`). */
  email: string | null
  linkedAt: number
}

/** A server-side session record. The bearer token is derived from / points at this; never stored raw. */
export interface Session {
  id: SessionId
  userId: UserId
  createdAt: number
  /** Absolute expiry (epoch ms). A session past this is invalid even if the token verifies. */
  expiresAt: number
  /** Sliding-window last activity; refresh bumps this. */
  lastSeenAt: number
  /** Best-effort device/connection fingerprint for the sessions UI + revoke-all. */
  userAgent: string | null
  ipHash: string | null
  /** Set when the session was explicitly signed out / revoked. */
  revokedAt: number | null
}

/**
 * The authenticated actor attached to a request scope after `verifySession`. This is what
 * authorization checks consume — it carries identity + the live session, never secrets.
 */
export interface Principal {
  userId: UserId
  sessionId: SessionId
  email: string
  /** Coarse role marker; fine-grained per-document permissions are owned by the documents feature. */
  roles: readonly AuthRole[]
}

/** Coarse, account-level role. Per-resource access control is NOT modeled here. */
export type AuthRole = 'user' | 'admin' | 'service'

/**
 * A pair of opaque bearer credentials handed to the client. `accessToken` is short-lived (verified
 * on every request); `refreshToken` is long-lived and exchanged for a new pair via `refreshSession`.
 */
export interface AuthToken {
  accessToken: string
  /** Epoch ms the access token stops verifying. */
  accessTokenExpiresAt: number
  refreshToken: string
  refreshTokenExpiresAt: number
  tokenType: 'Bearer'
}

/** Decoded, verified access-token claims. Adapter-internal JWT shape never leaks past the port. */
export interface TokenClaims {
  sub: UserId
  sid: SessionId
  /** Issued-at + expiry, epoch SECONDS (JWT convention). */
  iat: number
  exp: number
  roles: readonly AuthRole[]
}

/** Result of starting an OAuth/OIDC flow: where to send the user + the CSRF state to round-trip. */
export interface AuthorizationRequest {
  provider: ProviderId
  authorizationUrl: string
  state: string
  /** PKCE verifier the callback must present; null for providers that don't use PKCE. */
  codeVerifier: string | null
}

/** Verified profile returned by an `IdentityProvider` after exchanging a provider grant. */
export interface VerifiedIdentity {
  provider: ProviderId
  subject: string
  email: string | null
  emailVerified: boolean
  displayName: string | null
  avatarUrl: string | null
}

/** Inputs to mint a new session (after identity is verified). */
export interface SessionContext {
  userId: UserId
  userAgent: string | null
  ipHash: string | null
}
