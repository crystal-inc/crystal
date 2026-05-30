import { asFunction, type AwilixContainer } from 'awilix'
import type { SecretsProvider } from '../../shared/secrets/secrets.port'
import { createIdentityProviderRegistry } from './adapters/outbound/identity-provider-registry.adapter'
import { createInMemorySessionStore } from './adapters/outbound/in-memory-session-store.adapter'
import { createInMemoryUserRepository } from './adapters/outbound/in-memory-user-repository.adapter'
import { createJwtTokenServiceAdapter } from './adapters/outbound/jwt-token-service.adapter'
import { createRefreshSessionUseCase } from './application/refresh-session.usecase'
import { createSignInWithProviderUseCase } from './application/sign-in-with-provider.usecase'
import { createSignOutUseCase } from './application/sign-out.usecase'
import { createVerifySessionUseCase } from './application/verify-session.usecase'

/**
 * Wire the auth feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: this `register` function is complete and ready, but it is intentionally NOT
 * called from `main/compose.ts`, and the router is NOT mounted — every adapter/use-case is inert
 * (methods throw `not implemented`). Calling it would make the keys RESOLVABLE but invoking any
 * resolved method still throws, so the running server is unaffected until auth is implemented.
 *
 * Lifetimes mirror `capture.module.ts`: outbound resources + use-cases are SCOPED so they build per
 * request and pick up the request-scoped logger. Token/identity adapters read credentials through
 * the `secretsProvider` seam (never `process.env`), keeping secrets server-side.
 */
export function registerAuthModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters (ports → concrete adapters)
    userRepository: asFunction(() => createInMemoryUserRepository()).scoped(),
    sessionStore: asFunction(() => createInMemorySessionStore()).scoped(),
    tokenService: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createJwtTokenServiceAdapter({ secrets: secretsProvider }),
    ).scoped(),
    // No identity providers are configured in the skeleton; the registry routes an empty set.
    identityProviderRegistry: asFunction(() => createIdentityProviderRegistry([])).scoped(),

    // use-cases (close over the ports above)
    signInWithProviderUseCase: asFunction(
      ({ identityProviderRegistry, userRepository, sessionStore, tokenService }) =>
        createSignInWithProviderUseCase({
          providers: identityProviderRegistry,
          users: userRepository,
          sessions: sessionStore,
          tokens: tokenService,
        }),
    ).scoped(),
    verifySessionUseCase: asFunction(({ tokenService, sessionStore, userRepository }) =>
      createVerifySessionUseCase({
        tokens: tokenService,
        sessions: sessionStore,
        users: userRepository,
      }),
    ).scoped(),
    refreshSessionUseCase: asFunction(({ tokenService, sessionStore, userRepository }) =>
      createRefreshSessionUseCase({
        tokens: tokenService,
        sessions: sessionStore,
        users: userRepository,
      }),
    ).scoped(),
    signOutUseCase: asFunction(({ sessionStore }) =>
      createSignOutUseCase({ sessions: sessionStore }),
    ).scoped(),
  })
}
