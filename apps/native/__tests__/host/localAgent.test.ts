import { LOCAL_AGENT_LIMITS } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import { LocalAgentEditorRequestError } from '@repo/product/platform';
import { installDevTrace } from '@repo/shared';
import { createNativeLocalAgentHost } from '../../src/host/localAgent';
import { receiveLookResponseBytes, wantsLookResponseBytes } from '../../src/host/agent-look/lookResponseWire';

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

it('admits independent agent owners without sharing the editor request capacity', () => {
  const { host, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  const handler = vi.fn(() => new Promise<never>(() => {}));
  host.handleEditorRequests(handler);
  frames(channels[0]!, 'subscription', Array.from({ length: 10 }, (_, index) => ({
    kind: 'editor-request', requestToken: `token-${index}`, ownerId: `turn-${index}`,
    request: { op: 'hosted-access', documentId: index < 5 ? 'doc-1' : 'doc-2' },
  })));
  expect(handler).toHaveBeenCalledTimes(10);
});

it.each([undefined, 'turn-1'])('bounds owner %s within its library and releases cancelled and completed slots', async (ownerId) => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  const pending = new Map<string, { signal: AbortSignal; finish(): void }>();
  const handler = vi.fn((request: { documentId: string }, signal: AbortSignal) => new Promise<{ op: 'hosted-access'; role: 'editor' }>((resolve) => {
    pending.set(request.documentId, { signal, finish: () => resolve({ op: 'hosted-access', role: 'editor' }) });
  }));
  host.handleEditorRequests(handler);
  let sequence = 0;
  const send = (payload: unknown) => channels[0]!.onmessage({ version: 1, requestId: 'subscription', sequence: sequence++, payload });
  const request = (token: string, libraryId = 'library-a') => send({
    kind: 'editor-request', requestToken: token, libraryId,
    ...(ownerId === undefined ? {} : { ownerId }),
    request: { op: 'hosted-access', documentId: token },
  });
  for (let index = 0; index < 8; index++) request(`token-${index}`);
  request('ninth');
  expect(handler).toHaveBeenCalledTimes(8);
  expect(editorResponses(invoke)).toContainEqual({ requestToken: 'ninth', libraryId: 'library-a', result: null, error: { code: 'busy', detail: expect.any(String) } });
  request('another-library', 'library-b');
  expect(handler).toHaveBeenCalledTimes(9);
  send({ kind: 'editor-request-cancel', requestToken: 'token-0', libraryId: 'library-a' });
  expect(pending.get('token-0')!.signal.aborted).toBe(true);
  request('after-cancel');
  expect(handler).toHaveBeenCalledTimes(10);
  pending.get('token-1')!.finish();
  await vi.waitFor(() => expect(editorResponses(invoke)).toContainEqual({ requestToken: 'token-1', libraryId: 'library-a', result: { op: 'hosted-access', role: 'editor' }, error: null }));
  request('after-complete');
  expect(handler).toHaveBeenCalledTimes(11);
  request('after-complete');
  expect(editorResponses(invoke)).toContainEqual({ requestToken: 'after-complete', libraryId: 'library-a', result: null, error: { code: 'failed', detail: expect.stringContaining('duplicate') } });
  pending.get('token-0')!.finish();
  await Promise.resolve();
  expect(editorResponses(invoke).some(response => response.requestToken === 'token-0')).toBe(false);
});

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

it('refuses oversized raw document inputs before encoding or sending them', async () => {
  const { host, invoke } = nativeBridge();
  for (const [size, send] of [
    [LOCAL_AGENT_LIMITS.documentBytes, (bytes: Uint8Array) => host.openDocument('doc', bytes)],
    [LOCAL_AGENT_LIMITS.stateVectorBytes, (bytes: Uint8Array) => host.syncDocument('doc', bytes)],
  ] as const) {
    const bytes = new Uint8Array(size + 1);
    const encode = vi.fn(() => { throw new Error('unexpected encoding'); });
    Object.defineProperty(bytes, 'toBase64', { value: encode });
    await expect(send(bytes)).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(encode).not.toHaveBeenCalled();
  }
  expect(invoke).not.toHaveBeenCalled();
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

it('agent update parts are delivered once with their live receipt', async () => {
  const { host, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const commit = {
    generation: 0,
    serverSequence: 1,
    stateHash: 'sha256:' + 'a'.repeat(64),
    author: { kind: 'agent', runId: 'turn', onBehalfOf: 'user' },
  };
  frames(channels[0]!, 'native-1', [
    { kind: 'document-agent-update', documentId: 'doc-1', update: 'AQI=', part: { id: 'p', index: 0, count: 2 } },
    { kind: 'document-agent-update', documentId: 'doc-1', update: 'Aw==', part: { id: 'p', index: 1, count: 2 }, commit },
  ]);
  expect(listener.mock.calls).toEqual([
    [{ kind: 'update', documentId: 'doc-1', update: new Uint8Array([1, 2, 3]), commit }],
  ]);
});

const GEOMETRY_REQUEST = {
  op: 'geometry',
  documentId: 'doc-1',
  crystal: '<Page id="p1"></Page>',
  rootIds: ['n1'],
} as const;
const GEOMETRY_RESULT = {
  op: 'geometry',
  boxes: [],
  textExtents: [],
  substitutedFontIds: [],
  diagnostics: [],
} as const;

it('answers geometry requests on a dev shell with named editor response arguments', async () => {
  const { host, invoke, channels } = nativeBridge((command, args) => {
    if (command === 'local_agent_editor_response' && args instanceof Uint8Array) {
      return Promise.reject('invalid args `requestToken` for command `local_agent_editor_response`: command local_agent_editor_response expected a value for key requestToken but the IPC call used a bytes payload');
    }
  });
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(async () => GEOMETRY_RESULT);
  const responseCalls = () => invoke.mock.calls.filter(([name]) => name === 'local_agent_editor_response');
  frames(channels[0]!, 'native-1', [{
    kind: 'editor-request', requestToken: 'first', libraryId: 'library-1', request: GEOMETRY_REQUEST,
  }]);
  await vi.waitFor(() => expect(responseCalls()).toHaveLength(2));
  expect(responseCalls()[1]?.[1]).toEqual({
    requestToken: 'first', libraryId: 'library-1', result: GEOMETRY_RESULT, error: null,
  });

  channels[0]!.onmessage({ version: 1, requestId: 'native-1', sequence: 1, payload: {
    kind: 'editor-request', requestToken: 'second', request: GEOMETRY_REQUEST,
  } });
  await vi.waitFor(() => expect(responseCalls()).toHaveLength(3));
  expect(responseCalls()[2]?.[1]).toEqual({
    requestToken: 'second', result: GEOMETRY_RESULT, error: null,
  });
});

function editorResponses(invoke: ReturnType<typeof nativeBridge>['invoke']) {
  // The answer travels as raw JSON bytes with its routing in headers.
  return invoke.mock.calls
    .filter(([command]) => command === 'local_agent_editor_response')
    .map(([, body, options]) => {
      const headers = (options as { headers: Record<string, string> }).headers;
      const value: unknown = JSON.parse(new TextDecoder().decode(body as Uint8Array));
      const answer = headers['x-crystal-answer'];
      return {
        requestToken: headers['x-crystal-request-token'],
        ...(headers['x-crystal-library-id'] ? { libraryId: headers['x-crystal-library-id'] } : {}),
        result: answer === 'result' ? value : null,
        error: answer === 'error' ? value : null,
      };
    });
}

it.each([true, false])('uses worker JSON for the same look result only (same result %s)', async (sameResult) => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  const checked = { op: 'render', ok: false, reason: 'busy', detail: 'busy' } as const;
  const json = new TextEncoder().encode(JSON.stringify(checked));
  let deliveryOpen: (() => boolean) | undefined;
  host.handleEditorRequests(async (request) => {
    if (request.op !== 'render') throw new Error('Expected a look request');
    deliveryOpen = () => wantsLookResponseBytes(request);
    expect(deliveryOpen()).toBe(true);
    receiveLookResponseBytes(request, checked, json);
    return sameResult ? checked : { ...checked, detail: 'replacement' };
  });
  frames(channels[0]!, 'look-subscription', [{
    kind: 'editor-request', requestToken: 'look-token',
    request: { op: 'render', documentId: 'doc', crystal: '<Page id="p"/>', rootIds: ['p'], maxEdgePx: 64, maxScale: 1, background: null },
  }]);
  await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(1));
  const response = invoke.mock.calls.find(([command]) => command === 'local_agent_editor_response');
  expect(response?.[1] === (json as unknown)).toBe(sameResult);
  expect(editorResponses(invoke)[0]?.result).toEqual(sameResult ? checked : { ...checked, detail: 'replacement' });
  expect(deliveryOpen?.()).toBe(false);
});

it('an editor request mid-stream keeps the sequence and the subscription', async () => {
  const { host, invoke, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  host.handleEditorRequests(async () => GEOMETRY_RESULT);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'document-resync-required', documentId: 'doc-1' },
    { kind: 'editor-request', requestToken: 't-1', request: GEOMETRY_REQUEST },
    { kind: 'document-resync-required', documentId: 'doc-2' },
  ]);
  expect(listener.mock.calls).toEqual([
    [{ kind: 'resync', documentId: 'doc-1' }],
    [{ kind: 'resync', documentId: 'doc-2' }],
  ]);
  expect(
    invoke.mock.calls.filter(([c]) => c === 'local_agent_document_subscribe'),
  ).toHaveLength(1);
});

it('posts the handler result under the same request token', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  const handler = vi.fn(async () => GEOMETRY_RESULT);
  host.handleEditorRequests(handler);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-7', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      { requestToken: 't-7', result: GEOMETRY_RESULT, error: null },
    ]),
  );
  expect(handler).toHaveBeenCalledWith(GEOMETRY_REQUEST, expect.any(AbortSignal), expect.any(Function));
});

it('a handler that throws posts failed', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  host.handleEditorRequests(async () => {
    throw new Error('boom');
  });
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-2', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      {
        requestToken: 't-2',
        result: null,
        error: { code: 'failed', detail: 'boom' },
      },
    ]),
  );
});

it('a handler that refuses with a typed error posts its code', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  host.handleEditorRequests(async () => {
    throw new LocalAgentEditorRequestError('unavailable', 'canvas not ready');
  });
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-10', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      {
        requestToken: 't-10',
        result: null,
        error: { code: 'unavailable', detail: 'canvas not ready' },
      },
    ]),
  );
});

it('with no handler registered, posts unavailable at once', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-3', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      {
        requestToken: 't-3',
        result: null,
        error: { code: 'unavailable', detail: expect.any(String) },
      },
    ]),
  );
});

it('an unregistered or replaced handler is not called', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  const first = vi.fn(async () => GEOMETRY_RESULT);
  const second = vi.fn(async () => GEOMETRY_RESULT);
  host.handleEditorRequests(first);
  const stopSecond = host.handleEditorRequests(second);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-4', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(1));
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
  stopSecond();
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 1,
    payload: { kind: 'editor-request', requestToken: 't-5', request: GEOMETRY_REQUEST },
  });
  await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(2));
  expect(editorResponses(invoke)[1]).toMatchObject({
    requestToken: 't-5',
    error: { code: 'unavailable' },
  });
});

it('an invalid editor request posts failed without calling the handler', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  const handler = vi.fn(async () => GEOMETRY_RESULT);
  host.handleEditorRequests(handler);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-6', request: { op: 'nope' } },
  ]);
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      {
        requestToken: 't-6',
        result: null,
        error: { code: 'failed', detail: expect.any(String) },
      },
    ]),
  );
  expect(handler).not.toHaveBeenCalled();
  expect(
    invoke.mock.calls.filter(([c]) => c === 'local_agent_document_subscribe'),
  ).toHaveLength(1);
});

it('the handler signal aborts when the subscription ends', async () => {
  const { host, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  let seen: AbortSignal | undefined;
  host.handleEditorRequests(
    (_request, signal) =>
      new Promise((_resolve, reject) => {
        seen = signal;
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
  );
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-8', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() => expect(seen).toBeDefined());
  expect(seen!.aborted).toBe(false);
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 1,
    payload: { kind: 'document-subscription-end' },
  });
  expect(seen!.aborted).toBe(true);
});

it('a frame of an unknown kind still ends the subscription', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'document-resync-required', documentId: 'doc-1' },
    { kind: 'something-else' },
  ]);
  await vi.waitFor(() =>
    expect(
      invoke.mock.calls.filter(([c]) => c === 'local_agent_document_subscribe'),
    ).toHaveLength(2),
  );
});

it('a result for another op than the request posts failed', async () => {
  const { host, invoke, channels } = nativeBridge();
  host.subscribeAgentUpdates(() => undefined);
  host.handleEditorRequests(async () => ({
    op: 'render',
    ok: false,
    reason: 'busy',
    detail: 'wrong op',
  }));
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    { kind: 'editor-request', requestToken: 't-9', request: GEOMETRY_REQUEST },
  ]);
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      {
        requestToken: 't-9',
        result: null,
        error: { code: 'failed', detail: expect.any(String) },
      },
    ]),
  );
});

it('an editor answer native could not post is traced, never thrown', async () => {
  const trace = installDevTrace();
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  try {
    const { host, invoke, channels } = nativeBridge((command) => {
      if (command === 'local_agent_editor_response')
        throw new Error('ipc closed');
      return undefined;
    });
    host.subscribeAgentUpdates(() => undefined);
    host.handleEditorRequests(async () => GEOMETRY_RESULT);
    await vi.waitFor(() => expect(channels).toHaveLength(1));
    frames(channels[0]!, 'native-1', [
      {
        kind: 'editor-request',
        requestToken: 't-11',
        request: GEOMETRY_REQUEST,
      },
    ]);
    await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(1));
    await vi.waitFor(() =>
      expect(
        trace.entries.filter(
          (entry) =>
            entry.event === 'design-agent.local-editor-response-failed',
        ),
      ).toEqual([
        expect.objectContaining({
          details: {
            requestToken: 't-11',
            op: 'geometry',
            answer: 'result',
            error: 'ipc closed',
          },
        }),
      ]),
    );
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off('unhandledRejection', unhandled);
    trace.dispose();
  }
});

it('traces editor request delivery and native answer acknowledgement without document payloads', async () => {
  const trace = installDevTrace();
  try {
    const { host, channels } = nativeBridge();
    host.subscribeAgentUpdates(() => {});
    host.handleEditorRequests(async () => ({
      op: 'hosted-access',
      role: 'editor',
    }));
    frames(channels[0]!, 'native-1', [
      {
        kind: 'editor-request',
        requestToken: 'access-token',
        libraryId: 'library',
        request: { op: 'hosted-access', documentId: 'doc-1' },
      },
    ]);
    await vi.waitFor(() =>
      expect(
        trace.entries.filter(
          (entry) =>
            entry.event === 'design-agent.local-editor-response-posted',
        ),
      ).toHaveLength(1),
    );
    expect(
      trace.entries
        .filter((entry) => entry.event.startsWith('design-agent.local-editor-'))
        .map((entry) => ({ event: entry.event, details: entry.details })),
    ).toEqual([
      {
        event: 'design-agent.local-editor-request-received',
        details: {
          requestToken: 'access-token',
          libraryId: 'library',
          op: 'hosted-access',
          documentId: 'doc-1',
        },
      },
      {
        event: 'design-agent.local-editor-response-posting',
        details: {
          requestToken: 'access-token',
          libraryId: 'library',
          op: 'hosted-access',
          answer: 'result',
        },
      },
      {
        event: 'design-agent.local-editor-response-posted',
        details: {
          requestToken: 'access-token',
          libraryId: 'library',
          op: 'hosted-access',
          answer: 'result',
        },
      },
    ]);
    host.handleEditorRequests(() => new Promise(() => {}));
    channels[0]!.onmessage({
      version: 1,
      requestId: 'native-1',
      sequence: 1,
      payload: {
        kind: 'editor-request',
        requestToken: 'aborted-token',
        libraryId: 'library',
        request: { op: 'hosted-access', documentId: 'doc-1' },
      },
    });
    channels[0]!.onmessage({
      version: 1,
      requestId: 'native-1',
      sequence: 2,
      payload: {
        kind: 'editor-request-cancel',
        requestToken: 'aborted-token',
        libraryId: 'library',
      },
    });
    expect(
      trace.entries
        .filter(
          (entry) =>
            entry.event === 'design-agent.local-editor-request-aborted',
        )
        .map((entry) => entry.details),
    ).toEqual([
      {
        requestToken: 'aborted-token',
        libraryId: 'library',
        op: 'hosted-access',
        documentId: 'doc-1',
      },
    ]);
  } finally {
    trace.dispose();
  }
});

it('traces the agent owner and hosted action without retaining document content', async () => {
  const trace = installDevTrace();
  try {
    const { host, channels } = nativeBridge(command => {
      if (command === 'local_agent_editor_response') throw new Error('ipc closed');
    });
    host.subscribeAgentUpdates(() => {});
    host.handleEditorRequests(async () => ({ op: 'hosted-document', result: { action: 'find-write', receipt: null } }));
    frames(channels[0]!, 'subscription', [{
      kind: 'editor-request', requestToken: 'receipt-token', ownerId: 'raw-turn-id',
      request: { op: 'hosted-document', documentId: 'doc-1', request: {
        action: 'find-write', documentId: 'doc-1', turnId: '2392bc23-ebc2-47a3-ab37-a4b090a55b1b', commandId: 'private-command',
      } },
    }]);
    await vi.waitFor(() => expect(trace.entries.some(entry => entry.event === 'design-agent.local-editor-response-failed')).toBe(true));
    const events = trace.entries.filter(entry => entry.event.startsWith('design-agent.local-editor-'));
    expect(events.map(entry => entry.event)).toEqual([
      'design-agent.local-editor-request-received', 'design-agent.local-editor-response-posting', 'design-agent.local-editor-response-failed',
    ]);
    for (const entry of events) {
      expect(entry.details).toMatchObject({ ownerId: 'raw-turn-id', action: 'find-write' });
      expect(entry.details).not.toHaveProperty('request');
      expect(entry.details).not.toHaveProperty('commandId');
    }
  } finally { trace.dispose(); }
});

it('delivers a multipart update accepted before close until its ACK without ending the subscription', async () => {
  let acknowledge!: (reply: unknown) => void;
  const { host, channels, invoke } = nativeBridge((command, args) => {
    const frame = args.frame as { kind?: string } | undefined;
    if (command === 'local_agent_document' && frame?.kind === 'document-close')
      return new Promise((resolve) => { acknowledge = resolve; });
    return { kind: 'ok' };
  });
  const delivered = vi.fn();
  host.subscribeAgentUpdates(delivered);
  const send = (sequence: number, payload: unknown) => channels[0]!.onmessage({ version: 1, requestId: 'native-1', sequence, payload });
  send(0, { kind: 'document-agent-update', documentId: 'doc-1', update: 'AQI=', part: { id: 'accepted', index: 0, count: 2 } });
  let closed = false;
  const closing = host.closeDocument('doc-1').then(() => { closed = true; });
  send(1, { kind: 'document-agent-update', documentId: 'doc-1', update: 'Aw==', part: { id: 'accepted', index: 1, count: 2 } });
  expect(delivered.mock.calls).toEqual([[{ kind: 'update', documentId: 'doc-1', update: new Uint8Array([1, 2, 3]) }]]);
  expect(closed).toBe(false);
  acknowledge({ kind: 'ok' });
  await closing;
  send(2, { kind: 'document-agent-update', documentId: 'doc-2', update: 'BA==' });
  expect(delivered).toHaveBeenLastCalledWith({ kind: 'update', documentId: 'doc-2', update: new Uint8Array([4]) });
  expect(invoke.mock.calls.filter(([command]) => command === 'local_agent_document_subscribe')).toHaveLength(1);
});

it.each([
  ['document', 'ok'], ['document', 'error'], ['sync', 'ok'],
  ['principal', 'ok'], ['principal', 'error'], ['principal-aba', 'ok'],
] as const)('an old close %s/%s preserves replacement multipart state', async (replacement, result) => {
  let acknowledge!: (reply: unknown) => void;
  const { host, channels } = nativeBridge((command, args) => {
    const frame = args.frame as { kind?: string } | undefined;
    if (command === 'local_agent_document' && frame?.kind === 'document-close')
      return new Promise((resolve) => { acknowledge = resolve; });
    if (frame?.kind === 'document-sync') return { kind: 'document-sync-result', stateVector: 'AA==' };
    return { kind: 'ok' };
  });
  const delivered = vi.fn();
  host.subscribeAgentUpdates(delivered);
  await host.openDocument('doc-1', new Uint8Array());
  if (replacement === 'principal-aba') await host.bindPrincipal('original-principal');
  const closing = host.closeDocument('doc-1');
  const settled = result === 'error' ? expect(closing).rejects.toMatchObject({ code: 'UNAVAILABLE' }) : closing;
  if (replacement === 'document') await host.openDocument('doc-1', new Uint8Array());
  else if (replacement === 'sync') await host.syncDocument('doc-1', new Uint8Array());
  else {
    await host.bindPrincipal('replacement-principal');
    if (replacement === 'principal-aba') await host.bindPrincipal('original-principal');
  }
  const channel = channels.at(-1)!;
  channel.onmessage({ version: 1, requestId: 'native-1', sequence: 0, payload: { kind: 'document-agent-update', documentId: 'doc-1', update: 'AQI=', part: { id: 'new', index: 0, count: 2 } } });
  acknowledge(result === 'error' ? { kind: 'error', code: 'UNAVAILABLE' } : { kind: 'ok' });
  await settled;
  channel.onmessage({ version: 1, requestId: 'native-1', sequence: 1, payload: { kind: 'document-agent-update', documentId: 'doc-1', update: 'Aw==', part: { id: 'new', index: 1, count: 2 } } });
  expect(delivered).toHaveBeenLastCalledWith({ kind: 'update', documentId: 'doc-1', update: new Uint8Array([1, 2, 3]) });
});

it('a failed close clears only its own incomplete delivery state and preserves its error', async () => {
  let acknowledge!: (reply: unknown) => void;
  const { host, channels, invoke } = nativeBridge((command, args) => {
    const frame = args.frame as { kind?: string } | undefined;
    if (command === 'local_agent_document' && frame?.kind === 'document-close')
      return new Promise((resolve) => { acknowledge = resolve; });
    return { kind: 'ok' };
  });
  const delivered = vi.fn();
  host.subscribeAgentUpdates(delivered);
  frames(channels[0]!, 'native-1', [{ kind: 'document-agent-update', documentId: 'doc-1', update: 'AQI=', part: { id: 'abandoned', index: 0, count: 2 } }]);
  const closing = host.closeDocument('doc-1');
  const failed = expect(closing).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  acknowledge({ kind: 'error', code: 'UNAVAILABLE' });
  await failed;
  channels[0]!.onmessage({ version: 1, requestId: 'native-1', sequence: 1, payload: { kind: 'document-agent-update', documentId: 'doc-1', update: 'BA==', part: { id: 'replacement', index: 0, count: 1 } } });
  expect(delivered).toHaveBeenLastCalledWith({ kind: 'update', documentId: 'doc-1', update: new Uint8Array([4]) });
  expect(invoke.mock.calls.filter(([command]) => command === 'local_agent_document_subscribe')).toHaveLength(1);
});

it('cancels one editor token while its subscription remains active and ignores its late result', async () => {
  const { host, invoke, channels } = nativeBridge();
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  let signal: AbortSignal | undefined;
  let finish!: (value: typeof GEOMETRY_RESULT) => void;
  host.handleEditorRequests((_request, seen) => {
    signal = seen;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    {
      kind: 'editor-request',
      requestToken: 'cancel-me',
      request: GEOMETRY_REQUEST,
    },
    { kind: 'editor-request-cancel', requestToken: 'cancel-me' },
    { kind: 'editor-request-cancel', requestToken: 'cancel-me' },
    { kind: 'document-resync-required', documentId: 'doc-1' },
  ]);
  expect(signal?.aborted).toBe(true);
  finish(GEOMETRY_RESULT);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(editorResponses(invoke)).toEqual([]);
  expect(listener).toHaveBeenCalledWith({
    kind: 'resync',
    documentId: 'doc-1',
  });
  expect(
    invoke.mock.calls.filter(
      ([name]) => name === 'local_agent_document_subscribe',
    ),
  ).toHaveLength(1);
});
it('closes pending editor work as soon as its document closes', async () => {
  const { host, channels } = nativeBridge((command) =>
    command === 'local_agent_document' ? { kind: 'ok' } : undefined,
  );
  host.subscribeAgentUpdates(() => {});
  let signal: AbortSignal | undefined;
  host.handleEditorRequests((_request, seen) => {
    signal = seen;
    return new Promise(() => {});
  });
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  frames(channels[0]!, 'native-1', [
    {
      kind: 'editor-request',
      requestToken: 'close-me',
      request: GEOMETRY_REQUEST,
    },
  ]);
  const closing = host.closeDocument('doc-1');
  expect(signal?.aborted).toBe(true);
  await closing;
});

it('preserves library identity for same-ID multipart delivery and cancels editor work only in its owning library', async () => {
  const { host, invoke, channels } = nativeBridge((command) =>
    command === 'local_agent_document' ? { kind: 'ok' } : undefined,
  );
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  const pending = new Map<string, { signal: AbortSignal; finish(): void }>();
  host.handleEditorRequests(
    (request, signal) =>
      new Promise((resolve) => {
        pending.set(request.libraryId!, {
          signal,
          finish: () => resolve(GEOMETRY_RESULT),
        });
      }),
  );
  frames(channels[0]!, 'subscription', [
    {
      kind: 'document-agent-update',
      libraryId: 'original',
      documentId: 'doc-1',
      update: 'AQ==',
      part: { id: 'same-part', index: 0, count: 2 },
    },
    {
      kind: 'document-agent-update',
      libraryId: 'restored',
      documentId: 'doc-1',
      update: 'Aw==',
      part: { id: 'same-part', index: 0, count: 2 },
    },
    {
      kind: 'document-agent-update',
      libraryId: 'original',
      documentId: 'doc-1',
      update: 'Ag==',
      part: { id: 'same-part', index: 1, count: 2 },
    },
    {
      kind: 'document-agent-update',
      libraryId: 'restored',
      documentId: 'doc-1',
      update: 'BA==',
      part: { id: 'same-part', index: 1, count: 2 },
    },
    {
      kind: 'editor-request',
      libraryId: 'original',
      requestToken: 'original-token',
      request: GEOMETRY_REQUEST,
    },
    {
      kind: 'editor-request',
      libraryId: 'restored',
      requestToken: 'restored-token',
      request: GEOMETRY_REQUEST,
    },
    {
      kind: 'editor-request-cancel',
      libraryId: 'original',
      requestToken: 'restored-token',
    },
  ]);
  expect(listener.mock.calls).toEqual([
    [
      {
        kind: 'update',
        libraryId: 'original',
        documentId: 'doc-1',
        update: new Uint8Array([1, 2]),
      },
    ],
    [
      {
        kind: 'update',
        libraryId: 'restored',
        documentId: 'doc-1',
        update: new Uint8Array([3, 4]),
      },
    ],
  ]);
  await host.closeDocument('doc-1', 'original');
  expect(pending.get('original')?.signal.aborted).toBe(true);
  expect(pending.get('restored')?.signal.aborted).toBe(false);
  pending.get('original')!.finish();
  pending.get('restored')!.finish();
  await vi.waitFor(() =>
    expect(editorResponses(invoke)).toEqual([
      {
        requestToken: 'restored-token',
        libraryId: 'restored',
        result: GEOMETRY_RESULT,
        error: null,
      },
    ]),
  );
});

it('carries captured library scope on session-only RPC and legacy-history diagnostics', async () => {
  const { host, invoke, channels } = nativeBridge((command) =>
    command === 'local_agent_document'
      ? { kind: 'ok', legacyHistoryRetained: true }
      : undefined,
  );
  const listener = vi.fn();
  host.subscribeAgentUpdates(listener);
  await host.openDocument('doc', new Uint8Array([0]), 'restored');
  expect(listener).toHaveBeenCalledWith({
    kind: 'legacy-history-retained',
    documentId: 'doc',
    libraryId: 'restored',
  });
  const pending = host.fetch(
    new Request('http://local-agent/rpc/agent/events', {
      method: 'POST',
      headers: { 'x-crystal-local-library': 'restored' },
      body: '{"json":{"sessionId":"session"}}',
    }),
  );
  await vi.waitFor(() =>
    expect(
      invoke.mock.calls.some(([command]) => command === 'local_agent_rpc'),
    ).toBe(true),
  );
  const args = invoke.mock.calls.find(
    ([command]) => command === 'local_agent_rpc',
  )![1]!;
  expect(args.request).toMatchObject({ libraryId: 'restored' });
  frames(channels[1]!, args.requestId as string, [
    { kind: 'agent-rpc-head', status: 204, headers: {} },
    { kind: 'agent-rpc-end' },
  ]);
  expect((await pending).status).toBe(204);
});

it('persists bounded lifecycle diagnostics on cancelled editor work without retaining request contents', async () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(() => new Promise(() => {}));
  frames(channels[0]!, 'subscription', [
    { kind: 'editor-request', requestToken: 'diagnostic-token', libraryId: 'library', ownerId: 'child-turn', request: { op: 'hosted-access', documentId: 'document' } },
    { kind: 'editor-request-cancel', requestToken: 'diagnostic-token', libraryId: 'library' },
  ]);
  expect(invoke.mock.calls.find(([command, args]) => command === 'local_agent_editor_diagnostic' && !['webview-received', 'work-stage'].includes((args?.diagnostic as {phase:string})?.phase))?.[1]).toEqual({ diagnostic: {
    phase: 'handler-aborted', requestToken: 'diagnostic-token', libraryId: 'library', ownerId: 'child-turn',
    op: 'hosted-access', documentId: 'document', receivedAtMs: expect.any(Number), observedAtMs: expect.any(Number), elapsedMs: expect.any(Number),
    pendingRequests: 1, pendingForOwner: 1,
  } });
});

it('persists failed response posting without copying the native error', async () => {
  const { host, channels, invoke } = nativeBridge(command => {
    if (command === 'local_agent_editor_response') throw new Error('private native failure');
  });
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(async () => ({ op: 'hosted-access', role: 'editor' }));
  frames(channels[0]!, 'subscription', [{ kind: 'editor-request', requestToken: 'token', request: { op: 'hosted-access', documentId: 'document' } }]);
  await vi.waitFor(() => expect(invoke.mock.calls.some(([command, args]) => command === 'local_agent_editor_diagnostic' && !['webview-received', 'work-stage'].includes((args?.diagnostic as {phase:string})?.phase))).toBe(true));
  const diagnostic = invoke.mock.calls.find(([command, args]) => command === 'local_agent_editor_diagnostic' && !['webview-received', 'work-stage'].includes((args?.diagnostic as {phase:string})?.phase))![1]!.diagnostic;
  expect(diagnostic).toMatchObject({ phase: 'response-failed', requestToken: 'token', handlerAfterMs: expect.any(Number), postAfterMs: expect.any(Number) });
  expect(JSON.stringify(diagnostic)).not.toContain('private native failure');
});

it('records slow posting once and lets work finish when the diagnostic sink fails', async () => {
  let now = 0;
  const timing = vi.spyOn(performance, 'now').mockImplementation(() => now);
  let finishPost!: () => void;
  const { host, channels, invoke } = nativeBridge(command => {
    if (command === 'local_agent_editor_response') return new Promise<void>(resolve => { finishPost = resolve; });
    if (command === 'local_agent_editor_diagnostic') throw new Error('diagnostic sink unavailable');
  });
  try {
    host.subscribeAgentUpdates(() => {});
    host.handleEditorRequests(async () => ({ op: 'hosted-access', role: 'editor' }));
    frames(channels[0]!, 'subscription', [{ kind: 'editor-request', requestToken: 'token', request: { op: 'hosted-access', documentId: 'document' } }]);
    await Promise.resolve();
    expect(finishPost).toBeTypeOf('function');
    now = 1250;
    finishPost();
    await vi.waitFor(() => expect(invoke.mock.calls.filter(([command, args]) => command === 'local_agent_editor_diagnostic' && !['webview-received', 'work-stage'].includes((args?.diagnostic as {phase:string})?.phase))).toHaveLength(1));
    expect(invoke.mock.calls.find(([command, args]) => command === 'local_agent_editor_diagnostic' && !['webview-received', 'work-stage'].includes((args?.diagnostic as {phase:string})?.phase))![1]!.diagnostic).toMatchObject({
      phase: 'slow-response', handlerAfterMs: 0, postAfterMs: 1250, elapsedMs: 1250,
    });
    expect(editorResponses(invoke)).toHaveLength(1);
  } finally { timing.mockRestore(); }
});

it('acknowledges owner routing and records bounded stages before work can stall', async () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  let observe!: NonNullable<Parameters<Parameters<typeof host.handleEditorRequests>[0]>[2]>;
  host.handleEditorRequests((_request, _signal, observer) => {
    observe = observer!;
    observer?.({ stage: 'geometry', state: 'started', execution: 'sync', elapsedMs: 0 });
    return new Promise(() => {});
  });
  frames(channels[0]!, 'subscription', [{ kind: 'editor-request', requestToken: 'stage-token', ownerId: 'child', libraryId: 'library', request: { ...GEOMETRY_REQUEST, documentId: 'doc' } }]);
  const observations = () => invoke.mock.calls.filter(([command]) => command === 'local_agent_editor_diagnostic').map(([, args]) => args!.diagnostic);
  expect(observations()).toEqual(expect.arrayContaining([
    expect.objectContaining({ phase: 'webview-received', requestToken: 'stage-token', ownerId: 'child', libraryId: 'library' }),
    expect.objectContaining({ phase: 'work-stage', workStages: [expect.objectContaining({ stage: 'geometry', execution: 'sync' })] }),
  ]));
  observe({ stage: 'geometry', state: 'started', elapsedMs: 1 });
  expect(observations().filter(item => (item as { phase: string }).phase === 'work-stage')).toHaveLength(1);
  channels[0]!.onmessage({ version: 1, requestId: 'subscription', sequence: 1, payload: { kind: 'editor-request-cancel', requestToken: 'stage-token', libraryId: 'library' } });
  const count = observations().length;
  observe({ stage: 'png', state: 'started', elapsedMs: 100 });
  expect(observations()).toHaveLength(count);
});

it('logs fast typed renderer refusal with the safe reason and work stage, excluding detail', async () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(async (_request, _signal, observe) => {
    observe?.({ stage: 'export', state: 'started', execution: 'async', elapsedMs: 0 });
    observe?.({ stage: 'export', state: 'failed', elapsedMs: 1 });
    return { op: 'render', ok: false, reason: 'render-failed', detail: 'private renderer message' };
  });
  frames(channels[0]!, 'subscription', [{ kind: 'editor-request', requestToken: 'refusal', request: { op: 'render', documentId: 'doc', crystal: '<Page id="p"/>', rootIds: ['p'], maxEdgePx: 1024, maxScale: 1, background: null } }]);
  await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(1));
  const diagnostic = invoke.mock.calls.find(([command, args]) => command === 'local_agent_editor_diagnostic' && (args?.diagnostic as {phase:string})?.phase === 'handler-failed')?.[1]?.diagnostic;
  expect(diagnostic).toMatchObject({ failureKind: 'render-failed', workStages: [{ stage: 'export', state: 'failed' }] });
  expect(JSON.stringify(diagnostic)).not.toContain('private renderer message');
});

it('observes repeated stage transitions with an explicit bounded observation capacity', () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  let observe!: NonNullable<Parameters<Parameters<typeof host.handleEditorRequests>[0]>[2]>;
  host.handleEditorRequests((_request, _signal, observer) => { observe = observer!; return new Promise(() => {}); });
  frames(channels[0]!, 'subscription', [{ kind: 'editor-request', requestToken: 'bounded-stages', request: GEOMETRY_REQUEST }]);
  for (let index = 0; index < 40; index++) {
    observe({ stage: 'geometry', state: 'started', elapsedMs: 0 });
    observe({ stage: 'geometry', state: 'completed', elapsedMs: 1 });
  }
  const stages = invoke.mock.calls.filter(([command, args]) => command === 'local_agent_editor_diagnostic' && (args?.diagnostic as {phase:string})?.phase === 'work-stage');
  expect(stages).toHaveLength(32);
  expect(stages.at(-1)?.[1]?.diagnostic).toMatchObject({ stageObservationCount: 32, stageObservationCapacity: 32 });
  channels[0]!.onmessage({ version: 1, requestId: 'subscription', sequence: 1, payload: { kind: 'editor-request-cancel', requestToken: 'bounded-stages' } });
  expect(invoke.mock.calls.at(-1)?.[1]?.diagnostic).toMatchObject({ phase: 'handler-aborted', stageObservationOverflow: 8 });
});
