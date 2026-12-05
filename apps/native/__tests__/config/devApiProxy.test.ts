import {
  createServer as createHttpServer,
  request as httpRequest,
  type Server,
} from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { createServer as createViteServer } from 'vite';
import { devApiProxy } from '../../../../scripts/dev-api-proxy';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing test server port.');
  return `http://localhost:${address.port}`;
}

it('serves auth, original assets and RPC through one origin without trusting foreign auth origins', async () => {
  let publicOrigin = '';
  const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const backend = createHttpServer((request, response) => {
    if (request.url?.startsWith('/design-assets/download?token=test')) {
      response.setHeader('Content-Type', 'image/png');
      response.end(bytes);
      return;
    }
    if (request.headers.origin !== publicOrigin) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/auth/session') {
      response.setHeader(
        'Set-Cookie',
        'session=test; HttpOnly; Secure; SameSite=Strict',
      );
    }
    response.end(
      JSON.stringify({ path: request.url, origin: request.headers.origin }),
    );
  });
  const apiOrigin = await listen(backend);
  const frontend = createHttpServer();
  publicOrigin = await listen(frontend);
  const vite = await createViteServer({
    configFile: false,
    envDir: false,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      hmr: false,
      proxy: devApiProxy(apiOrigin, publicOrigin),
    },
  });
  cleanups.push(() => vite.close());
  frontend.on('request', (request, response) =>
    vite.middlewares(request, response),
  );

  const session = await fetch(`${publicOrigin}/auth/session`, {
    headers: { 'Sec-Fetch-Site': 'same-origin' },
  });
  expect(session.status).toBe(200);
  expect(await session.json()).toEqual({
    path: '/auth/session',
    origin: publicOrigin,
  });
  expect(session.headers.get('set-cookie')).toContain('HttpOnly');
  expect(session.headers.get('set-cookie')).toContain('SameSite=Strict');
  expect(session.headers.get('set-cookie')).not.toContain('Secure');
  const github = await fetch(`${publicOrigin}/integrations/github/status`, {
    headers: { 'Sec-Fetch-Site': 'same-origin' },
  });
  expect(github.status).toBe(200);
  expect(await github.json()).toEqual({
    path: '/integrations/github/status',
    origin: publicOrigin,
  });
  const forgedGithub = await fetch(
    `${publicOrigin}/integrations/github/status`,
    {
      headers: {
        Origin: 'https://foreign.test',
        'Sec-Fetch-Site': 'same-origin',
      },
    },
  );
  expect(forgedGithub.status).toBe(403);
  const forged = await fetch(`${publicOrigin}/auth/session`, {
    headers: {
      Origin: 'https://foreign.test',
      'Sec-Fetch-Site': 'same-origin',
    },
  });
  expect(forged.status).toBe(403);
  const missing = await fetch(`${publicOrigin}/auth/session`);
  expect(missing.status).toBe(403);
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(
      `${publicOrigin}/auth/session`,
      { headers: { Host: 'foreign.test', 'Sec-Fetch-Site': 'same-origin' } },
      (response) => {
        response.resume();
        response.once('end', () => resolve(response.statusCode));
      },
    );
    request.once('error', reject);
    request.end();
  });
  expect(wrongHost).toBe(403);
  const asset = await fetch(
    `${publicOrigin}/design-assets/download?token=test`,
  );
  expect(asset.status).toBe(200);
  expect(new Uint8Array(await asset.arrayBuffer())).toEqual(bytes);
  const rpc = await fetch(`${publicOrigin}/rpc/probe`, {
    method: 'POST',
    headers: { Origin: publicOrigin },
  });
  expect(await rpc.json()).toEqual({
    path: '/rpc/probe',
    origin: publicOrigin,
  });
});

it('forwards hosted turn MCP requests to the API with their credentials and body intact', async () => {
  const backend = createHttpServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify({
        path: request.url,
        method: request.method,
        authorization: request.headers.authorization,
        body,
      }),
    );
  });
  const apiOrigin = await listen(backend);
  const frontend = createHttpServer();
  const publicOrigin = await listen(frontend);
  const vite = await createViteServer({
    configFile: false,
    envDir: false,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      hmr: false,
      proxy: devApiProxy(apiOrigin, publicOrigin),
    },
  });
  cleanups.push(() => vite.close());
  frontend.on('request', (request, response) =>
    vite.middlewares(request, response),
  );

  const response = await fetch(`${publicOrigin}/agent-turn-tools/turn-1/mcp`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer test-turn-token',
      'Content-Type': 'application/json',
    },
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    path: '/agent-turn-tools/turn-1/mcp',
    method: 'POST',
    authorization: 'Bearer test-turn-token',
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
  });
});

it.each([
  '/rpc/probe',
  '/mcp/probe',
  '/auth/probe',
  '/integrations/github/probe',
  '/design-assets/probe',
])(
  'closes an interrupted upstream response on %s so consumers can reconnect',
  async (path) => {
    let interrupt: (() => void) | undefined;
    let calls = 0;
    const backend = createHttpServer((_request, response) => {
      if (++calls > 1) {
        response.end('reconnected');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write('data: connected\n\n');
      interrupt = () => response.destroy();
    });
    const apiOrigin = await listen(backend);
    const frontend = createHttpServer();
    const publicOrigin = await listen(frontend);
    const vite = await createViteServer({
      configFile: false,
      envDir: false,
      appType: 'custom',
      optimizeDeps: { noDiscovery: true },
      server: {
        middlewareMode: true,
        hmr: false,
        proxy: devApiProxy(apiOrigin, publicOrigin),
      },
    });
    cleanups.push(() => vite.close());
    frontend.on('request', (request, response) =>
      vite.middlewares(request, response),
    );
    const controller = new AbortController();
    try {
      const response = await fetch(`${publicOrigin}${path}`, {
        signal: controller.signal,
      });
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(
        'data: connected\n\n',
      );
      interrupt!();
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          reader.read().then(
            (chunk) => (chunk.done ? 'closed' : 'data'),
            () => 'rejected',
          ),
          new Promise<string>((resolve) => {
            timeout = setTimeout(() => resolve('stalled'), 500);
          }),
        ]);
        expect(['closed', 'rejected']).toContain(result);
      } finally {
        clearTimeout(timeout);
      }
      expect(await (await fetch(`${publicOrigin}${path}`)).text()).toBe(
        'reconnected',
      );
    } finally {
      controller.abort();
    }
  },
);
