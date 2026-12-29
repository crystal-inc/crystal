import { LOCAL_AGENT_LIMITS } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import { LocalAgentEditorRequestError } from '@repo/product/platform';
import { installDevTrace } from '@repo/shared';
import { createNativeLocalAgentHost } from '../../src/host/localAgent';
import {
  receiveLookResponseBytes,
  wantsLookResponseBytes,
} from '../../src/host/detached-render-worker/lookResponseWire';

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
  frames(
    channels[0]!,
    'subscription',
    Array.from({ length: 10 }, (_, index) => ({
      kind: 'editor-request',
      requestToken: `token-${index}`,
      ownerId: `turn-${index}`,
      request: {
        op: 'hosted-access',
        documentId: index < 5 ? 'doc-1' : 'doc-2',
      },
    })),
  );
  expect(handler).toHaveBeenCalledTimes(10);
});

it.each([undefined, 'turn-1'])(
  'bounds owner %s within its library and releases cancelled and completed slots',
  async (ownerId) => {
    const { host, invoke, channels } = nativeBridge();
    host.subscribeAgentUpdates(() => {});
    const pending = new Map<string, { signal: AbortSignal; finish(): void }>();
    const handler = vi.fn(
      (request: { documentId: string }, signal: AbortSignal) =>
        new Promise<{ op: 'hosted-access'; role: 'editor' }>((resolve) => {
          pending.set(request.documentId, {
            signal,
            finish: () => resolve({ op: 'hosted-access', role: 'editor' }),
          });
        }),
    );
    host.handleEditorRequests(handler);
    let sequence = 0;
    const send = (payload: unknown) =>
      channels[0]!.onmessage({
        version: 1,
        requestId: 'subscription',
        sequence: sequence++,
        payload,
      });
    const request = (token: string, libraryId = 'library-a') =>
      send({
        kind: 'editor-request',
        requestToken: token,
        libraryId,
        ...(ownerId === undefined ? {} : { ownerId }),
        request: { op: 'hosted-access', documentId: token },
      });
    for (let index = 0; index < 8; index++) request(`token-${index}`);
    request('ninth');
    expect(handler).toHaveBeenCalledTimes(8);
    expect(editorResponses(invoke)).toContainEqual({
      requestToken: 'ninth',
      libraryId: 'library-a',
      result: null,
      error: { code: 'busy', detail: expect.any(String) },
    });
    request('another-library', 'library-b');
    expect(handler).toHaveBeenCalledTimes(9);
    send({
      kind: 'editor-request-cancel',
      requestToken: 'token-0',
      libraryId: 'library-a',
    });
    expect(pending.get('token-0')!.signal.aborted).toBe(true);
    request('after-cancel');
    expect(handler).toHaveBeenCalledTimes(10);
    pending.get('token-1')!.finish();
    await vi.waitFor(() =>
      expect(editorResponses(invoke)).toContainEqual({
        requestToken: 'token-1',
        libraryId: 'library-a',
        result: { op: 'hosted-access', role: 'editor' },
        error: null,
      }),
    );
    request('after-complete');
    expect(handler).toHaveBeenCalledTimes(11);
    request('after-complete');
    expect(editorResponses(invoke)).toContainEqual({
      requestToken: 'after-complete',
      libraryId: 'library-a',
      result: null,
      error: { code: 'failed', detail: expect.stringContaining('duplicate') },
    });
    pending.get('token-0')!.finish();
    await Promise.resolve();
    expect(
      editorResponses(invoke).some(
        (response) => response.requestToken === 'token-0',
      ),
    ).toBe(false);
  },
);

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

async function startRpc(
  bridge: ReturnType<typeof nativeBridge>,
  request: Request,
) {
  const channelIndex = bridge.channels.length;
  const response = bridge.host.fetch(request);
  await vi.waitFor(() =>
    expect(bridge.channels).toHaveLength(channelIndex + 1),
  );
  const [command, args] = bridge.invoke.mock.calls.at(-1)!;
  expect(command).toBe('local_agent_rpc');
  return {
    response,
    channel: bridge.channels[channelIndex]!,
    id: args!.requestId as string,
  };
}

it('cancels before and after the head without overtaking the pending helper write', async () => {
  let holdWrite = true;
  let releaseWrite!: () => void;
  const bridge = nativeBridge((command) => {
    if (command === 'local_agent_rpc' && holdWrite)
      return new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
  });
  const cancelled = () =>
    bridge.invoke.mock.calls
      .filter(([command]) => command === 'local_agent_rpc_cancel')
      .map(([, args]) => args);
  const start = (signal: AbortSignal) =>
    startRpc(bridge, new Request('http://local-agent/rpc/agent/x', { signal }));

  const waiting = new AbortController();
  const held = await start(waiting.signal);
  expect(releaseWrite).toBeTypeOf('function');
  try {
    waiting.abort();
    await expect(held.response).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cancelled()).toEqual([]);
  } finally {
    holdWrite = false;
    releaseWrite();
  }
  await vi.waitFor(() => expect(cancelled()).toEqual([{ requestId: held.id }]));

  const beforeHead = new AbortController();
  const early = await start(beforeHead.signal);
  beforeHead.abort();
  await expect(early.response).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled()).toEqual([
    { requestId: held.id },
    { requestId: early.id },
  ]);

  const afterHead = new AbortController();
  const late = await start(afterHead.signal);
  frames(late.channel, late.id, [
    { kind: 'agent-rpc-head', status: 200, headers: {} },
  ]);
  const response = await late.response;
  afterHead.abort();
  await expect(response.text()).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled()).toEqual([
    { requestId: held.id },
    { requestId: early.id },
    { requestId: late.id },
  ]);
  expect(new Set([held.id, early.id, late.id]).size).toBe(3);
});

it('rejects helper errors, invalid heads and out-of-order body frames on their own requests', async () => {
  const bridge = nativeBridge();
  const head = { kind: 'agent-rpc-head', status: 200, headers: {} };
  const routeA = 'http://local-agent/rpc/agent/a';
  const routeB = 'http://local-agent/rpc/agent/b';
  const early = await startRpc(bridge, new Request(routeA));
  frames(early.channel, early.id, [{ kind: 'error', code: 'UNAVAILABLE' }]);
  await expect(early.response).rejects.toThrow('LOCAL_AGENT_UNAVAILABLE');

  const late = await startRpc(bridge, new Request(routeB));
  frames(late.channel, late.id, [{ ...head, status: 500 }]);
  const lateResponse = await late.response;
  late.channel.onmessage({
    version: 1,
    requestId: late.id,
    sequence: 1,
    payload: { kind: 'error', code: 'UNAVAILABLE' },
  });
  await expect(lateResponse.text()).rejects.toThrow('LOCAL_AGENT_UNAVAILABLE');

  const reordered = await startRpc(bridge, new Request(routeA));
  frames(reordered.channel, reordered.id, [head]);
  const reorderedResponse = await reordered.response;
  reordered.channel.onmessage({
    version: 1,
    requestId: reordered.id,
    sequence: 2,
    payload: { kind: 'agent-rpc-chunk', data: toBase64('x') },
  });
  await expect(reorderedResponse.text()).rejects.toThrow(
    'LOCAL_AGENT_INVALID_FRAME',
  );
  expect(bridge.invoke).toHaveBeenCalledWith('local_agent_rpc_cancel', {
    requestId: reordered.id,
  });

  const malformedHead = await startRpc(bridge, new Request(routeA));
  frames(malformedHead.channel, malformedHead.id, [
    { ...head, headers: { 'bad header': 'x' } },
  ]);
  await expect(malformedHead.response).rejects.toThrow();
  await vi.waitFor(() =>
    expect(bridge.invoke).toHaveBeenCalledWith('local_agent_rpc_cancel', {
      requestId: malformedHead.id,
    }),
  );

  const malformedValue = await startRpc(bridge, new Request(routeB));
  frames(malformedValue.channel, malformedValue.id, [
    { ...head, headers: { a: 1 } },
  ]);
  await expect(malformedValue.response).rejects.toThrow(
    'LOCAL_AGENT_INVALID_FRAME',
  );
});

it('refuses oversized raw document inputs before encoding or sending them', async () => {
  const { host, invoke } = nativeBridge();
  for (const [size, send] of [
    [
      LOCAL_AGENT_LIMITS.documentBytes,
      (bytes: Uint8Array) => host.openDocument('doc', bytes),
    ],
    [
      LOCAL_AGENT_LIMITS.stateVectorBytes,
      (bytes: Uint8Array) => host.syncDocument('doc', bytes),
    ],
  ] as const) {
    const bytes = new Uint8Array(size + 1);
    const encode = vi.fn(() => {
      throw new Error('unexpected encoding');
    });
    Object.defineProperty(bytes, 'toBase64', { value: encode });
    await expect(send(bytes)).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(encode).not.toHaveBeenCalled();
  }
  expect(invoke).not.toHaveBeenCalled();
});

it('preserves replica frame bytes, helper error codes and the sync state vector', async () => {
  const replies: unknown[] = [
    { kind: 'error', code: 'TOO_LARGE' },
    { kind: 'ok' },
    { kind: 'error', code: 'TOO_LARGE' },
    { kind: 'ok' },
    { kind: 'document-sync-result', stateVector: 'CQg=' },
    { kind: 'error', code: 'NOT_OPEN' },
  ];
  const { host, invoke } = nativeBridge((command) =>
    command === 'local_agent_document' ? replies.shift() : undefined,
  );
  await expect(
    host.openDocument('rejected', new Uint8Array([1])),
  ).rejects.toMatchObject({
    code: 'TOO_LARGE',
    message: 'LOCAL_AGENT_TOO_LARGE',
  });
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-open', documentId: 'rejected', snapshot: 'AQ==' },
  });

  await host.openDocument('doc-1', new Uint8Array([1, 2, 3]));
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-open', documentId: 'doc-1', snapshot: 'AQID' },
  });
  await expect(
    host.pushEditorUpdate('doc-1', new Uint8Array([4])),
  ).rejects.toMatchObject({
    code: 'TOO_LARGE',
    message: 'LOCAL_AGENT_TOO_LARGE',
  });
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-update', documentId: 'doc-1', update: 'BA==' },
  });
  await host.closeDocument('doc-1');
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-close', documentId: 'doc-1' },
  });

  const sync = () => host.syncDocument('doc-2', new Uint8Array([1, 2]));
  await expect(sync()).resolves.toEqual(new Uint8Array([9, 8]));
  expect(invoke).toHaveBeenLastCalledWith('local_agent_document', {
    frame: { kind: 'document-sync', documentId: 'doc-2', stateVector: 'AQI=' },
  });
  await expect(sync()).rejects.toMatchObject({ code: 'NOT_OPEN' });
  expect(replies).toEqual([]);
});

it('shares one subscription for decoded writes and resyncs an update missed between listeners', async () => {
  const { host, invoke, channels } = nativeBridge();
  const first = vi.fn();
  const second = vi.fn();
  const stopFirst = host.subscribeAgentUpdates(first);
  const stopSecond = host.subscribeAgentUpdates(second);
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
  expect(second.mock.calls).toEqual([
    ...first.mock.calls,
    [{ kind: 'resync', documentId: 'doc-3' }],
  ]);
  stopSecond();
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 3,
    payload: {
      kind: 'document-agent-update',
      documentId: 'doc-4',
      update: 'AQID',
    },
  });
  expect(second).toHaveBeenCalledTimes(3);
  const next = vi.fn();
  const stopNext = host.subscribeAgentUpdates(next);
  try {
    await vi.waitFor(() =>
      expect(next).toHaveBeenCalledExactlyOnceWith({
        kind: 'resync',
        documentId: 'doc-4',
      }),
    );
    expect(channels).toHaveLength(1);
  } finally {
    stopNext();
  }
});

it('rebinds the subscription for a new or retired principal but keeps the live same-principal subscription', async () => {
  const { host, invoke, channels } = nativeBridge();
  const listener = vi.fn();
  const stop = host.subscribeAgentUpdates(listener);
  try {
    await vi.waitFor(() => expect(channels).toHaveLength(1));
    await host.bindPrincipal('user-1');
    expect(invoke).toHaveBeenCalledWith('local_ai_bind_principal', {
      principalId: 'user-1',
    });
    await vi.waitFor(() => expect(channels).toHaveLength(2));
    await host.bindPrincipal('user-1');
    await Promise.resolve();
    expect(channels).toHaveLength(2);
    expect(listener).not.toHaveBeenCalled();

    frames(channels[0]!, 'native-1', [{ kind: 'document-subscription-end' }]);
    expect(listener).not.toHaveBeenCalled();
    frames(channels[1]!, 'native-2', [
      { kind: 'document-resync-required', documentId: 'doc-2' },
    ]);
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      kind: 'resync',
      documentId: 'doc-2',
    });
    expect(channels).toHaveLength(2);

    await expect(
      host.openDocument('doc-1', new Uint8Array([1])),
    ).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      message: 'LOCAL_AGENT_INVALID_RESPONSE',
    });
    listener.mockClear();
    await host.bindPrincipal(null);
    expect(invoke).toHaveBeenCalledWith('local_ai_bind_principal', {
      principalId: null,
    });
    expect(channels).toHaveLength(2);
    expect(listener).not.toHaveBeenCalled();
    await host.bindPrincipal('user-1');
    await vi.waitFor(() => expect(channels).toHaveLength(3));
    expect(listener.mock.calls).toEqual([
      [{ kind: 'resync', documentId: 'doc-2' }],
      [{ kind: 'resync', documentId: 'doc-1' }],
    ]);
  } finally {
    stop();
  }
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

it('an editor update larger than one frame part is sent in ordered parts', async () => {
  const sent: Record<string, unknown>[] = [];
  const { host } = nativeBridge((command, args) => {
    if (command === 'local_agent_document')
      sent.push(args.frame as Record<string, unknown>);
    return { kind: 'ok' };
  });
  const update = new Uint8Array(9 * 1024 * 1024).map((_, index) => index % 253);
  await host.pushEditorUpdate('doc-1', update);
  expect(sent).toHaveLength(2);
  const parts = sent.map(
    (frame) => frame.part as { id: string; index: number; count: number },
  );
  expect(parts.map(({ index, count }) => [index, count])).toEqual([
    [0, 2],
    [1, 2],
  ]);
  expect(parts[0]!.id).toBe(parts[1]!.id);
  const joined = Buffer.concat(
    sent.map((frame) => Buffer.from(frame.update as string, 'base64')),
  );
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
    {
      kind: 'document-agent-update',
      documentId: 'doc-1',
      update: 'AQI=',
      part: { id: 'p', index: 0, count: 2 },
    },
    {
      kind: 'document-agent-update',
      documentId: 'doc-1',
      update: 'Aw==',
      part: { id: 'p', index: 1, count: 2 },
      commit,
    },
  ]);
  expect(listener.mock.calls).toEqual([
    [
      {
        kind: 'update',
        documentId: 'doc-1',
        update: new Uint8Array([1, 2, 3]),
        commit,
      },
    ],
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
    if (
      command === 'local_agent_editor_response' &&
      args instanceof Uint8Array
    ) {
      return Promise.reject(
        'invalid args `requestToken` for command `local_agent_editor_response`: command local_agent_editor_response expected a value for key requestToken but the IPC call used a bytes payload',
      );
    }
  });
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(async () => GEOMETRY_RESULT);
  const responseCalls = () =>
    invoke.mock.calls.filter(
      ([name]) => name === 'local_agent_editor_response',
    );
  frames(channels[0]!, 'native-1', [
    {
      kind: 'editor-request',
      requestToken: 'first',
      libraryId: 'library-1',
      request: GEOMETRY_REQUEST,
    },
  ]);
  await vi.waitFor(() => expect(responseCalls()).toHaveLength(2));
  expect(responseCalls()[1]?.[1]).toEqual({
    requestToken: 'first',
    libraryId: 'library-1',
    result: GEOMETRY_RESULT,
    error: null,
  });

  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 1,
    payload: {
      kind: 'editor-request',
      requestToken: 'second',
      request: GEOMETRY_REQUEST,
    },
  });
  await vi.waitFor(() => expect(responseCalls()).toHaveLength(3));
  expect(responseCalls()[2]?.[1]).toEqual({
    requestToken: 'second',
    result: GEOMETRY_RESULT,
    error: null,
  });
});

function editorResponses(invoke: ReturnType<typeof nativeBridge>['invoke']) {
  // The answer travels as raw JSON bytes with its routing in headers.
  return invoke.mock.calls
    .filter(([command]) => command === 'local_agent_editor_response')
    .map(([, body, options]) => {
      const headers = (options as { headers: Record<string, string> }).headers;
      const value: unknown = JSON.parse(
        new TextDecoder().decode(body as Uint8Array),
      );
      const answer = headers['x-crystal-answer'];
      return {
        requestToken: headers['x-crystal-request-token'],
        ...(headers['x-crystal-library-id']
          ? { libraryId: headers['x-crystal-library-id'] }
          : {}),
        result: answer === 'result' ? value : null,
        error: answer === 'error' ? value : null,
      };
    });
}

async function subscribeEditorProbe(
  bridge: ReturnType<typeof nativeBridge>,
  listener: () => void = () => {},
) {
  const stop = bridge.host.subscribeAgentUpdates(listener);
  await vi.waitFor(() => expect(bridge.channels).toHaveLength(1));
  const channel = bridge.channels[0]!;
  let sequence = 0;
  return {
    stop,
    send: (payload: unknown) =>
      channel.onmessage({
        version: 1,
        requestId: 'native-1',
        sequence: sequence++,
        payload,
      }),
  };
}

it.each([true, false])(
  'uses worker JSON for the same look result only (same result %s)',
  async (sameResult) => {
    const bridge = nativeBridge();
    const { host, invoke } = bridge;
    const { send, stop } = await subscribeEditorProbe(bridge);
    const checked = {
      op: 'render',
      ok: false,
      reason: 'busy',
      detail: 'busy',
    } as const;
    const json = new TextEncoder().encode(JSON.stringify(checked));
    let deliveryOpen: (() => boolean) | undefined;
    const unsubscribe = host.handleEditorRequests(async (request) => {
      if (request.op !== 'render') throw new Error('Expected a look request');
      deliveryOpen = () => wantsLookResponseBytes(request);
      expect(deliveryOpen()).toBe(true);
      receiveLookResponseBytes(request, checked, json);
      return sameResult ? checked : { ...checked, detail: 'replacement' };
    });
    try {
      send({
        kind: 'editor-request',
        requestToken: 'look-token',
        request: {
          op: 'render',
          documentId: 'doc',
          crystal: '<Page id="p"/>',
          rootIds: ['p'],
          maxEdgePx: 64,
          maxScale: 1,
          background: null,
        },
      });
      await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(1));
      const response = invoke.mock.calls.find(
        ([command]) => command === 'local_agent_editor_response',
      );
      expect(response?.[1] === (json as unknown)).toBe(sameResult);
      expect(editorResponses(invoke)[0]?.result).toEqual(
        sameResult ? checked : { ...checked, detail: 'replacement' },
      );
      expect(deliveryOpen?.()).toBe(false);
    } finally {
      unsubscribe();
      stop();
    }
  },
);

it('answers only the current editor handler while document updates keep their order', async () => {
  const bridge = nativeBridge();
  const { host, invoke, channels } = bridge;
  const listener = vi.fn();
  const { send, stop } = await subscribeEditorProbe(bridge, listener);
  const sendRequest = (
    requestToken: string,
    request: unknown = GEOMETRY_REQUEST,
  ) => send({ kind: 'editor-request', requestToken, request });
  const replies = () => editorResponses(invoke);
  try {
    sendRequest('t-3');
    await vi.waitFor(() => expect(replies()).toHaveLength(1));
    expect(replies()).toEqual([
      {
        requestToken: 't-3',
        result: null,
        error: { code: 'unavailable', detail: expect.any(String) },
      },
    ]);

    const first = vi.fn(async () => GEOMETRY_RESULT);
    const second = vi.fn(async () => GEOMETRY_RESULT);
    const stopFirst = host.handleEditorRequests(first);
    try {
      const stopSecond = host.handleEditorRequests(second);
      try {
        sendRequest('t-6', { op: 'nope' });
        await vi.waitFor(() => expect(replies()).toHaveLength(2));
        expect(replies().at(-1)).toEqual({
          requestToken: 't-6',
          result: null,
          error: { code: 'failed', detail: expect.any(String) },
        });
        expect(first).not.toHaveBeenCalled();
        expect(second).not.toHaveBeenCalled();

        send({ kind: 'document-resync-required', documentId: 'doc-1' });
        sendRequest('t-7');
        send({ kind: 'document-resync-required', documentId: 'doc-2' });
        expect(listener.mock.calls).toEqual([
          [{ kind: 'resync', documentId: 'doc-1' }],
          [{ kind: 'resync', documentId: 'doc-2' }],
        ]);
        await vi.waitFor(() => expect(replies()).toHaveLength(3));
        expect(replies().at(-1)).toEqual({
          requestToken: 't-7',
          result: GEOMETRY_RESULT,
          error: null,
        });
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledExactlyOnceWith(
          GEOMETRY_REQUEST,
          expect.any(AbortSignal),
          expect.any(Function),
        );
      } finally {
        stopSecond();
      }
      sendRequest('t-5');
      await vi.waitFor(() => expect(replies()).toHaveLength(4));
      expect(replies().at(-1)).toEqual({
        requestToken: 't-5',
        result: null,
        error: { code: 'unavailable', detail: expect.any(String) },
      });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    } finally {
      stopFirst();
    }
    expect(channels).toHaveLength(1);
  } finally {
    stop();
  }
});

it('posts generic and typed handler failures and refuses a result for the wrong operation', async () => {
  const bridge = nativeBridge();
  const { host, invoke, channels } = bridge;
  const { send, stop } = await subscribeEditorProbe(bridge);
  const probes = [
    {
      token: 't-2',
      handler: async () => {
        throw new Error('boom');
      },
      code: 'failed',
      detail: 'boom',
    },
    {
      token: 't-10',
      handler: async () => {
        throw new LocalAgentEditorRequestError(
          'unavailable',
          'canvas not ready',
        );
      },
      code: 'unavailable',
      detail: 'canvas not ready',
    },
    {
      token: 't-9',
      handler: async () =>
        ({
          op: 'render',
          ok: false,
          reason: 'busy',
          detail: 'wrong op',
        }) as const,
      code: 'failed',
      detail: expect.any(String),
    },
  ] as const;
  try {
    for (const [index, { token, handler, code, detail }] of probes.entries()) {
      const registered = vi.fn(async () => handler());
      const release = host.handleEditorRequests(registered);
      try {
        send({
          kind: 'editor-request',
          requestToken: token,
          request: GEOMETRY_REQUEST,
        });
        await vi.waitFor(() =>
          expect(editorResponses(invoke)).toHaveLength(index + 1),
        );
        expect(editorResponses(invoke)[index]).toEqual({
          requestToken: token,
          result: null,
          error: { code, detail },
        });
        expect(registered).toHaveBeenCalledTimes(1);
      } finally {
        release();
      }
    }
    expect(channels).toHaveLength(1);
  } finally {
    stop();
  }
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
    const { host, channels } = nativeBridge((command) => {
      if (command === 'local_agent_editor_response')
        throw new Error('ipc closed');
    });
    host.subscribeAgentUpdates(() => {});
    host.handleEditorRequests(async () => ({
      op: 'hosted-document',
      result: { action: 'find-write', receipt: null },
    }));
    frames(channels[0]!, 'subscription', [
      {
        kind: 'editor-request',
        requestToken: 'receipt-token',
        ownerId: 'raw-turn-id',
        request: {
          op: 'hosted-document',
          documentId: 'doc-1',
          request: {
            action: 'find-write',
            documentId: 'doc-1',
            turnId: '2392bc23-ebc2-47a3-ab37-a4b090a55b1b',
            commandId: 'private-command',
          },
        },
      },
    ]);
    await vi.waitFor(() =>
      expect(
        trace.entries.some(
          (entry) =>
            entry.event === 'design-agent.local-editor-response-failed',
        ),
      ).toBe(true),
    );
    const events = trace.entries.filter((entry) =>
      entry.event.startsWith('design-agent.local-editor-'),
    );
    expect(events.map((entry) => entry.event)).toEqual([
      'design-agent.local-editor-request-received',
      'design-agent.local-editor-response-posting',
      'design-agent.local-editor-response-failed',
    ]);
    for (const entry of events) {
      expect(entry.details).toMatchObject({
        ownerId: 'raw-turn-id',
        action: 'find-write',
      });
      expect(entry.details).not.toHaveProperty('request');
      expect(entry.details).not.toHaveProperty('commandId');
    }
  } finally {
    trace.dispose();
  }
});

it('delivers a multipart update accepted before close until its ACK without ending the subscription', async () => {
  let acknowledge!: (reply: unknown) => void;
  const { host, channels, invoke } = nativeBridge((command, args) => {
    const frame = args.frame as { kind?: string } | undefined;
    if (command === 'local_agent_document' && frame?.kind === 'document-close')
      return new Promise((resolve) => {
        acknowledge = resolve;
      });
    return { kind: 'ok' };
  });
  const delivered = vi.fn();
  host.subscribeAgentUpdates(delivered);
  const send = (sequence: number, payload: unknown) =>
    channels[0]!.onmessage({
      version: 1,
      requestId: 'native-1',
      sequence,
      payload,
    });
  send(0, {
    kind: 'document-agent-update',
    documentId: 'doc-1',
    update: 'AQI=',
    part: { id: 'accepted', index: 0, count: 2 },
  });
  let closed = false;
  const closing = host.closeDocument('doc-1').then(() => {
    closed = true;
  });
  send(1, {
    kind: 'document-agent-update',
    documentId: 'doc-1',
    update: 'Aw==',
    part: { id: 'accepted', index: 1, count: 2 },
  });
  expect(delivered.mock.calls).toEqual([
    [
      {
        kind: 'update',
        documentId: 'doc-1',
        update: new Uint8Array([1, 2, 3]),
      },
    ],
  ]);
  expect(closed).toBe(false);
  acknowledge({ kind: 'ok' });
  await closing;
  send(2, {
    kind: 'document-agent-update',
    documentId: 'doc-2',
    update: 'BA==',
  });
  expect(delivered).toHaveBeenLastCalledWith({
    kind: 'update',
    documentId: 'doc-2',
    update: new Uint8Array([4]),
  });
  expect(
    invoke.mock.calls.filter(
      ([command]) => command === 'local_agent_document_subscribe',
    ),
  ).toHaveLength(1);
});

it.each([
  ['document', 'ok'],
  ['document', 'error'],
  ['sync', 'ok'],
  ['principal', 'ok'],
  ['principal', 'error'],
  ['principal-aba', 'ok'],
] as const)(
  'an old close %s/%s preserves replacement multipart state',
  async (replacement, result) => {
    let acknowledge!: (reply: unknown) => void;
    const { host, channels } = nativeBridge((command, args) => {
      const frame = args.frame as { kind?: string } | undefined;
      if (
        command === 'local_agent_document' &&
        frame?.kind === 'document-close'
      )
        return new Promise((resolve) => {
          acknowledge = resolve;
        });
      if (frame?.kind === 'document-sync')
        return { kind: 'document-sync-result', stateVector: 'AA==' };
      return { kind: 'ok' };
    });
    const delivered = vi.fn();
    host.subscribeAgentUpdates(delivered);
    await host.openDocument('doc-1', new Uint8Array());
    if (replacement === 'principal-aba')
      await host.bindPrincipal('original-principal');
    const closing = host.closeDocument('doc-1');
    const settled =
      result === 'error'
        ? expect(closing).rejects.toMatchObject({ code: 'UNAVAILABLE' })
        : closing;
    if (replacement === 'document')
      await host.openDocument('doc-1', new Uint8Array());
    else if (replacement === 'sync')
      await host.syncDocument('doc-1', new Uint8Array());
    else {
      await host.bindPrincipal('replacement-principal');
      if (replacement === 'principal-aba')
        await host.bindPrincipal('original-principal');
    }
    const channel = channels.at(-1)!;
    channel.onmessage({
      version: 1,
      requestId: 'native-1',
      sequence: 0,
      payload: {
        kind: 'document-agent-update',
        documentId: 'doc-1',
        update: 'AQI=',
        part: { id: 'new', index: 0, count: 2 },
      },
    });
    acknowledge(
      result === 'error'
        ? { kind: 'error', code: 'UNAVAILABLE' }
        : { kind: 'ok' },
    );
    await settled;
    channel.onmessage({
      version: 1,
      requestId: 'native-1',
      sequence: 1,
      payload: {
        kind: 'document-agent-update',
        documentId: 'doc-1',
        update: 'Aw==',
        part: { id: 'new', index: 1, count: 2 },
      },
    });
    expect(delivered).toHaveBeenLastCalledWith({
      kind: 'update',
      documentId: 'doc-1',
      update: new Uint8Array([1, 2, 3]),
    });
  },
);

it('a failed close clears only its own incomplete delivery state and preserves its error', async () => {
  let acknowledge!: (reply: unknown) => void;
  const { host, channels, invoke } = nativeBridge((command, args) => {
    const frame = args.frame as { kind?: string } | undefined;
    if (command === 'local_agent_document' && frame?.kind === 'document-close')
      return new Promise((resolve) => {
        acknowledge = resolve;
      });
    return { kind: 'ok' };
  });
  const delivered = vi.fn();
  host.subscribeAgentUpdates(delivered);
  frames(channels[0]!, 'native-1', [
    {
      kind: 'document-agent-update',
      documentId: 'doc-1',
      update: 'AQI=',
      part: { id: 'abandoned', index: 0, count: 2 },
    },
  ]);
  const closing = host.closeDocument('doc-1');
  const failed = expect(closing).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  acknowledge({ kind: 'error', code: 'UNAVAILABLE' });
  await failed;
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 1,
    payload: {
      kind: 'document-agent-update',
      documentId: 'doc-1',
      update: 'BA==',
      part: { id: 'replacement', index: 0, count: 1 },
    },
  });
  expect(delivered).toHaveBeenLastCalledWith({
    kind: 'update',
    documentId: 'doc-1',
    update: new Uint8Array([4]),
  });
  expect(
    invoke.mock.calls.filter(
      ([command]) => command === 'local_agent_document_subscribe',
    ),
  ).toHaveLength(1);
});

it('cancels a token and then a distinct document request without abandoning the subscription', async () => {
  const { host, invoke, channels } = nativeBridge((command) =>
    command === 'local_agent_document' ? { kind: 'ok' } : undefined,
  );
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
    { kind: 'document-resync-required', documentId: 'other-doc' },
  ]);
  expect(signal?.aborted).toBe(true);
  finish(GEOMETRY_RESULT);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(editorResponses(invoke)).toEqual([]);
  expect(listener).toHaveBeenCalledWith({
    kind: 'resync',
    documentId: 'other-doc',
  });
  expect(
    invoke.mock.calls.filter(
      ([name]) => name === 'local_agent_document_subscribe',
    ),
  ).toHaveLength(1);

  const firstSignal = signal;
  channels[0]!.onmessage({
    version: 1,
    requestId: 'native-1',
    sequence: 4,
    payload: {
      kind: 'editor-request',
      requestToken: 'close-me',
      request: GEOMETRY_REQUEST,
    },
  });
  expect(signal).not.toBe(firstSignal);
  expect(signal?.aborted).toBe(false);
  const closing = host.closeDocument('doc-1');
  expect(signal?.aborted).toBe(true);
  await closing;
  expect(editorResponses(invoke)).toEqual([]);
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
    {
      kind: 'editor-request',
      requestToken: 'diagnostic-token',
      libraryId: 'library',
      ownerId: 'child-turn',
      request: { op: 'hosted-access', documentId: 'document' },
    },
    {
      kind: 'editor-request-cancel',
      requestToken: 'diagnostic-token',
      libraryId: 'library',
    },
  ]);
  expect(
    invoke.mock.calls.find(
      ([command, args]) =>
        command === 'local_agent_editor_diagnostic' &&
        !['webview-received', 'work-stage'].includes(
          (args?.diagnostic as { phase: string })?.phase,
        ),
    )?.[1],
  ).toEqual({
    diagnostic: {
      phase: 'handler-aborted',
      requestToken: 'diagnostic-token',
      libraryId: 'library',
      ownerId: 'child-turn',
      op: 'hosted-access',
      documentId: 'document',
      receivedAtMs: expect.any(Number),
      observedAtMs: expect.any(Number),
      elapsedMs: expect.any(Number),
      pendingRequests: 1,
      pendingForOwner: 1,
    },
  });
});

it('persists failed response posting without copying the native error', async () => {
  const { host, channels, invoke } = nativeBridge((command) => {
    if (command === 'local_agent_editor_response')
      throw new Error('private native failure');
  });
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(async () => ({
    op: 'hosted-access',
    role: 'editor',
  }));
  frames(channels[0]!, 'subscription', [
    {
      kind: 'editor-request',
      requestToken: 'token',
      request: { op: 'hosted-access', documentId: 'document' },
    },
  ]);
  await vi.waitFor(() =>
    expect(
      invoke.mock.calls.some(
        ([command, args]) =>
          command === 'local_agent_editor_diagnostic' &&
          !['webview-received', 'work-stage'].includes(
            (args?.diagnostic as { phase: string })?.phase,
          ),
      ),
    ).toBe(true),
  );
  const diagnostic = invoke.mock.calls.find(
    ([command, args]) =>
      command === 'local_agent_editor_diagnostic' &&
      !['webview-received', 'work-stage'].includes(
        (args?.diagnostic as { phase: string })?.phase,
      ),
  )![1]!.diagnostic;
  expect(diagnostic).toMatchObject({
    phase: 'response-failed',
    requestToken: 'token',
    handlerAfterMs: expect.any(Number),
    postAfterMs: expect.any(Number),
  });
  expect(JSON.stringify(diagnostic)).not.toContain('private native failure');
});

it('records slow posting once and lets work finish when the diagnostic sink fails', async () => {
  let now = 0;
  const timing = vi.spyOn(performance, 'now').mockImplementation(() => now);
  let finishPost!: () => void;
  const { host, channels, invoke } = nativeBridge((command) => {
    if (command === 'local_agent_editor_response')
      return new Promise<void>((resolve) => {
        finishPost = resolve;
      });
    if (command === 'local_agent_editor_diagnostic')
      throw new Error('diagnostic sink unavailable');
  });
  try {
    host.subscribeAgentUpdates(() => {});
    host.handleEditorRequests(async () => ({
      op: 'hosted-access',
      role: 'editor',
    }));
    frames(channels[0]!, 'subscription', [
      {
        kind: 'editor-request',
        requestToken: 'token',
        request: { op: 'hosted-access', documentId: 'document' },
      },
    ]);
    await Promise.resolve();
    expect(finishPost).toBeTypeOf('function');
    now = 1250;
    finishPost();
    await vi.waitFor(() =>
      expect(
        invoke.mock.calls.filter(
          ([command, args]) =>
            command === 'local_agent_editor_diagnostic' &&
            !['webview-received', 'work-stage'].includes(
              (args?.diagnostic as { phase: string })?.phase,
            ),
        ),
      ).toHaveLength(1),
    );
    expect(
      invoke.mock.calls.find(
        ([command, args]) =>
          command === 'local_agent_editor_diagnostic' &&
          !['webview-received', 'work-stage'].includes(
            (args?.diagnostic as { phase: string })?.phase,
          ),
      )![1]!.diagnostic,
    ).toMatchObject({
      phase: 'slow-response',
      handlerAfterMs: 0,
      postAfterMs: 1250,
      elapsedMs: 1250,
    });
    expect(editorResponses(invoke)).toHaveLength(1);
  } finally {
    timing.mockRestore();
  }
});

it('acknowledges owner routing and records bounded stages before work can stall', async () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  let observe!: NonNullable<
    Parameters<Parameters<typeof host.handleEditorRequests>[0]>[2]
  >;
  host.handleEditorRequests((_request, _signal, observer) => {
    observe = observer!;
    observer?.({
      stage: 'geometry',
      state: 'started',
      execution: 'sync',
      elapsedMs: 0,
    });
    return new Promise(() => {});
  });
  frames(channels[0]!, 'subscription', [
    {
      kind: 'editor-request',
      requestToken: 'stage-token',
      ownerId: 'child',
      libraryId: 'library',
      request: { ...GEOMETRY_REQUEST, documentId: 'doc' },
    },
  ]);
  const observations = () =>
    invoke.mock.calls
      .filter(([command]) => command === 'local_agent_editor_diagnostic')
      .map(([, args]) => args!.diagnostic);
  expect(observations()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        phase: 'webview-received',
        requestToken: 'stage-token',
        ownerId: 'child',
        libraryId: 'library',
      }),
      expect.objectContaining({
        phase: 'work-stage',
        workStages: [
          expect.objectContaining({ stage: 'geometry', execution: 'sync' }),
        ],
      }),
    ]),
  );
  observe({ stage: 'geometry', state: 'started', elapsedMs: 1 });
  expect(
    observations().filter(
      (item) => (item as { phase: string }).phase === 'work-stage',
    ),
  ).toHaveLength(1);
  channels[0]!.onmessage({
    version: 1,
    requestId: 'subscription',
    sequence: 1,
    payload: {
      kind: 'editor-request-cancel',
      requestToken: 'stage-token',
      libraryId: 'library',
    },
  });
  const count = observations().length;
  observe({ stage: 'png', state: 'started', elapsedMs: 100 });
  expect(observations()).toHaveLength(count);
});

it('logs fast typed renderer refusal with the safe reason and work stage, excluding detail', async () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  host.handleEditorRequests(async (_request, _signal, observe) => {
    observe?.({
      stage: 'export',
      state: 'started',
      execution: 'async',
      elapsedMs: 0,
    });
    observe?.({ stage: 'export', state: 'failed', elapsedMs: 1 });
    return {
      op: 'render',
      ok: false,
      reason: 'render-failed',
      detail: 'private renderer message',
    };
  });
  frames(channels[0]!, 'subscription', [
    {
      kind: 'editor-request',
      requestToken: 'refusal',
      request: {
        op: 'render',
        documentId: 'doc',
        crystal: '<Page id="p"/>',
        rootIds: ['p'],
        maxEdgePx: 1024,
        maxScale: 1,
        background: null,
      },
    },
  ]);
  await vi.waitFor(() => expect(editorResponses(invoke)).toHaveLength(1));
  const diagnostic = invoke.mock.calls.find(
    ([command, args]) =>
      command === 'local_agent_editor_diagnostic' &&
      (args?.diagnostic as { phase: string })?.phase === 'handler-failed',
  )?.[1]?.diagnostic;
  expect(diagnostic).toMatchObject({
    failureKind: 'render-failed',
    workStages: [{ stage: 'export', state: 'failed' }],
  });
  expect(JSON.stringify(diagnostic)).not.toContain('private renderer message');
});

it('observes repeated stage transitions with an explicit bounded observation capacity', () => {
  const { host, channels, invoke } = nativeBridge();
  host.subscribeAgentUpdates(() => {});
  let observe!: NonNullable<
    Parameters<Parameters<typeof host.handleEditorRequests>[0]>[2]
  >;
  host.handleEditorRequests((_request, _signal, observer) => {
    observe = observer!;
    return new Promise(() => {});
  });
  frames(channels[0]!, 'subscription', [
    {
      kind: 'editor-request',
      requestToken: 'bounded-stages',
      request: GEOMETRY_REQUEST,
    },
  ]);
  for (let index = 0; index < 40; index++) {
    observe({ stage: 'geometry', state: 'started', elapsedMs: 0 });
    observe({ stage: 'geometry', state: 'completed', elapsedMs: 1 });
  }
  const stages = invoke.mock.calls.filter(
    ([command, args]) =>
      command === 'local_agent_editor_diagnostic' &&
      (args?.diagnostic as { phase: string })?.phase === 'work-stage',
  );
  expect(stages).toHaveLength(32);
  expect(stages.at(-1)?.[1]?.diagnostic).toMatchObject({
    stageObservationCount: 32,
    stageObservationCapacity: 32,
  });
  channels[0]!.onmessage({
    version: 1,
    requestId: 'subscription',
    sequence: 1,
    payload: { kind: 'editor-request-cancel', requestToken: 'bounded-stages' },
  });
  expect(invoke.mock.calls.at(-1)?.[1]?.diagnostic).toMatchObject({
    phase: 'handler-aborted',
    stageObservationOverflow: 8,
  });
});

it('claims multipart writes on the first part and releases that claim listener with the view', () => {
  const { host, channels } = nativeBridge();
  const first = vi.fn();
  const complete = vi.fn();
  const stop = host.subscribeAgentUpdates(complete, first);
  const part = (sequence: number, index: number, id: string) =>
    channels[0]!.onmessage({
      version: 1,
      requestId: 'updates',
      sequence,
      payload: {
        kind: 'document-agent-update',
        documentId: 'file',
        libraryId: 'library',
        update: 'AQI=',
        part: { id, index, count: 2 },
      },
    });
  part(0, 0, 'write');
  expect(first).toHaveBeenCalledWith('file', 'library');
  expect(complete).not.toHaveBeenCalled();
  part(1, 1, 'write');
  expect(complete).toHaveBeenCalledOnce();
  stop();
  part(2, 0, 'next');
  expect(first).toHaveBeenCalledOnce();
});

it('retries an abandoned close on the next contact before serving the reopened file', async () => {
  const calls: string[] = [];
  let acknowledge!: () => void;
  let attempts = 0;
  const { host } = nativeBridge((_, args) => {
    const f = args.frame as { kind: string; documentId: string };
    calls.push(f.kind + ' ' + f.documentId);
    if (f.kind === 'document-close') {
      if (++attempts === 1) return { kind: 'error', code: 'UNAVAILABLE' };
      return new Promise((resolve) => {
        acknowledge = () => resolve({ kind: 'ok' });
      });
    }
    return { kind: 'document-sync-result', stateVector: 'AA==' };
  });
  const owner = new AbortController();
  const old = host.prepareReplica!(owner.signal);
  await old.syncDocument('a', new Uint8Array());
  owner.abort();
  await expect(old.closeDocument('a')).rejects.toMatchObject({
    code: 'UNAVAILABLE',
  });
  await host.syncDocument('b', new Uint8Array());
  const replacement = host.syncDocument('a', new Uint8Array());
  expect(calls).toEqual([
    'document-sync a',
    'document-close a',
    'document-close a',
    'document-sync b',
  ]);
  acknowledge();
  await replacement;
  expect(calls.at(-1)).toBe('document-sync a');
  expect(attempts).toBe(2);
});

it('an abandoned close never follows a change of account, even back to the same user', async () => {
  const { host, invoke } = nativeBridge(() => ({ kind: 'ok' }));
  await host.bindPrincipal('a');
  const owner = new AbortController();
  const old = host.prepareReplica!(owner.signal);
  await old.openDocument('same', new Uint8Array());
  owner.abort();
  await host.bindPrincipal('b');
  await host.bindPrincipal('a');
  await old.closeDocument('same');
  expect(
    invoke.mock.calls.filter(([name]) => name === 'local_agent_document'),
  ).toHaveLength(1);
});

it('a retired lifetime cannot publish a late open reply or another editor update part', async () => {
  let answer!: (reply: unknown) => void;
  const { host, invoke } = nativeBridge((command) =>
    command === 'local_agent_document'
      ? new Promise((resolve) => {
          answer = resolve;
        })
      : undefined,
  );
  const notify = vi.fn();
  host.subscribeAgentUpdates(notify);
  const owner = new AbortController();
  const replica = host.prepareReplica!(owner.signal);
  const opening = replica.openDocument('same', new Uint8Array());
  owner.abort();
  answer({ kind: 'ok', legacyHistoryRetained: true });
  await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
  expect(notify).not.toHaveBeenCalled();
  const next = new AbortController();
  const push = host.prepareReplica!(next.signal).pushEditorUpdate(
    'other',
    new Uint8Array(9 * 1024 * 1024),
  );
  next.abort();
  answer({ kind: 'ok' });
  await expect(push).rejects.toMatchObject({ name: 'AbortError' });
  expect(
    invoke.mock.calls.filter(([name]) => name === 'local_agent_document'),
  ).toHaveLength(2);
});

it('cannot route a late editor request or agent write to a reopened editor during cleanup', async () => {
  let acknowledge!: () => void;
  const { host, channels } = nativeBridge((command, args) => {
    if (command !== 'local_agent_document') return;
    if ((args.frame as { kind: string }).kind === 'document-close')
      return new Promise((resolve) => {
        acknowledge = () => resolve({ kind: 'ok' });
      });
    return { kind: 'ok' };
  });
  const owner = new AbortController();
  const old = host.prepareReplica!(owner.signal);
  await old.openDocument('same', new Uint8Array(), 'lib');
  owner.abort();
  const closing = old.closeDocument('same', 'lib');
  const notify = vi.fn();
  const answer = vi.fn(() => new Promise<never>(() => {}));
  host.subscribeAgentUpdates(notify);
  host.handleEditorRequests(answer);
  const channel = channels[0]!;
  const request = {
    kind: 'editor-request',
    requestToken: 'old',
    libraryId: 'lib',
    request: { op: 'hosted-access', documentId: 'same' },
  };
  const write = {
    kind: 'document-agent-update',
    libraryId: 'lib',
    documentId: 'same',
    update: 'AQI=',
  };
  frames(channel, 'subscription', [request, write]);
  expect(answer).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  acknowledge();
  await closing;
  await host.openDocument('same', new Uint8Array(), 'lib');
  channel.onmessage({
    version: 1,
    requestId: 'subscription',
    sequence: 2,
    payload: { ...request, requestToken: 'new' },
  });
  channel.onmessage({
    version: 1,
    requestId: 'subscription',
    sequence: 3,
    payload: write,
  });
  expect(answer).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
});
