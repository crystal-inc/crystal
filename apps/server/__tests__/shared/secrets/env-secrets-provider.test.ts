import { describe, expect, it } from 'vitest'
import { parseConfig, type AppConfig } from '@/shared/config/env'
import { ConfigError } from '@/shared/errors/base-error'
import { createEnvSecretsProvider } from '@/shared/secrets/env-secrets-provider'

const base = {
  NODE_ENV: 'test',
  PORT: '3001',
  LOG_LEVEL: 'info',
}

const configWith = (extra: Record<string, unknown> = {}): AppConfig =>
  parseConfig({ ...base, ...extra })

describe('createEnvSecretsProvider', () => {
  it('get() returns a present provider secret from config.secrets', () => {
    const provider = createEnvSecretsProvider(configWith({ ANTHROPIC_API_KEY: 'sk-ant' }))
    expect(provider.get('ANTHROPIC_API_KEY')).toBe('sk-ant')
  })

  it('get() returns undefined for an absent optional secret', () => {
    const provider = createEnvSecretsProvider(configWith())
    expect(provider.get('OPENAI_API_KEY')).toBeUndefined()
  })

  it('get() maps the stock-photo provider keys from config.secrets', () => {
    const provider = createEnvSecretsProvider(
      configWith({ PEXELS_API_KEY: 'pex_key', UNSPLASH_ACCESS_KEY: 'uns_key' }),
    )
    expect(provider.get('PEXELS_API_KEY')).toBe('pex_key')
    expect(provider.get('UNSPLASH_ACCESS_KEY')).toBe('uns_key')
  })

  it('get() returns undefined for absent stock-photo keys', () => {
    const provider = createEnvSecretsProvider(configWith())
    expect(provider.get('PEXELS_API_KEY')).toBeUndefined()
    expect(provider.get('UNSPLASH_ACCESS_KEY')).toBeUndefined()
  })

  it('get() maps the Stripe secrets from config.secrets', () => {
    const provider = createEnvSecretsProvider(
      configWith({ STRIPE_API_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test' }),
    )
    expect(provider.get('STRIPE_API_KEY')).toBe('sk_test')
    expect(provider.get('STRIPE_WEBHOOK_SECRET')).toBe('whsec_test')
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
