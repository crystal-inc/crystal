import {
  createServer as createHttpServer,
  get,
  type IncomingMessage,
} from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createViteServer } from 'vite';
import { expect, it } from 'vitest';
import config from '../../vite.config';

async function requestAuth(
  endpoint: string,
  headers: Record<string, string> = {},
) {
  // Node fetch ignores Host overrides; use HTTP directly to exercise the host guard.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(endpoint, { headers }, resolve).on('error', reject);
  });
  let body = '';
  for await (const chunk of response) body += chunk;
  return {
    body: JSON.parse(body),
    cookies: response.headers['set-cookie'] ?? [],
    status: response.statusCode,
  };
}

it('supports local WebKit cookies while preserving the auth origin boundary', async () => {
  if (typeof config === 'function') throw new Error('Expected static config');
  const authProxy = config.server?.proxy?.['/auth'];
  if (!authProxy || typeof authProxy === 'string') {
    throw new Error('Expected the native auth proxy');
  }
  const upstream = createHttpServer((request, response) => {
    if (request.url !== '/auth/session/unauthenticated')
      response.setHeader('set-cookie', [
        'crystal_access_token=test; Path=/; Secure; HttpOnly; SameSite=Lax',
        'crystal_refresh_token=test; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=60',
      ]);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ origin: request.headers.origin ?? null }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const upstreamAddress = upstream.address();
  if (!upstreamAddress || typeof upstreamAddress === 'string') {
    throw new Error('Expected a TCP server');
  }
  const fixtureDirectory = mkdtempSync(join(tmpdir(), 'crystal-auth-proxy-'));
  const vite = await createViteServer({
    configFile: false,
    root: fixtureDirectory,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    server: {
      host: '127.0.0.1',
      port: 0,
      proxy: {
        '/auth': {
          ...authProxy,
          target: `http://127.0.0.1:${upstreamAddress.port}`,
        },
      },
    },
  });
  try {
    await vite.listen();
    const address = vite.httpServer?.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP proxy');
    }
    const endpoint = `http://127.0.0.1:${address.port}/auth/session`;
    const response = await requestAuth(endpoint, {
      host: 'localhost:5172',
      'sec-fetch-site': 'same-origin',
    });
    expect(response.body).toEqual({ origin: 'http://localhost:5172' });
    expect(response.cookies).toEqual([
      'crystal_access_token=test; Path=/; HttpOnly; SameSite=Lax',
      'crystal_refresh_token=test; Path=/; HttpOnly; SameSite=Lax; Max-Age=60',
    ]);

    const crossOrigin = await requestAuth(endpoint, {
      host: 'localhost:5172',
      origin: 'https://untrusted.example',
      'sec-fetch-site': 'same-origin',
    });
    expect(crossOrigin.body).toEqual({ origin: 'https://untrusted.example' });
    const crossSite = await requestAuth(endpoint, {
      host: 'localhost:5172',
      'sec-fetch-site': 'cross-site',
    });
    expect(crossSite.body).toEqual({ origin: null });
    const withoutOrigin = await requestAuth(endpoint);
    expect(withoutOrigin.body).toEqual({ origin: null });
    expect(withoutOrigin.cookies[0]).toContain('; Secure;');

    const withoutCookies = await requestAuth(`${endpoint}/unauthenticated`, {
      host: 'localhost:5172',
      'sec-fetch-site': 'same-origin',
    });
    expect(withoutCookies.status).toBe(200);
    expect(withoutCookies.cookies).toEqual([]);
  } finally {
    await vite.close();
    upstream.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve())),
    );
    rmSync(fixtureDirectory, { recursive: true, force: true });
  }
});
