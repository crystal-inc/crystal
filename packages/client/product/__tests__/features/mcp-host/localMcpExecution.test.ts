import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createLocalMcpExecution } from '@/features/mcp-host/application/localMcpExecution';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { fakeLocalAgentHost } from '../agent/local/_fakeLocalAgentHost';
import { bindLocalAgentTestDocument } from '../agent/local/_localAgentDocument';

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
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});
async function setup(libraryId = 'library') {
  const { host } = fakeLocalAgentHost('doc');
  const documents = createLocalAgentDocuments();
  const doc = bindLocalAgentTestDocument(
    await WorkspaceTesting.open({ workspaceId: 'doc' }),
    'user',
    libraryId,
  );
  const editor = new AbortController();
  const unregister = documents.register(doc, host);
  documents.retainEditor(doc, editor.signal);
  const execution = createLocalMcpExecution({
    host,
    principals: createHelperPrincipalLease({ agent: host }),
    scope,
    documents,
    assertActive() {},
  });
  cleanups.push(async () => {
    editor.abort();
    await execution.dispose();
    await unregister();
  });
  return { host, documents, execution, doc, unregister };
}
it('waits for the exact replica and carries the native proof library on execution and release', async () => {
  const { host, execution } = await setup();
  let resolve!: () => void;
  host.openDocument.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  const pending = execution.fetch(request({ action: 'describe' }));
  await vi.waitFor(() => expect(host.openDocument).toHaveBeenCalledOnce());
  expect(host.fetch).not.toHaveBeenCalled();
  resolve();
  await pending;
  expect(host.openDocument).toHaveBeenCalledWith(
    'doc',
    expect.any(Uint8Array),
    'library',
    undefined,
  );
  expect(host.bindPrincipal).toHaveBeenCalledWith('user');
  await execution.fetch(request({ action: 'release' }));
  expect(
    host.fetch.mock.calls.every(
      ([r]) => r.headers.get('x-crystal-local-library') === 'library',
    ),
  ).toBe(true);
});
it('rejects unknown endpoints, another document, malformed input and a proof for another library', async () => {
  const { host, execution } = await setup('restored');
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
  await expect(
    execution.fetch(request({ action: 'describe' })),
  ).rejects.toThrow('NOT_OPEN');
  expect(host.fetch).not.toHaveBeenCalled();
});
it('aborts pending native calls on dispose and releases only its original library connection', async () => {
  const { host, execution } = await setup();
  host.fetch.mockImplementation(async (r) => {
    if ((await r.clone().json()).action === 'release')
      return Response.json({ content: [] });
    return new Promise((_resolve, reject) =>
      r.signal.addEventListener('abort', () => reject(r.signal.reason), {
        once: true,
      }),
    );
  });
  const pending = execution.fetch(request({ action: 'describe' }));
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(host.fetch).toHaveBeenCalledOnce());
  await execution.dispose();
  await rejected;
  const bodies = await Promise.all(
    host.fetch.mock.calls.map(async ([r]) => r.clone().json()),
  );
  expect(bodies.map((body) => body.action)).toEqual(['describe', 'release']);
  expect(
    host.fetch.mock.calls.every(
      ([r]) => r.headers.get('x-crystal-local-library') === 'library',
    ),
  ).toBe(true);
});
it('does not replay a native request whose write may already have landed', async () => {
  const { host, execution } = await setup();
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
  expect(host.fetch).toHaveBeenCalledOnce();
});
it('replacement with the same UI id aborts pending readiness and cannot dispatch to the restored library', async () => {
  const { host, documents, execution } = await setup();
  let release!: () => void;
  host.openDocument.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        release = done;
      }),
  );
  const pending = execution.fetch(request({ action: 'describe' }));
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(host.openDocument).toHaveBeenCalledOnce());
  const replacement = bindLocalAgentTestDocument(
    await WorkspaceTesting.open({ workspaceId: 'doc' }),
    'user',
    'restored',
  );
  const close = documents.register(replacement, host);
  release();
  await rejected;
  expect(host.fetch).not.toHaveBeenCalled();
  await expect(
    execution.fetch(request({ action: 'describe' })),
  ).rejects.toThrow('NOT_OPEN');
  await close();
});
