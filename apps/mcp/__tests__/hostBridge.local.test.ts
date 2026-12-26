import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createHostBridge } from '../src/hostBridge';
import { createMcpRequestHandler } from '../src/handleRequest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { signLocalHostAuthorization } from '../src/localHostAuthorization';
import { HostAccessError } from '../src/access';
import { closeServer, portOf } from './_http';

const scope = {
  userId: 'user',
  sessionId: 'session',
  libraryId: 'library',
};
async function fixture(hostScope = scope) {
  let origin = '';
  const backendVerify = vi.fn(async () => {
    throw new HostAccessError('revoked', 401);
  });
  const toolsChanged = vi.fn();
  const bridge = createHostBridge({
    origin: () => origin,
    onToolsChanged: toolsChanged,
    allowedOrigins: () => ['tauri://localhost'],
    verify: backendVerify,
    localCredential: 'installation',
  });
  const mcp = createMcpRequestHandler(
    {
      describe: async () => ({
        instructions: '',
        tools: [
          {
            name: 'read',
            description: 'read',
            inputSchema: { type: 'object' },
          },
        ],
      }),
      call: (name, input, context) =>
        bridge.execution.execute(name, input, context),
    },
    { credential: () => 'client-test-token' },
  );
  const http = createServer((req, res) => {
    const path = new URL(req.url!, origin).pathname;
    void (path === '/mcp' ? mcp(req, res) : bridge.handle(path, req, res));
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  origin = `http://127.0.0.1:${portOf(http)}`;
  const hostId = randomUUID();
  const binding = { relayId: bridge.relayId, hostId, relayOrigin: origin };
  const authorization = signLocalHostAuthorization(
    'installation',
    binding,
    hostScope,
    Date.now() + 60_000,
  );
  const post = (
    path: string,
    body: unknown,
    token?: string,
    requestOrigin = 'tauri://localhost',
  ) =>
    fetch(origin + path, {
      method: 'POST',
      headers: {
        Origin: requestOrigin,
        'content-type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
  const poll = (token: string) =>
    fetch(origin + '/host/poll', {
      headers: {
        Origin: 'tauri://localhost',
        Authorization: 'Bearer ' + token,
      },
    });
  const register = () =>
    post('/host/register', { hostId, surface: 'app', authorization });
  return {
    origin,
    bridge,
    backendVerify,
    toolsChanged,
    binding,
    authorization,
    post,
    poll,
    register,
    close: async () => {
      bridge.close();
      await mcp.close();
      await closeServer(http);
    },
  };
}
it('registers a native local host without consulting backend authority', async () => {
  const f = await fixture();
  const client = new Client({ name: 'local-authority-test', version: '1' });
  try {
    const registered = await f.register();
    expect(registered.status).toBe(200);
    const { hostToken } = await registered.json();
    const transport = new StreamableHTTPClientTransport(
      new URL(f.origin + '/mcp'),
      {
        requestInit: { headers: { Authorization: 'Bearer client-test-token' } },
      },
    );
    await client.connect(transport);
    const pending = client.callTool({ name: 'read', arguments: {} });
    const command = await (await f.poll(hostToken)).json();
    expect(
      (
        await f.post(
          '/host/results',
          {
            callId: command.callId,
            result: { content: [], structuredContent: { local: true } },
          },
          hostToken,
        )
      ).status,
    ).toBe(200);
    const result = CallToolResultSchema.parse(await pending);
    const forgedRegistration = await f.post('/host/register', {
      hostId: f.binding.hostId,
      surface: 'app',
      authorization: { ...f.authorization, proof: 'x'.repeat(43) },
    });
    const wrongOriginRegistration = await f.post(
      '/host/register',
      {
        hostId: f.binding.hostId,
        surface: 'app',
        authorization: f.authorization,
      },
      undefined,
      'https://evil.example',
    );
    expect(registered.status).toBe(200);
    expect(result.structuredContent).toEqual({ local: true });
    expect(f.backendVerify).not.toHaveBeenCalled();
    expect(forgedRegistration.status).toBe(401);
    expect(wrongOriginRegistration.status).toBe(403);
    const other = f.bridge.execution.execute(
      'read',
      {},
      { connectionId: 'two', signal: new AbortController().signal },
    );
    const otherCommand = await (await f.poll(hostToken)).json();
    await f.post(
      '/host/results',
      { callId: otherCommand.callId, result: { content: [] } },
      hostToken,
    );
    await other;
    const connectionId = command.connectionId;
    await f.bridge.releaseConnection(connectionId);
    expect(await (await f.poll(hostToken)).json()).toEqual({
      kind: 'release-connection',
      connectionId,
    });
    const interrupted = f.bridge.execution.execute(
      'read',
      {},
      { connectionId: 'two', signal: new AbortController().signal },
    );
    const rejection = expect(interrupted).rejects.toThrow('disconnected');
    await f.post('/host/disconnect', {}, hostToken);
    await rejection;
  } finally {
    await client.close();
    await f.close();
  }
});
it('rejects bypasses, authority switching and scope adoption; hosted still verifies revocation', async () => {
  const f = await fixture();
  try {
    for (const authorization of [
      { kind: 'local' },
      true,
      { ...f.authorization, extra: true },
    ])
      expect(
        (
          await f.post('/host/register', {
            hostId: f.binding.hostId,
            surface: 'app',
            authorization,
          })
        ).status,
      ).toBe(401);
    expect(
      (
        await f.post('/host/register', {
          hostId: f.binding.hostId,
          surface: 'plugin',
          authorization: f.authorization,
        })
      ).status,
    ).toBe(400);
    const { hostToken } = await (await f.register()).json();
    expect(
      (await f.post('/host/renew', { grant: 'hosted' }, hostToken)).status,
    ).toBe(401);
    for (const field of ['userId', 'sessionId', 'libraryId'] as const) {
      const authorization = signLocalHostAuthorization(
        'installation',
        f.binding,
        { ...scope, [field]: 'other' },
        Date.now() + 60_000,
      );
      expect(
        (await f.post('/host/renew', { authorization }, hostToken)).status,
      ).toBe(401);
      expect(
        (
          await f.post('/host/register', {
            hostId: f.binding.hostId,
            surface: 'app',
            authorization,
          })
        ).status,
      ).toBe(field === 'userId' ? 409 : 401);
    }
    expect(
      (
        await f.post(
          '/host/renew',
          { authorization: f.authorization },
          hostToken,
        )
      ).status,
    ).toBe(200);
    const pending = f.bridge.execution.execute(
      'read',
      {},
      { connectionId: 'bound', signal: new AbortController().signal },
    );
    const cmd = await (await f.poll(hostToken)).json();
    await f.post(
      '/host/results',
      { callId: cmd.callId, result: { content: [] } },
      hostToken,
    );
    await pending;
    await f.post('/host/disconnect', {}, hostToken);
    const nextAuth = signLocalHostAuthorization(
      'installation',
      f.binding,
      { ...scope, libraryId: 'other' },
      Date.now() + 60_000,
    );
    expect(
      (
        await f.post('/host/register', {
          hostId: f.binding.hostId,
          surface: 'app',
          authorization: nextAuth,
        })
      ).status,
    ).toBe(200);
    await expect(
      f.bridge.execution.execute(
        'read',
        {},
        { connectionId: 'bound', signal: new AbortController().signal },
      ),
    ).rejects.toThrow('changed');
    expect(f.backendVerify).not.toHaveBeenCalled();
    expect(
      (
        await f.post('/host/register', {
          hostId: randomUUID(),
          surface: 'app',
          grant: 'revoked',
        })
      ).status,
    ).toBe(401);
    expect(f.backendVerify).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('expires local admission on every poll and rejects its pending work', async () => {
  const f = await fixture();
  try {
    const { hostToken } = await (await f.register()).json();
    const pending = f.bridge.execution.execute(
      'read',
      {},
      { connectionId: 'expired', signal: new AbortController().signal },
    );
    const rejection = expect(pending).rejects.toThrow('authority');
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(f.authorization.claims.expiresAt);
    try {
      expect((await f.poll(hostToken)).status).toBe(401);
      await rejection;
    } finally {
      clock.mockRestore();
    }
    expect(f.backendVerify).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('every session outlives the host reconnecting for the same library; a new sign-in session needs a new MCP session', async () => {
  const f = await fixture();
  const answer = async (token: string) => {
    const command = await (await f.poll(token)).json();
    await f.post(
      '/host/results',
      { callId: command.callId, result: { content: [] } },
      token,
    );
  };
  const call = (connectionId: string) =>
    f.bridge.execution.execute(
      'read',
      {},
      { connectionId, signal: new AbortController().signal },
    );
  try {
    f.bridge.followCurrentHost('address');
    const { hostToken: first } = await (await f.register()).json();
    for (const connectionId of ['bearer', 'address']) {
      const pending = call(connectionId);
      await answer(first);
      await pending;
    }
    const reconnect = async (token: string, hostScope: typeof scope) => {
      await f.post('/host/disconnect', {}, token);
      const hostId = randomUUID();
      const authorization = signLocalHostAuthorization(
        'installation',
        { ...f.binding, hostId },
        hostScope,
        Date.now() + 60_000,
      );
      return (
        await (
          await f.post('/host/register', {
            hostId,
            surface: 'app',
            authorization,
          })
        ).json()
      ).hostToken as string;
    };
    // The same library's host comes back (Crystal reconnected): both sessions go on.
    const second = await reconnect(first, scope);
    for (const connectionId of ['bearer', 'address']) {
      const pending = call(connectionId);
      await answer(second);
      await expect(pending).resolves.toBeDefined();
    }
    // Signed in again: a bearer session is bound to the old one, an address follows.
    const third = await reconnect(second, { ...scope, sessionId: 'next' });
    await expect(call('bearer')).rejects.toThrow('Start a new MCP session');
    const followed = call('address');
    await answer(third);
    await expect(followed).resolves.toBeDefined();
  } finally {
    await f.close();
  }
});

it('serves calls through a host admitted for its library', async () => {
  const f = await fixture();
  try {
    const registered = await f.register();
    expect(registered.status).toBe(200);
    const { hostToken } = await registered.json();
    const call = f.bridge.execution.execute(
      'list_files',
      {},
      { connectionId: 'agent', signal: new AbortController().signal },
    );
    const command = await (await f.poll(hostToken)).json();
    expect(command).toMatchObject({ kind: 'call', name: 'list_files' });
    await f.post(
      '/host/results',
      {
        callId: command.callId,
        result: { content: [], structuredContent: { files: [] } },
      },
      hostToken,
    );
    expect((await call).structuredContent).toEqual({ files: [] });
  } finally {
    await f.close();
  }
});

it('tells MCP sessions the tools changed when a connected host says so, and only then', async () => {
  const f = await fixture();
  try {
    const { hostToken } = await (await f.register()).json();
    expect(f.toolsChanged).toHaveBeenCalledOnce();
    expect((await f.post('/host/tools-changed', {})).status).toBe(401);
    expect(f.toolsChanged).toHaveBeenCalledOnce();
    expect((await f.post('/host/tools-changed', {}, hostToken)).status).toBe(
      204,
    );
    expect(f.toolsChanged).toHaveBeenCalledTimes(2);
  } finally {
    await f.close();
  }
});

it('a view that reloaded without saying goodbye does not make calls ambiguous', async () => {
  const f = await fixture();
  try {
    // The first editor view registers and waits for work, then its page reloads:
    // its poll is cut off and it never reaches /host/disconnect.
    const first = await (await f.register()).json();
    const dropped = new AbortController();
    const abandoned = fetch(f.origin + '/host/poll', {
      headers: {
        Origin: 'tauri://localhost',
        Authorization: 'Bearer ' + first.hostToken,
      },
      signal: dropped.signal,
    }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    dropped.abort();
    await abandoned;

    // The reloaded view registers as a new host.
    const hostId = randomUUID();
    const authorization = signLocalHostAuthorization(
      'installation',
      { relayId: f.bridge.relayId, hostId, relayOrigin: f.origin },
      scope,
      Date.now() + 60_000,
    );
    const second = await (
      await f.post('/host/register', { hostId, surface: 'app', authorization })
    ).json();

    const call = f.bridge.execution.execute(
      'list_files',
      {},
      { connectionId: 'agent', signal: new AbortController().signal },
    );
    const command = await (await f.poll(second.hostToken)).json();
    expect(command).toMatchObject({ kind: 'call', name: 'list_files' });
    await f.post(
      '/host/results',
      {
        callId: command.callId,
        result: { content: [], structuredContent: { files: [] } },
      },
      second.hostToken,
    );
    expect((await call).structuredContent).toEqual({ files: [] });
  } finally {
    await f.close();
  }
});
