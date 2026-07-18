import { describe, expect, it } from 'vitest'
import { createBrokerNetworkRequestUseCase } from '@/features/plugin-network/application/broker-network-request.usecase'
import { createHmacPluginNetworkTokenAdapter } from '@/features/plugin-network/adapters/outbound/hmac-plugin-network-token.adapter'
import { createMemoryNonceStoreAdapter } from '@/features/plugin-network/adapters/outbound/memory-nonce-store.adapter'
import type { NetworkTransportPort } from '@/features/plugin-network/domain/ports/network-transport.port'
import { pluginNetworkClaims as claims } from '../fixtures/claims'

function tokens(fill: number) {
  return createHmacPluginNetworkTokenAdapter({
    secret: new Uint8Array(32).fill(fill),
    now: () => 1_000,
    nonces: createMemoryNonceStoreAdapter(),
    grants: { isActive: () => true },
  })
}

describe('broker network request use case', () => {
  it('pins validated DNS, strips headers, and revalidates every redirect', async () => {
    const calls: Array<{
      url: string
      address: string
      headers: Readonly<Record<string, string>>
    }> = []
    const transport: NetworkTransportPort = {
      async request(input) {
        calls.push({ url: input.url.href, address: input.address, headers: input.headers })
        return calls.length === 1
          ? {
              status: 302,
              headers: {
                location: 'https://cdn.example.com/final',
                'set-cookie': 'secret=1',
              },
              body: new Uint8Array(),
            }
          : {
              status: 200,
              headers: { 'content-type': 'application/json', 'set-cookie': 'secret=2' },
              body: new TextEncoder().encode('{}'),
            }
      },
    }
    const tokenService = tokens(9)
    const request = createBrokerNetworkRequestUseCase({
      tokens: tokenService,
      resolver: {
        resolve: async (hostname) =>
          hostname === 'api.example.com' ? ['93.184.216.34'] : ['151.101.1.69'],
      },
      transport,
    })

    const result = await request({
      token: tokenService.issue(claims),
      url: 'https://api.example.com/start',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'nope',
        Cookie: 'nope',
      },
      body: new TextEncoder().encode('{}'),
    })

    expect(result).toEqual({
      ok: true,
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: new TextEncoder().encode('{}'),
      },
    })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({
      address: '93.184.216.34',
      headers: { 'content-type': 'application/json' },
    })
    expect(calls[0]?.headers).not.toHaveProperty('authorization')
    expect(calls[1]).toMatchObject({
      url: 'https://cdn.example.com/final',
      address: '151.101.1.69',
      headers: {},
    })
  })

  it('rejects mixed public/private DNS answers and an unauthorized redirect', async () => {
    const tokenService = tokens(5)
    const transport: NetworkTransportPort = {
      request: async () => ({
        status: 302,
        headers: { location: 'https://evil.example/final' },
        body: new Uint8Array(),
      }),
    }
    const mixed = createBrokerNetworkRequestUseCase({
      tokens: tokenService,
      resolver: { resolve: async () => ['93.184.216.34', '127.0.0.1'] },
      transport,
    })
    expect(
      await mixed({
        token: tokenService.issue(claims),
        url: 'https://api.example.com',
        method: 'GET',
        headers: {},
      }),
    ).toMatchObject({ ok: false, error: { kind: 'AddressDenied' } })

    const nextClaims = { ...claims, nonce: 'zyxwvutsrqponmlkjihgfe' }
    const redirected = createBrokerNetworkRequestUseCase({
      tokens: tokenService,
      resolver: { resolve: async () => ['93.184.216.34'] },
      transport,
    })
    expect(
      await redirected({
        token: tokenService.issue(nextClaims),
        url: 'https://api.example.com',
        method: 'GET',
        headers: {},
      }),
    ).toMatchObject({ ok: false, error: { kind: 'OriginDenied' } })
  })
})
