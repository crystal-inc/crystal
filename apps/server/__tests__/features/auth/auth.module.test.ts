import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createEnvSecretsProvider } from '@/shared/secrets/env-secrets-provider'
import { parseConfig } from '@/shared/config/env'
import { registerAuthModule } from '@/features/auth/auth.module'
import type { VerifySessionUseCase } from '@/features/auth/application/verify-session.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The auth module is a SKELETON: registration wires the keys, but every resolved use-case method
 * throws `not implemented`. These tests assert the wiring is resolvable (so it's ready to flip on)
 * while confirming it stays inert — invoking a use-case throws the documented stub error.
 */
describe('auth module (skeleton)', () => {
  function compose() {
    const container = createContainer()
    container.register({
      config: asValue(parseConfig(TEST_ENV)),
      secretsProvider: asValue(createEnvSecretsProvider(parseConfig(TEST_ENV))),
    })
    registerAuthModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'userRepository',
      'sessionStore',
      'tokenService',
      'identityProviderRegistry',
      'signInWithProviderUseCase',
      'verifySessionUseCase',
      'refreshSessionUseCase',
      'signOutUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const verifySession = scope.resolve<VerifySessionUseCase>('verifySessionUseCase')
    expect(() => verifySession('token')).toThrow('verifySession: not implemented')
  })

  it('the empty identity-provider registry lists nothing', () => {
    const scope = compose()
    const registry = scope.resolve<{ list(): readonly string[] }>('identityProviderRegistry')
    expect(registry.list()).toEqual([])
  })
})
