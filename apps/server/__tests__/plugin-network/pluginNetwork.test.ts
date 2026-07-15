import { describe, expect, it } from 'vitest';
import { createPluginNetworkTokenService, MemoryNonceStore } from '../../src/features/plugin-network/token';
import { isPublicAddress } from '../../src/shared/security/networkAddress';
import { createPluginNetworkBroker, type NetworkTransport } from '../../src/features/plugin-network/broker';
import type { PluginNetworkClaims } from '@repo/api-contracts';

const claims: PluginNetworkClaims = {
  version: 1 as const,
  audience: 'glaze-plugin-network' as const,
  userId: 'user-1',
  sessionId: 'session-1',
  pluginId: 'example.plugin',
  artifactDigest: 'a'.repeat(64),
  origins: ['https://api.example.com', 'https://cdn.example.com'],
  methods: ['GET', 'POST'],
  requestHeaders: ['content-type', 'x-request-id'],
  maxRequestBytes: 32,
  maxResponseBytes: 64,
  timeoutMs: 5_000,
  expiresAt: 2_000,
  nonce: 'abcdefghijklmnopqrstuv',
};

describe('plugin network capability', () => {
  it.each([
    '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.0.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1',
    '::ffff:127.0.0.1',
  ])('rejects non-public address %s', (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])('accepts public address %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it('binds signed tokens to expiry, audience and one-time nonce', () => {
    const service = createPluginNetworkTokenService({ secret: new Uint8Array(32).fill(7), now: () => 1_000, nonces: new MemoryNonceStore(), isActive: () => true });
    const token = service.issue(claims);
    expect(service.consume(token)).toEqual({ ok: true, claims });
    expect(service.consume(token)).toMatchObject({ ok: false, error: { kind: 'TokenReplayed' } });

    const expired = createPluginNetworkTokenService({ secret: new Uint8Array(32).fill(7), now: () => 3_000, nonces: new MemoryNonceStore(), isActive: () => true });
    expect(expired.consume(token)).toMatchObject({ ok: false, error: { kind: 'TokenExpired' } });
  });

  it('refuses malformed grants, tampering and revoked sessions at the token boundary', () => {
    const active = createPluginNetworkTokenService({ secret: new Uint8Array(32).fill(3), now: () => 1_000, nonces: new MemoryNonceStore(), isActive: () => true });
    expect(() => active.issue({ ...claims, origins: ['https://*.example.com'] })).toThrow();
    const token = active.issue(claims);
    expect(active.consume(`${token.slice(0, -1)}x`)).toMatchObject({ ok: false });

    const revoked = createPluginNetworkTokenService({ secret: new Uint8Array(32).fill(3), now: () => 1_000, nonces: new MemoryNonceStore(), isActive: () => false });
    expect(revoked.consume(token)).toMatchObject({ ok: false, error: { kind: 'TokenRevoked' } });
  });

  it('pins validated DNS, strips headers, and revalidates every redirect', async () => {
    const calls: Array<{ url: string; address: string; headers: Readonly<Record<string, string>> }> = [];
    const transport: NetworkTransport = {
      async request(input) {
        calls.push({ url: input.url.href, address: input.address, headers: input.headers });
        return calls.length === 1
          ? { status: 302, headers: { location: 'https://cdn.example.com/final', 'set-cookie': 'secret=1' }, body: new Uint8Array() }
          : { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'secret=2' }, body: new TextEncoder().encode('{}') };
      },
    };
    const tokens = createPluginNetworkTokenService({ secret: new Uint8Array(32).fill(9), now: () => 1_000, nonces: new MemoryNonceStore(), isActive: () => true });
    const broker = createPluginNetworkBroker({
      tokens,
      resolve: async (hostname) => hostname === 'api.example.com' ? ['93.184.216.34'] : ['151.101.1.69'],
      transport,
    });
    const result = await broker.request({
      token: tokens.issue(claims),
      url: 'https://api.example.com/start',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'nope', Cookie: 'nope' },
      body: new TextEncoder().encode('{}'),
    });
    expect(result).toEqual({ ok: true, response: { status: 200, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode('{}') } });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ address: '93.184.216.34', headers: { 'content-type': 'application/json' } });
    expect(calls[0]?.headers).not.toHaveProperty('authorization');
    expect(calls[1]).toMatchObject({ url: 'https://cdn.example.com/final', address: '151.101.1.69', headers: {} });
  });

  it('rejects mixed public/private DNS answers and an unauthorized redirect', async () => {
    const tokens = createPluginNetworkTokenService({ secret: new Uint8Array(32).fill(5), now: () => 1_000, nonces: new MemoryNonceStore(), isActive: () => true });
    const transport: NetworkTransport = { request: async () => ({ status: 302, headers: { location: 'https://evil.example/final' }, body: new Uint8Array() }) };
    const mixed = createPluginNetworkBroker({ tokens, resolve: async () => ['93.184.216.34', '127.0.0.1'], transport });
    expect(await mixed.request({ token: tokens.issue(claims), url: 'https://api.example.com', method: 'GET', headers: {} }))
      .toMatchObject({ ok: false, error: { kind: 'AddressDenied' } });

    const nextClaims = { ...claims, nonce: 'zyxwvutsrqponmlkjihgfe' };
    const redirected = createPluginNetworkBroker({ tokens, resolve: async () => ['93.184.216.34'], transport });
    expect(await redirected.request({ token: tokens.issue(nextClaims), url: 'https://api.example.com', method: 'GET', headers: {} }))
      .toMatchObject({ ok: false, error: { kind: 'OriginDenied' } });
  });
});
