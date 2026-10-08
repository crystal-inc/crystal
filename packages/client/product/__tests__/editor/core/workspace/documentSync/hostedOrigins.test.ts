import { expect, it, vi } from 'vitest';
import * as composition from '@/features/editor/core/workspace/documentSync/createLocalDocumentSync';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';
import { createDocumentSyncHttp } from '@/features/editor/core/workspace/documentSync/documentSyncCoordinator';
import { signedInProductAuth } from '../../../../features/auth/_testProductRuntime';

it('retains immutable origin and bytes on reload and blocks canonical work from another session before HTTP or byte upload', async () => {
  expect(composition.createHostedDocumentSyncAuthority).toBeTypeOf('function');
  const name = `origin-${crypto.randomUUID()}`;
  const outbox = new DocumentSyncOutbox({ name });
  const session = signedInProductAuth().session;
  const network = vi.fn(async (_request: Request) =>
    Response.json({ ok: true }),
  );
  const authority = composition.createHostedDocumentSyncAuthority({
    baseUrl: 'https://api.crystal.test',
    session,
    fetch: network,
  });
  const captured = authority.captureOrigin('file');
  const record = await outbox.freezeSeed({
    accountId: 'test-user',
    workspaceId: 'file',
    bytes: new Uint8Array([1, 2, 3]),
    origin: { ...captured, linkId: 'old-link' },
  });
  const restored = await new DocumentSyncOutbox({ name }).get(
    record.operationId,
  );
  expect(restored?.origin?.linkId).toBe('old-link');
  expect(restored?.bytes).toEqual(new Uint8Array([1, 2, 3]));
  const http = createDocumentSyncHttp({
    baseUrl: 'https://api.crystal.test',
    session: authority.scope.session,
    getAccountId: () => 'test-user',
    fetch: network,
    authorizeOrigin: authority.authorizeOrigin,
    assertOrigin: authority.assertOrigin,
  });
  await http.commit(record, new AbortController().signal);
  expect(
    network.mock.calls[0]?.[0].headers.get('x-crystal-resource-link'),
  ).toBe('old-link');
  network.mockClear();
  await expect(
    authority.authorizeOrigin({
      ...record,
      origin: { ...record.origin!, sessionId: 'different' },
    }),
  ).rejects.toMatchObject({ code: 'DOCUMENT_ORIGIN_BLOCKED', status: 409 });
  expect(network).not.toHaveBeenCalled();
  expect((await outbox.get(record.operationId))?.bytes).toEqual(
    new Uint8Array([1, 2, 3]),
  );
  authority.scope.destroy();
});

it.each([1, 2] as const)(
  'allows historical originless records only for positively selected capability %s',
  async (version) => {
    expect(composition.createHostedDocumentSyncAuthority).toBeTypeOf(
      'function',
    );
    const session = signedInProductAuth().session;
    const fetch = vi.fn(async () =>
      Response.json({
        capabilities: { catalog: version, teamsEnabled: false },
        ...(version === 2
          ? { userId: 'test-user', selectedTeamId: null }
          : {
              bootstrapIds: {
                userId: 'test-user',
                teamId: 't',
                projectId: 'p',
                workspaceId: 'w',
              },
              teamAliases: [],
            }),
      }),
    );
    const authority = composition.createHostedDocumentSyncAuthority({
      baseUrl: 'https://api.crystal.test',
      session,
      fetch,
    });
    const outbox = new DocumentSyncOutbox({ name: crypto.randomUUID() });
    const record = await outbox.freezeSeed({
      accountId: 'test-user',
      workspaceId: 'file',
      bytes: new Uint8Array([4]),
    });
    if (version === 1)
      expect(await authority.authorizeOrigin(record)).toEqual({});
    else
      await expect(authority.authorizeOrigin(record)).rejects.toMatchObject({
        code: 'DOCUMENT_ORIGIN_BLOCKED',
      });
    expect((await outbox.get(record.operationId))?.bytes).toEqual(
      new Uint8Array([4]),
    );
    authority.scope.destroy();
  },
);

vi.mock('tus-js-client', async () =>
  vi.importActual('tus-js-client/lib/browser/index.js'),
);

it('uses the captured scope for every tus authorization await and never sends bytes after A→B→A', async () => {
  const { createTusTransport } =
    await import('@/features/editor/core/workspace/documentSync/tusTransport');
  const original = signedInProductAuth().session;
  let snapshot = original.getSnapshot();
  const listeners = new Set<() => void>();
  let finish!: (
    value: Awaited<ReturnType<typeof original.getRequestAuthorization>>,
  ) => void;
  const pending = new Promise<
    Awaited<ReturnType<typeof original.getRequestAuthorization>>
  >((resolve) => {
    finish = resolve;
  });
  let authorizations = 0;
  const session = {
    ...original,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getRequestAuthorization: () =>
      ++authorizations === 1 ? original.getRequestAuthorization() : pending,
  };
  const authority = composition.createHostedDocumentSyncAuthority({
    baseUrl: 'https://api.crystal.test',
    session,
  });
  const send = vi.fn();
  const transport = createTusTransport({
    baseUrl: authority.scope.endpoint,
    session: authority.scope.session,
    getAccountId: () =>
      snapshot.status === 'authenticated' ? snapshot.principal.userId : null,
    getSessionId: () =>
      snapshot.status === 'authenticated' ? snapshot.principal.sessionId : null,
    fetch: async () =>
      Response.json({
        maxBodyBytes: 8,
        maxDocumentBytes: 128,
        creationWithUpload: true,
      }),
    httpStack: {
      getName: () => 'test',
      createRequest: (method, url) => ({
        getMethod: () => method,
        getURL: () => url,
        setHeader: () => {},
        getHeader: () => '',
        setProgressHandler: () => {},
        getUnderlyingObject: () => ({ withCredentials: false }),
        abort: async () => {},
        send,
      }),
    },
  });
  const upload = transport.upload({
    accountId: 'test-user',
    operationId: 'op',
    bytes: new Uint8Array([1]),
    uploadId: 'id',
    uploadUrl: 'https://api.crystal.test/rpc/uploads/id',
  });
  const blocked = expect(upload).rejects.toThrow();
  await vi.waitFor(() => expect(authorizations).toBe(2));
  const old = snapshot;
  if (snapshot.status !== 'authenticated') throw new Error('test fixture');
  snapshot = {
    ...snapshot,
    principal: { ...snapshot.principal, userId: 'b', sessionId: 'b-session' },
  };
  for (const listener of listeners) listener();
  snapshot = old;
  for (const listener of listeners) listener();
  finish(await original.getRequestAuthorization());
  await blocked;
  expect(send).not.toHaveBeenCalled();
  authority.scope.destroy();
});
