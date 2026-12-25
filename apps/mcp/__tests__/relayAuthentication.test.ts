import assert from 'node:assert/strict';
import { portOf, closeServer } from './_http';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startLocalServer } from '../src/localServer.js';
import {
  createRelayFetch,
  authenticateRelay,
} from '../src/relayAuthentication.js';
import { RELAY_PROTOCOL_VERSION } from '../src/relayProtocol.js';
import { fakeRelay } from './_fakeRelay';

test('background reconnect and shutdown never authorize a replacement listener', async () => {
  const key = randomBytes(32).toString('base64url');
  const hostOrigin = 'tauri://localhost';
  const backend = createServer(async (request, response) => {
    if (
      request.method !== 'POST' ||
      request.url !== '/mcp/host-grants/verify'
    ) {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        binding: JSON.parse(body),
        userId: 'user',
        sessionId: 'session',
        sessionGeneration: 1,
        expiresAt: Date.now() + 120_000,
      }),
    );
  });
  let relay: Awaited<ReturnType<typeof startLocalServer>> | undefined;
  let replacement: Server | undefined;
  let client: Client | undefined;
  let transport: StreamableHTTPClientTransport | undefined;
  const polling = new AbortController();
  let poll;
  try {
    backend.listen(0, '127.0.0.1');
    await once(backend, 'listening');
    const config = {
      origin: 'http://127.0.0.1:0',
      apiOrigin: `http://127.0.0.1:${portOf(backend)}`,
      hostOrigins: [hostOrigin],
    };
    relay = await startLocalServer({ ...config, port: 0, credential: key });
    const origin = relay.origin;
    const registered = await fetch(origin + '/host/register', {
      method: 'POST',
      headers: { Origin: hostOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({
        hostId: randomUUID(),
        surface: 'app',
        grant: 'test-grant',
      }),
    });
    const { hostToken } = await registered.json();
    const headers = {
      Origin: hostOrigin,
      Authorization: 'Bearer ' + hostToken,
      'content-type': 'application/json',
    };
    poll = (async () => {
      while (!polling.signal.aborted) {
        const response = await fetch(origin + '/host/poll', {
          headers,
          signal: polling.signal,
        });
        if (response.status === 204) continue;
        const command = await response.json();
        if (command.name !== '__describe') continue;
        await fetch(origin + '/host/results', {
          method: 'POST',
          headers,
          signal: polling.signal,
          body: JSON.stringify({
            callId: command.callId,
            result: {
              content: [],
              structuredContent: { tools: [], instructions: '' },
            },
          }),
        });
      }
    })().catch((error) => {
      if (!polling.signal.aborted) throw error;
    });
    let streamOpened = false;
    const relayFetch = createRelayFetch(config, key, origin);
    transport = new StreamableHTTPClientTransport(new URL(origin + '/mcp'), {
      fetch: async (input, init) => {
        const response = await relayFetch(input, init);
        if (init?.method === 'GET' && response.ok) streamOpened = true;
        return response;
      },
    });
    client = new Client({ name: 'relay-security-check', version: '1' });
    await client.connect(transport);
    // Wait for the GET to reach the original relay. A delayed first GET must
    // not count as a reconnect to the replacement.
    await expect.poll(() => streamOpened, { timeout: 5000 }).toBe(true);
    polling.abort();
    await poll;
    await relay.close();
    relay = undefined;
    const requests: {
      url: string | undefined;
      authorization: string | undefined;
    }[] = [];
    replacement = createServer((request, response) => {
      requests.push({
        url: request.url,
        authorization: request.headers.authorization,
      });
      response.end('another app');
    });
    replacement.listen(Number(new URL(origin).port), '127.0.0.1');
    await once(replacement, 'listening');
    await expect
      .poll(() => requests.length, { timeout: 5000 })
      .toBeGreaterThan(0);
    await assert.rejects(
      transport.terminateSession(),
      /MCP_RELAY_IDENTITY_FAILED/,
    );
    assert.ok(
      requests.length >= 2,
      'both background reconnect and DELETE must check relay identity',
    );
    assert.ok(requests.every((request) => request.url?.startsWith('/health?')));
    assert.ok(requests.every((request) => request.authorization === undefined));
  } finally {
    polling.abort();
    await poll;
    await client?.close();
    await relay?.close();
    if (replacement) {
      await closeServer(replacement);
    }
    await closeServer(backend);
  }
});

test('a derived bearer cannot authorize another relay of the same installation', async () => {
  const credential = randomBytes(32).toString('base64url');
  const config = {
    origin: 'http://127.0.0.1:0',
    apiOrigin: 'https://api.crystal.design',
    hostOrigins: ['tauri://localhost'],
  };
  const first = await startLocalServer({ ...config, port: 0, credential });
  const second = await startLocalServer({ ...config, port: 0, credential });
  try {
    const status = await (
      await fetch(first.origin + '/health?challenge=' + 'a'.repeat(43))
    ).json();
    assert.equal(status.protocolVersion, RELAY_PROTOCOL_VERSION);
    const identity = await authenticateRelay(config, credential, first.origin);
    assert.ok(identity);
    assert.notEqual(identity.clientToken, credential);
    const challenge = await (
      await fetch(first.origin + '/host/challenge')
    ).json();
    assert.equal(identity.relayId, challenge.relayId);
    const response = await fetch(second.origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + identity.clientToken },
    });
    assert.equal(response.status, 401);
  } finally {
    await first.close();
    await second.close();
  }
});

test('the protocol version is covered by the relay proof', async (t) => {
  const credential = randomBytes(32).toString('base64url');
  const config = {
    origin: 'http://127.0.0.1:0',
    apiOrigin: 'https://api.crystal.design',
    hostOrigins: ['tauri://localhost'],
  };
  const genuine = await fakeRelay(t, {
    credential,
    ...config,
    signed: RELAY_PROTOCOL_VERSION,
  });
  assert.ok(await authenticateRelay(config, credential, genuine));
  for (const signed of [undefined, RELAY_PROTOCOL_VERSION - 1]) {
    const tampered = await fakeRelay(t, {
      credential,
      ...config,
      signed,
      reported: RELAY_PROTOCOL_VERSION,
    });
    assert.equal(
      await authenticateRelay(config, credential, tampered),
      undefined,
    );
  }
});
