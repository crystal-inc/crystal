import { describe, expect, it } from 'vitest'
import { parseConfig, type AppConfig } from '../../../src/shared/config/env'
import { ConfigError } from '../../../src/shared/errors/base-error'
import { createEnvSecretsProvider } from '../../../src/shared/secrets/env-secrets-provider'

const base = {
  NODE_ENV: 'test',
  PORT: '3001',
  LOG_LEVEL: 'info',
  BROWSERBASE_API_KEY: 'bb_key',
  BROWSERBASE_PROJECT_ID: 'proj_1',
}

const configWith = (extra: Record<string, unknown> = {}): AppConfig =>
  parseConfig({ ...base, ...extra })

describe('createEnvSecretsProvider', () => {
  it('get() returns a present provider secret from config.secrets', () => {
    const provider = createEnvSecretsProvider(configWith({ ANTHROPIC_API_KEY: 'sk-ant' }))
    expect(provider.get('ANTHROPIC_API_KEY')).toBe('sk-ant')
  })

  it('get() maps the Browserbase secrets from config.capture', () => {
    const provider = createEnvSecretsProvider(configWith())
    expect(provider.get('BROWSERBASE_API_KEY')).toBe('bb_key')
    expect(provider.get('BROWSERBASE_PROJECT_ID')).toBe('proj_1')
  })

  it('get() returns undefined for an absent optional secret', () => {
    const provider = createEnvSecretsProvider(configWith())
    expect(provider.get('OPENAI_API_KEY')).toBeUndefined()
  })

  it('require() returns a present secret', () => {
    const provider = createEnvSecretsProvider(configWith({ OPENAI_API_KEY: 'sk-openai' }))
    expect(provider.require('OPENAI_API_KEY')).toBe('sk-openai')
  })

  it('require() throws a ConfigError naming the missing secret', () => {
    const provider = createEnvSecretsProvider(configWith())
    expect(() => provider.require('GOOGLE_API_KEY')).toThrow(ConfigError)
    expect(() => provider.require('GOOGLE_API_KEY')).toThrow(/GOOGLE_API_KEY/)
  })
})
