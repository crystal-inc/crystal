import { describe, expect, it } from 'vitest'
import { parseConfig } from '../../../src/shared/config/env'

const base = {
  NODE_ENV: 'test',
  PORT: '3001',
  LOG_LEVEL: 'info',
  BROWSERBASE_API_KEY: 'bb_key',
  BROWSERBASE_PROJECT_ID: 'proj_1',
}

describe('parseConfig', () => {
  it('parses a valid env into a typed config', () => {
    const cfg = parseConfig(base)
    expect(cfg.port).toBe(3001)
    expect(cfg.capture.browserbaseApiKey).toBe('bb_key')
  })

  it('throws a readable error when a required var is missing', () => {
    const withoutKey: Record<string, unknown> = { ...base }
    delete withoutKey.BROWSERBASE_API_KEY
    expect(() => parseConfig(withoutKey)).toThrow(/BROWSERBASE_API_KEY/)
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
