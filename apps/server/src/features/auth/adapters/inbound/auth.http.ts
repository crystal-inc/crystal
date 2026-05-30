import type { AwilixContainer } from 'awilix'
import { ORPCError, os } from '@orpc/server'
import { AppError } from '../../../../shared/errors/base-error'
import type { Principal } from '../../domain/auth.types'
import type { RefreshSessionUseCase } from '../../application/refresh-session.usecase'
import type { SignInWithProviderUseCase } from '../../application/sign-in-with-provider.usecase'
import type { SignOutUseCase } from '../../application/sign-out.usecase'

/**
 * The oRPC context for the auth router: the per-request Awilix scope handed in by the transport.
 * Once auth is wired, an `onRequest` hook resolves the `verifySessionUseCase` from this scope, runs
 * it against the bearer header, and registers the resulting `Principal` into the SAME request scope
 * under `principal` — so every other feature's routes resolve `scope.resolve('principal')` for the
 * actor.
 *
 * NOTE (request-scoped principal): this skeleton does NOT install that hook yet. Wiring it is part
 * of mounting auth in `main/` (see the unwired-features note in `main/compose.ts`).
 */
export interface AuthRouterContext {
  scope: AwilixContainer
  /** Present once the request-scoped principal hook is installed; absent on public routes. */
  principal?: Principal
}

const base = os.$context<AuthRouterContext>()

/**
 * Contract-first router for auth, mirroring `capture.http.ts`'s error-mapping shape: resolve the
 * use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError` carrying the
 * SAME stable `code` + HTTP status.
 *
 * SKELETON: handlers are present but resolve use-cases whose methods throw `not implemented`, and a
 * proper oRPC CONTRACT (input/output zod schemas in `@repo/api-contracts`) is intentionally not
 * authored yet. The router is therefore NOT mounted by the transport (see `main/compose.ts`).
 * Procedures here are illustrative wiring, ready to be replaced with `implement(apiContract.auth)`.
 */
export function buildAuthRouter() {
  return base.router({
    signIn: base.handler(async ({ context }) => {
      const signIn = context.scope.resolve<SignInWithProviderUseCase>('signInWithProviderUseCase')
      return withErrorMapping(() => signIn.start('google', { redirectUri: '' }))
    }),
    callback: base.handler(async ({ context }) => {
      const signIn = context.scope.resolve<SignInWithProviderUseCase>('signInWithProviderUseCase')
      return withErrorMapping(() =>
        signIn.complete('google', {
          grant: '',
          state: '',
          redirectUri: '',
          userAgent: null,
          ipHash: null,
        }),
      )
    }),
    refresh: base.handler(async ({ context }) => {
      const refresh = context.scope.resolve<RefreshSessionUseCase>('refreshSessionUseCase')
      return withErrorMapping(() => refresh(''))
    }),
    signOut: base.handler(async ({ context }) => {
      const signOut = context.scope.resolve<SignOutUseCase>('signOutUseCase')
      const principal = context.principal
      if (!principal) {
        throw new ORPCError('UNAUTHORIZED', { status: 401, message: 'no principal' })
      }
      return withErrorMapping(async () => {
        await signOut.current(principal.sessionId)
        return { ok: true as const }
      })
    }),
  })
}

/** Map a thrown domain `AppError` onto an `ORPCError` with the same stable code + status. */
async function withErrorMapping<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof AppError) {
      throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
    }
    throw err
  }
}

export type AuthRouter = ReturnType<typeof buildAuthRouter>
