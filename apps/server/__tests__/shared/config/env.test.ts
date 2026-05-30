import { describe, expect, it } from 'vitest'
import { parseConfig } from '@/shared/config/env'

const base = {
  NODE_ENV: 'test',
  PORT: '3001',
  LOG_LEVEL: 'info',
}

describe('parseConfig', () => {
  it('parses a valid env into a typed config', () => {
    const cfg = parseConfig(base)
    expect(cfg.port).toBe(3001)
    expect(cfg.env).toBe('test')
    expect(cfg.logLevel).toBe('info')
  })

  it('throws a readable error naming an invalid var', () => {
    expect(() => parseConfig({ ...base, LOG_LEVEL: 'nope' })).toThrow(/LOG_LEVEL/)
  })

  it('exposes provider secrets when present and leaves them undefined when absent', () => {
    const withSecrets = parseConfig({
      ...base,
      ANTHROPIC_API_KEY: 'sk-ant',
      OPENAI_API_KEY: 'sk-openai',
    })
    expect(withSecrets.secrets.anthropicApiKey).toBe('sk-ant')
    expect(withSecrets.secrets.openaiApiKey).toBe('sk-openai')
    expect(withSecrets.secrets.googleApiKey).toBeUndefined()
    expect(withSecrets.secrets.moonshotApiKey).toBeUndefined()
  })

  it('treats provider secrets as optional (nothing breaks when all absent)', () => {
    const cfg = parseConfig(base)
    expect(cfg.secrets).toEqual({
      anthropicApiKey: undefined,
      openaiApiKey: undefined,
      googleApiKey: undefined,
      moonshotApiKey: undefined,
    })
  })
})
