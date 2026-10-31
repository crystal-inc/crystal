import { afterEach, expect, it, vi } from 'vitest';
import { createLocalMcpExecution } from '@/features/mcp-host/application/localMcpExecution';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { fakeLocalAgentHost } from '../agent/local/_fakeLocalAgentHost';

const scope = {
  userId: 'user',
  sessionId: 'session',
  libraryId: 'library',
  documentId: 'doc',
};
const request = (body: object, signal?: AbortSignal) =>
  new Request('http://local-agent/rpc/design-tools/execute', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      documentId: 'doc',
      connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
      editorContext: { pageId: null, selectedIds: [] },
      ...body,
    }),
  });
afterEach(() => vi.restoreAllMocks());
function setup() {
  const { host } = fakeLocalAgentHost('doc');
  const documents = createLocalAgentDocuments();
  const ready = vi.spyOn(documents, 'whenReady').mockResolvedValue();
  const execution = createLocalMcpExecution({
    host,
    principals: createHelperPrincipalLease({ agent: host }),
    scope,
    documents,
    assertActive() {},
  });
  return { host, documents, ready, execution };
}
it('waits for the same document replica before forwarding and skips readiness for release', async () => {
  const { host, ready, execution } = setup();
  let resolve!: () => void;
  ready.mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  const pending = execution.fetch(request({ action: 'describe' }));
  await Promise.resolve();
  expect(host.fetch).not.toHaveBeenCalled();
  resolve();
  await pending;
  expect(host.bindPrincipal).toHaveBeenCalledWith('user');
  await execution.fetch(request({ action: 'release' }));
  expect(ready).toHaveBeenCalledTimes(1);
  await execution.dispose();
  expect(host.bindPrincipal).toHaveBeenLastCalledWith(null);
});
it('rejects other endpoints, documents and malformed requests before native execution', async () => {
  const { host, execution } = setup();
  await expect(
    execution.fetch(
      new Request('https://api.test/rpc/design-tools/execute', {
        method: 'POST',
        body: '{}',
      }),
    ),
  ).rejects.toThrow();
  await expect(
    execution.fetch(request({ action: 'describe', documentId: 'other' })),
  ).rejects.toThrow();
  await expect(
    execution.fetch(request({ action: 'describe', extra: true })),
  ).rejects.toThrow();
  expect(host.fetch).not.toHaveBeenCalled();
  await execution.dispose();
});
it('aborts readiness and native pending calls on dispose, releasing only owned connections', async () => {
  const { host, ready, execution } = setup();
  host.fetch.mockImplementation(async (request) => {
    const body = await request.clone().json();
    if (body.action === 'release') return Response.json({ content: [] });
    return new Promise((_resolve, reject) =>
      request.signal.addEventListener(
        'abort',
        () => reject(request.signal.reason),
        { once: true },
      ),
    );
  });
  const pending = execution.fetch(
    request({
      action: 'call',
      name: 'read',
      args: {},
      callId: 'afab083b-a486-4691-b78a-91f145248f01',
    }),
  );
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(host.fetch).toHaveBeenCalledTimes(1));
  await execution.dispose();
  await rejected;
  const bodies = await Promise.all(
    host.fetch.mock.calls.map(async ([request]) => request.clone().json()),
  );
  expect(bodies.map((body) => body.action)).toEqual(['call', 'release']);
  expect(ready).toHaveBeenCalledTimes(1);
  await expect(
    execution.fetch(request({ action: 'describe' })),
  ).rejects.toThrow();
});
it('does not replay a native request whose write may already have landed', async () => {
  const { host, execution } = setup();
  host.fetch.mockRejectedValueOnce(
    Object.assign(new Error('lost after write'), { code: 'UNAVAILABLE' }),
  );
  await expect(
    execution.fetch(
      request({
        action: 'call',
        name: 'write',
        args: {},
        callId: 'afab083b-a486-4691-b78a-91f145248f01',
      }),
    ),
  ).rejects.toThrow('lost after write');
  expect(host.fetch).toHaveBeenCalledTimes(1);
  await execution.dispose();
});

it('aborts a pending document readiness wait without making a native call', async () => {
  const { host, ready, execution } = setup();
  ready.mockImplementation(
    async (_id, signal) =>
      new Promise<void>((_resolve, reject) => {
        signal?.addEventListener(
          'abort',
          () => reject(new Error('closed while mirroring')),
          { once: true },
        );
      }),
  );
  const pending = execution.fetch(request({ action: 'describe' }));
  const rejected = expect(pending).rejects.toThrow('closed while mirroring');
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  await execution.dispose();
  await rejected;
  expect(host.fetch).not.toHaveBeenCalled();
});
