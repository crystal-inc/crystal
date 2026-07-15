import { describe, expect, it } from 'vitest'
import { createHmacPluginNetworkTokenAdapter } from '@/features/plugin-network/adapters/outbound/hmac-plugin-network-token.adapter'
import { createMemoryNonceStoreAdapter } from '@/features/plugin-network/adapters/outbound/memory-nonce-store.adapter'
import { pluginNetworkClaims as claims } from '../../fixtures/claims'

const service = (options: { readonly now: number; readonly active: boolean; readonly fill: number }) =>
  createHmacPluginNetworkTokenAdapter({
    secret: new Uint8Array(32).fill(options.fill),
    now: () => options.now,
    nonces: createMemoryNonceStoreAdapter(),
    grants: { isActive: () => options.active },
  })

describe('HMAC plugin network token adapter', () => {
  it('binds signed tokens to expiry, audience and one-time nonce', () => {
    const active = service({ now: 1_000, active: true, fill: 7 })
    const token = active.issue(claims)
    expect(active.consume(token)).toEqual({ ok: true, claims })
    expect(active.consume(token)).toMatchObject({
      ok: false,
      error: { kind: 'TokenReplayed' },
    })

    const expired = service({ now: 3_000, active: true, fill: 7 })
    expect(expired.consume(token)).toMatchObject({
      ok: false,
      error: { kind: 'TokenExpired' },
    })
  })

  it('refuses malformed grants, tampering and revoked sessions', () => {
    const active = service({ now: 1_000, active: true, fill: 3 })
    expect(() => active.issue({ ...claims, origins: ['https://*.example.com'] })).toThrow()
    const token = active.issue(claims)
    expect(active.consume(`${token.slice(0, -1)}x`)).toMatchObject({ ok: false })

    const revoked = service({ now: 1_000, active: false, fill: 3 })
    expect(revoked.consume(token)).toMatchObject({
      ok: false,
      error: { kind: 'TokenRevoked' },
    })
  })
})
