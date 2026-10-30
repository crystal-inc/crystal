import { expect, it, vi } from 'vitest';
import { createNativeLocalAgentHost } from '../../src/host/localAgent';

type Listener = { onmessage: (value: unknown) => void };

const toBase64 = (text: string) => Buffer.from(text).toString('base64');

/** An `invoke` that records every call and hands each command's channel to the test. */
function nativeBridge(
  answer: (command: string, args: Record<string, unknown>) => unknown = () =>
    undefined,
) {
  const channels: Listener[] = [];
  const invoke = vi.fn(
    async (command: string, args: Record<string, unknown> = {}) => {
      if (args.channel) channels.push(args.channel as Listener);
      return answer(command, args);
    },
  );
  const host = createNativeLocalAgentHost(invoke, (onmessage) => ({
    onmessage,
  }));
  return { host, invoke, channels };
}

function frames(channel: Listener, requestId: string, payloads: unknown[]) {
  payloads.forEach((payload, sequence) =>
    channel.onmessage({ version: 1, requestId, sequence, payload }),
  );
}

it('streams the agent RPC answer into a Response body, chunks in order', async () => {
  const { host, invoke, channels } = nativeBridge();
  const pending = host.fetch(
    new Request('http://local-agent/rpc/agent/sessions/list?input=1', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    }),
  );
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const [command, args] = invoke.mock.calls[0]!;
  expect(command).toBe('local_agent_rpc');
  const request = args!.request as Record<string, unknown>;
  expect(request).toEqual({
    kind: 'agent-rpc',
    method: 'POST',
    path: '/agent/sessions/list?input=1',
    headers: { 'content-type': 'application/json' },
    body: toBase64('{"a":1}'),
  });
  const requestId = args!.requestId as string;
  frames(channels[0]!, requestId, [
    {
      kind: 'agent-rpc-head',
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    },
    { kind: 'agent-rpc-chunk', data: toBase64('first ') },
    { kind: 'agent-rpc-chunk', data: toBase64('second') },
    { kind: 'agent-rpc-end' },
  ]);
  const response = await pending;
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  expect(await response.text()).toBe('first second');
});

it('aborting the request cancels it in the helper', async () => {
  const { host, invoke, channels } = nativeBridge();
  const controller = new AbortController();
  const pending = host.fetch(
    new Request('http://local-agent/rpc/agent/x', {
      method: 'GET',
      signal: controller.signal,
    }),
  );
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const requestId = invoke.mock.calls[0]![1]!.requestId;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke).toHaveBeenCalledWith('local_agent_rpc_cancel', { requestId });
});

it('aborting after the head errors the body and cancels the request', async () => {
  const { host, invoke, channels } = nativeBridge();
  const controller = new AbortController();
  const pending = host.fetch(
    new Request('http://local-agent/rpc/agent/x', {
      signal: controller.signal,
    }),
  );
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const requestId = invoke.mock.calls[0]![1]!.requestId as string;
  frames(channels[0]!, requestId, [
    { kind: 'agent-rpc-head', status: 200, headers: {} },
  ]);
  const response = await pending;
  controller.abort();
  await expect(response.text()).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke).toHaveBeenCalledWith('local_agent_rpc_cancel', { requestId });
});

it('an error frame fails the request, before or after the head', async () => {
  const { host, invoke, channels } = nativeBridge();
  const early = host.fetch(new Request('http://local-agent/rpc/agent/a'));
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, invoke.mock.calls[0]![1]!.requestId as string, [
    { kind: 'error', code: 'UNAVAILABLE' },
  ]);
  await expect(early).rejects.toThrow('LOCAL_AGENT_UNAVAILABLE');

  const late = host.fetch(new Request('http://local-agent/rpc/agent/b'));
  await vi.waitFor(() => expect(channels).toHaveLength(2));
  const requestId = invoke.mock.calls[1]![1]!.requestId as string;
  channels[1]!.onmessage({
    version: 1,
    requestId,
    sequence: 0,
    payload: { kind: 'agent-rpc-head', status: 500, headers: {} },
  });
  const response = await late;
  channels[1]!.onmessage({
    version: 1,
    requestId,
    sequence: 1,
    payload: { kind: 'error', code: 'UNAVAILABLE' },
  });
  await expect(response.text()).rejects.toThrow('LOCAL_AGENT_UNAVAILABLE');
});

it('a frame out of sequence fails the request rather than corrupting the body', async () => {
  const { host, invoke, channels } = nativeBridge();
  const pending = host.fetch(new Request('http://local-agent/rpc/agent/a'));
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const requestId = invoke.mock.calls[0]![1]!.requestId as string;
  channels[0]!.onmessage({
    version: 1,
    requestId,
    sequence: 0,
    payload: { kind: 'agent-rpc-head', status: 200, headers: {} },
  });
  const response = await pending;
  channels[0]!.onmessage({
    version: 1,
    requestId,
    sequence: 2,
    payload: { kind: 'agent-rpc-chunk', data: toBase64('x') },
  });
  await expect(response.text()).rejects.toThrow('LOCAL_AGENT_INVALID_FRAME');
  expect(invoke).toHaveBeenCalledWith('local_agent_rpc_cancel', { requestId });
});

it('document frames carry base64 bytes and surface the helper error code', async () => {
  const replies: unknown[] = [
    { kind: 'ok' },
    { kind: 'error', code: 'TOO_LARGE' },
    { kind: 'ok' },
  ];
  const { host, invoke } = nativeBridge((command) =>
    command === 'local_agent_document' ? replies.shift() : undefined,
  );
  await host.openDocument('doc-1', new Uint8Array([1, 2, 3]));
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-open', documentId: 'doc-1', snapshot: 'AQID' },
  });
  await expect(
    host.pushEditorUpdate('doc-1', new Uint8Array([4])),
  ).rejects.toThrow('LOCAL_AGENT_TOO_LARGE');
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-update', documentId: 'doc-1', update: 'BA==' },
  });
  await host.closeDocument('doc-1');
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-close', documentId: 'doc-1' },
  });
});

it('agent writes reach every listener as decoded bytes, and resyncs as resyncs', async () => {
  const { host, invoke, channels } = nativeBridge();
  const first = vi.fn();
  const second = vi.fn();
  const stopFirst = host.subscribeAgentUpdates(first);
  host.subscribeAgentUpdates(second);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  expect(
    invoke.mock.calls.filter(
      ([command]) => command === 'local_agent_document_subscribe',
    ),
  ).toHaveLength(1);
  frames(channels[0]!, 'native-1', [
    { kind: 'document-agent-update', documentId: 'doc-1', update: 'AQID' },
    { kind: 'document-resync-required', documentId: 'doc-2' },
  ]);
  expect(first.mock.calls).toEqual([
    [
      {
        kind: 'update',
        documentId: 'doc-1',
        update: new Uint8Array([1, 2, 3]),
      },
    ],
    [{ kind: 'resync', documentId: 'doc-2' }],
  ]);
  stopFirst();
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 2,
    payload: { kind: 'document-resync-required', documentId: 'doc-3' },
  });
  expect(first).toHaveBeenCalledTimes(2);
  expect(second).toHaveBeenCalledTimes(3);
});

it('binding a principal subscribes again, since binding ends the previous subscription', async () => {
  const { host, invoke, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  await host.bindPrincipal('user-1');
  expect(invoke).toHaveBeenCalledWith('local_ai_bind_principal', {
    principalId: 'user-1',
  });
  await vi.waitFor(() => expect(channels).toHaveLength(2));
  // The replaced subscription ending does not reach listeners or end the new one.
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 0,
    payload: { kind: 'document-subscription-end' },
  });
  frames(channels[1]!, 'native-2', [
    { kind: 'document-resync-required', documentId: 'doc-1' },
  ]);
  expect(listener).toHaveBeenCalledWith({
    kind: 'resync',
    documentId: 'doc-1',
  });
});

it('a write dropped for want of a listener is owed to the next one as a resync', async () => {
  const { host, channels } = nativeBridge();
  const stop = host.subscribeAgentUpdates(() => undefined);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  stop();
  frames(channels[0]!, 'native-1', [
    { kind: 'document-agent-update', documentId: 'doc-1', update: 'AQID' },
  ]);
  const next = vi.fn();
  host.subscribeAgentUpdates(next);
  await vi.waitFor(() =>
    expect(next).toHaveBeenCalledWith({ kind: 'resync', documentId: 'doc-1' }),
  );
  expect(next).toHaveBeenCalledTimes(1);
});

it('a subscription that ends while anyone listens is reopened and every document seen resynced', async () => {
  const { host, invoke, channels } = nativeBridge((command) =>
    command === 'local_agent_document' ? { kind: 'ok' } : undefined,
  );
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await host.openDocument('doc-1', new Uint8Array([1]));
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'document-agent-update', documentId: 'doc-2', update: 'AQID' },
    { kind: 'document-subscription-end' },
  ]);
  await vi.waitFor(() => expect(channels).toHaveLength(2));
  expect(
    invoke.mock.calls.filter(([c]) => c === 'local_agent_document_subscribe'),
  ).toHaveLength(2);
  expect(listener).toHaveBeenCalledWith({
    kind: 'resync',
    documentId: 'doc-1',
  });
  expect(listener).toHaveBeenCalledWith({
    kind: 'resync',
    documentId: 'doc-2',
  });

  // A malformed frame is a gap too.
  frames(channels[1]!, 'native-2', [
    { kind: 'document-resync-required', documentId: 'doc-2' },
  ]);
  listener.mockClear();
  channels[1]!.onmessage({
    version: 1,
    requestId: 'native-2',
    sequence: 5,
    payload: { kind: 'document-resync-required', documentId: 'doc-1' },
  });
  await vi.waitFor(() => expect(channels).toHaveLength(3));
  expect(listener).toHaveBeenCalledWith({
    kind: 'resync',
    documentId: 'doc-1',
  });
});

it('reopening after a subscription that delivered nothing backs off', async () => {
  const delays: number[] = [];
  const runs: (() => void)[] = [];
  const channels: Listener[] = [];
  const invoke = vi.fn(
    async (command: string, args: Record<string, unknown> = {}) => {
      if (command === 'local_agent_document_subscribe') {
        channels.push(args.channel as Listener);
        throw new Error('LOCAL_AI_UNAVAILABLE');
      }
    },
  );
  const host = createNativeLocalAgentHost(
    invoke,
    (onmessage) => ({ onmessage }),
    (run, delay) => {
      delays.push(delay);
      runs.push(run);
    },
  );
  host.subscribeAgentUpdates(() => undefined);
  await vi.waitFor(() => expect(delays).toEqual([1000]));
  runs.shift()!();
  await vi.waitFor(() => expect(delays).toEqual([1000, 2000]));
  expect(channels).toHaveLength(2);
});

it('binding the bound principal again keeps the subscription and resyncs nothing', async () => {
  const { host, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await host.bindPrincipal('user-1');
  await vi.waitFor(() => expect(channels).toHaveLength(2));
  await host.bindPrincipal('user-1');
  await Promise.resolve();
  expect(channels).toHaveLength(2);
  expect(listener).not.toHaveBeenCalled();
});

it('a head the Response refuses rejects the request instead of hanging', async () => {
  const { host, invoke, channels } = nativeBridge();
  const pending = host.fetch(new Request('http://local-agent/rpc/agent/a'));
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const requestId = invoke.mock.calls[0]![1]!.requestId as string;
  channels[0]!.onmessage({
    version: 1,
    requestId,
    sequence: 0,
    payload: {
      kind: 'agent-rpc-head',
      status: 200,
      headers: { 'bad header': 'x' },
    },
  });
  await expect(pending).rejects.toThrow();
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('local_agent_rpc_cancel', {
      requestId,
    }),
  );

  const second = host.fetch(new Request('http://local-agent/rpc/agent/b'));
  await vi.waitFor(() => expect(channels).toHaveLength(2));
  channels[1]!.onmessage({
    version: 1,
    requestId: invoke.mock.calls.at(-1)![1]!.requestId,
    sequence: 0,
    payload: { kind: 'agent-rpc-head', status: 200, headers: { a: 1 } },
  });
  await expect(second).rejects.toThrow('LOCAL_AGENT_INVALID_FRAME');
});

it('a cancel is sent only once the request has reached the helper', async () => {
  let written!: () => void;
  const { host, invoke, channels } = nativeBridge((command) =>
    command === 'local_agent_rpc'
      ? new Promise<void>((resolve) => {
          written = resolve;
        })
      : undefined,
  );
  const controller = new AbortController();
  const pending = host.fetch(
    new Request('http://local-agent/rpc/agent/x', {
      signal: controller.signal,
    }),
  );
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(invoke.mock.calls.some(([c]) => c === 'local_agent_rpc_cancel')).toBe(
    false,
  );
  written();
  await vi.waitFor(() =>
    expect(
      invoke.mock.calls.some(([c]) => c === 'local_agent_rpc_cancel'),
    ).toBe(true),
  );
});

it('unbinding forgets the principal, so binding it again subscribes and resyncs every document', async () => {
  const { host, invoke, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await host.bindPrincipal('user-1');
  await vi.waitFor(() => expect(channels).toHaveLength(2));
  await host.openDocument('doc-1', new Uint8Array([1])).catch(() => undefined);
  await host.bindPrincipal(null);
  expect(invoke).toHaveBeenCalledWith('local_ai_bind_principal', {
    principalId: null,
  });
  await host.bindPrincipal('user-1');
  await vi.waitFor(() => expect(channels).toHaveLength(3));
  expect(listener).toHaveBeenCalledWith({ kind: 'resync', documentId: 'doc-1' });
});

it('helper error codes travel on the error, so callers can tell them apart', async () => {
  const { host } = nativeBridge(() => ({ kind: 'error', code: 'TOO_LARGE' }));
  await expect(
    host.openDocument('doc-1', new Uint8Array([1])),
  ).rejects.toMatchObject({ code: 'TOO_LARGE', message: 'LOCAL_AGENT_TOO_LARGE' });
});

it('syncDocument sends the editor state vector and answers the helper’s', async () => {
  const replies: unknown[] = [
    { kind: 'document-sync-result', stateVector: 'CQg=' },
    { kind: 'error', code: 'NOT_OPEN' },
  ];
  const { host, invoke } = nativeBridge((command) =>
    command === 'local_agent_document' ? replies.shift() : undefined,
  );
  await expect(
    host.syncDocument('doc-1', new Uint8Array([1, 2])),
  ).resolves.toEqual(new Uint8Array([9, 8]));
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-sync', documentId: 'doc-1', stateVector: 'AQI=' },
  });
  await expect(
    host.syncDocument('doc-1', new Uint8Array([1, 2])),
  ).rejects.toMatchObject({ code: 'NOT_OPEN' });
});

it('an editor update larger than one frame part is sent in ordered parts', async () => {
  const sent: Record<string, unknown>[] = [];
  const { host } = nativeBridge((command, args) => {
    if (command === 'local_agent_document') sent.push(args.frame as Record<string, unknown>);
    return { kind: 'ok' };
  });
  const update = new Uint8Array(9 * 1024 * 1024).map((_, index) => index % 253);
  await host.pushEditorUpdate('doc-1', update);
  expect(sent).toHaveLength(2);
  const parts = sent.map((frame) => frame.part as { id: string; index: number; count: number });
  expect(parts.map(({ index, count }) => [index, count])).toEqual([[0, 2], [1, 2]]);
  expect(parts[0]!.id).toBe(parts[1]!.id);
  const joined = Buffer.concat(sent.map((frame) => Buffer.from(frame.update as string, 'base64')));
  expect(joined.equals(Buffer.from(update))).toBe(true);
});

it('agent update parts are delivered once, reassembled', async () => {
  const { host, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'document-agent-update', documentId: 'doc-1', update: 'AQI=', part: { id: 'p', index: 0, count: 2 } },
    { kind: 'document-agent-update', documentId: 'doc-1', update: 'Aw==', part: { id: 'p', index: 1, count: 2 } },
  ]);
  expect(listener.mock.calls).toEqual([
    [{ kind: 'update', documentId: 'doc-1', update: new Uint8Array([1, 2, 3]) }],
  ]);
});
