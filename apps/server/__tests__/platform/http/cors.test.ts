import { describe, expect, it } from 'vitest'
import type { AppConfig } from '@/shared/config/env'
import { resolveCorsOrigin } from '@/platform/http/server'

function cfg(env: AppConfig['env'], corsOrigins: string[]): AppConfig {
  return { env, port: 0, logLevel: 'error', corsOrigins, secrets: {} }
}

/** Drive the resolved `origin` value the way @fastify/cors does and return its allow decision. */
function allows(origin: ReturnType<typeof resolveCorsOrigin>, reqOrigin: string | undefined): boolean {
  if (typeof origin === 'function') {
    let allowed = false
    origin(reqOrigin, (_err, value) => {
      allowed = value === true
    })
    return allowed
  }
  return reqOrigin !== undefined && Array.isArray(origin) && origin.includes(reqOrigin)
}

describe('resolveCorsOrigin', () => {
  it('production: returns ONLY the configured origins (strict allowlist)', () => {
    const origin = resolveCorsOrigin(cfg('production', ['https://app.example.com']))
    expect(origin).toEqual(['https://app.example.com'])
    expect(allows(origin, 'https://app.example.com')).toBe(true)
    expect(allows(origin, 'http://localhost:5174')).toBe(false)
  })

  it('development: allows the configured origins AND any loopback port, blocks the rest', () => {
    const origin = resolveCorsOrigin(cfg('development', ['http://localhost:5173']))
    expect(typeof origin).toBe('function')
    expect(allows(origin, 'http://localhost:5173')).toBe(true) // configured
    expect(allows(origin, 'http://localhost:5199')).toBe(true) // shifted Vite port
    expect(allows(origin, 'http://127.0.0.1:8080')).toBe(true)
    expect(allows(origin, 'https://[::1]:3000')).toBe(true)
    expect(allows(origin, undefined)).toBe(true) // curl / server-to-server (no Origin)
    expect(allows(origin, 'https://evil.example.com')).toBe(false)
  })

  it('test env: behaves like development (loopback allowed)', () => {
    const origin = resolveCorsOrigin(cfg('test', []))
    expect(allows(origin, 'http://localhost:4321')).toBe(true)
    expect(allows(origin, 'https://evil.example.com')).toBe(false)
  })
})
