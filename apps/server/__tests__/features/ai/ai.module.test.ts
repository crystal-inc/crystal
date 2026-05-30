import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createEnvSecretsProvider } from '@/shared/secrets/env-secrets-provider'
import { parseConfig } from '@/shared/config/env'
import { registerAiModule } from '@/features/ai/ai.module'
import type { ProxyCompletionUseCase } from '@/features/ai/application/proxy-completion.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The ai module is a SKELETON: registration wires the keys, but every resolved adapter/use-case
 * method throws `not implemented`. These tests assert the wiring is resolvable (so it's ready to flip
 * on) while confirming it stays inert — invoking a use-case throws the documented stub error.
 */
describe('ai module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      secretsProvider: asValue(createEnvSecretsProvider(config)),
    })
    registerAiModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'anthropicLlm',
      'openAiLlm',
      'googleLlm',
      'moonshotLlm',
      'nullLlm',
      'providerRegistry',
      'rateLimiter',
      'proxyCompletionUseCase',
      'streamCompletionUseCase',
      'listModelsUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const proxy = scope.resolve<ProxyCompletionUseCase>('proxyCompletionUseCase')
    expect(() =>
      proxy({
        actorId: 'a',
        request: {
          provider: 'anthropic',
          model: 'm' as never,
          messages: [],
          params: { maxTokens: 8 },
          requestId: 'r' as never,
        },
      }),
    ).toThrow('proxyCompletion: not implemented')
  })

  it('the empty provider registry lists nothing', () => {
    const scope = compose()
    const registry = scope.resolve<{ list(): readonly string[] }>('providerRegistry')
    expect(registry.list()).toEqual([])
  })
})
