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

  it('derives logLevel from NODE_ENV when LOG_LEVEL is unset', () => {
    const { LOG_LEVEL: _omit, ...noLevel } = base
    expect(parseConfig({ ...noLevel, NODE_ENV: 'production' }).logLevel).toBe('info')
    expect(parseConfig({ ...noLevel, NODE_ENV: 'development' }).logLevel).toBe('debug')
    expect(parseConfig({ ...noLevel, NODE_ENV: 'test' }).logLevel).toBe('debug')
  })

  it('lets an explicit LOG_LEVEL override the NODE_ENV-derived default (incl. prod)', () => {
    expect(parseConfig({ ...base, NODE_ENV: 'production', LOG_LEVEL: 'debug' }).logLevel).toBe('debug')
    expect(parseConfig({ ...base, NODE_ENV: 'development', LOG_LEVEL: 'warn' }).logLevel).toBe('warn')
  })

  it('throws a readable error naming an invalid var', () => {
    expect(() => parseConfig({ ...base, LOG_LEVEL: 'nope' })).toThrow(/LOG_LEVEL/)
  })

  it('exposes provider secrets when present and leaves them undefined when absent', () => {
    const withSecrets = parseConfig({
      ...base,
      ANTHROPIC_API_KEY: 'sk-ant',
      OPENAI_API_KEY: 'sk-openai',
      PLUGIN_NETWORK_TOKEN_SECRET: 'a'.repeat(43),
    })
    expect(withSecrets.secrets.anthropicApiKey).toBe('sk-ant')
    expect(withSecrets.secrets.openaiApiKey).toBe('sk-openai')
    expect(withSecrets.secrets.googleApiKey).toBeUndefined()
    expect(withSecrets.secrets.moonshotApiKey).toBeUndefined()
    expect(withSecrets.secrets.pluginNetworkTokenSecret).toBe('a'.repeat(43))
  })

  it('treats provider secrets as optional (nothing breaks when all absent)', () => {
    const cfg = parseConfig(base)
    expect(cfg.secrets).toEqual({
      anthropicApiKey: undefined,
      openaiApiKey: undefined,
      googleApiKey: undefined,
      moonshotApiKey: undefined,
      pluginNetworkTokenSecret: undefined,
    })
  })
})
