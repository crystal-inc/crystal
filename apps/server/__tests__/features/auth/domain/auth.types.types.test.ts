import { expectTypeOf } from 'vitest'
import type {
  AuthToken,
  Identity,
  Principal,
  Session,
  SessionId,
  TokenClaims,
  User,
  UserId,
} from '@/features/auth/domain/auth.types'

// Branded ids are NOT assignable from a raw string (catches accidental untyped id passing).
expectTypeOf<string>().not.toMatchTypeOf<UserId>()
expectTypeOf<string>().not.toMatchTypeOf<SessionId>()
// ...but a branded id IS a string at the structural level.
expectTypeOf<UserId>().toMatchTypeOf<string>()

// Principal carries identity + the live session, never secrets.
expectTypeOf<Principal>().toHaveProperty('userId').toEqualTypeOf<UserId>()
expectTypeOf<Principal>().toHaveProperty('sessionId').toEqualTypeOf<SessionId>()
expectTypeOf<Principal>().not.toHaveProperty('accessToken')

// Session is keyed by SessionId and owned by a UserId.
expectTypeOf<Session>().toHaveProperty('id').toEqualTypeOf<SessionId>()
expectTypeOf<Session>().toHaveProperty('userId').toEqualTypeOf<UserId>()
expectTypeOf<Session>().toHaveProperty('revokedAt').toEqualTypeOf<number | null>()

// AuthToken is always a Bearer pair.
expectTypeOf<AuthToken>().toHaveProperty('tokenType').toEqualTypeOf<'Bearer'>()
expectTypeOf<AuthToken>().toHaveProperty('refreshToken').toEqualTypeOf<string>()

// TokenClaims subject is the branded UserId, not a raw string.
expectTypeOf<TokenClaims>().toHaveProperty('sub').toEqualTypeOf<UserId>()
expectTypeOf<TokenClaims>().toHaveProperty('sid').toEqualTypeOf<SessionId>()

// User + Identity link via UserId.
expectTypeOf<User>().toHaveProperty('id').toEqualTypeOf<UserId>()
expectTypeOf<Identity>().toHaveProperty('userId').toEqualTypeOf<UserId>()
