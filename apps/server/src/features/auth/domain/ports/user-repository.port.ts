import type { Identity, ProviderId, User, UserId } from '../auth.types'

/**
 * Persists `User` accounts + their external `Identity` links. The "find-or-create on first sign-in"
 * upsert lives behind `linkIdentity`. Postgres/Prisma in prod, in-memory in tests.
 *
 * SKELETON: interface only.
 */
export interface UserRepositoryPort {
  findById(id: UserId): Promise<User | null>

  findByEmail(email: string): Promise<User | null>

  /** Resolve the user a (provider, subject) identity points at, if any. */
  findByIdentity(provider: ProviderId, subject: string): Promise<User | null>

  /** Create a brand-new account. */
  create(input: CreateUserInput): Promise<User>

  /** Patch mutable profile fields. */
  update(id: UserId, patch: UpdateUserInput): Promise<User>

  /**
   * Attach an external identity to a user (idempotent on the (provider, subject) pair). Used on
   * sign-in to record / confirm the link after the provider verifies the profile.
   */
  linkIdentity(identity: Identity): Promise<void>

  /** List a user's linked identities (account-settings "connected accounts" UI). */
  listIdentities(userId: UserId): Promise<readonly Identity[]>
}

export interface CreateUserInput {
  email: string
  emailVerified: boolean
  displayName: string | null
  avatarUrl: string | null
}

export interface UpdateUserInput {
  email?: string
  emailVerified?: boolean
  displayName?: string | null
  avatarUrl?: string | null
}
