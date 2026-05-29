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
})
