import { expect, it, vi } from 'vitest';
import * as context from '@/features/workspace-catalog/resourceLinkContext';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { signedInProductAuth } from '../auth/_testProductRuntime';

it('persists URL context by endpoint/account/session/resource and keeps old HTTP/WS origins immutable', async () => {
  expect(context.createResourceLinkContext).toBeTypeOf('function');
  const session = signedInProductAuth().session;
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  const requests: Request[] = [];
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.crystal.test',
    session,
    fetch: vi.fn(async (request) => {
      requests.push(request);
      return Response.json({ ok: true });
    }),
  });
  let links = context.createResourceLinkContext({ scope, storage });
  links.remember('https://crystal.test/workspace/file?linkId=first');
  const old = links.capture({ kind: 'workspace', id: 'file' });
  links = context.createResourceLinkContext({ scope, storage });
  expect(links.capture({ kind: 'workspace', id: 'file' }).linkId).toBe('first');
  expect(
    links.capture({ kind: 'workspace', id: 'unrelated' }).linkId,
  ).toBeUndefined();
  links.remember('https://crystal.test/workspace/file?linkId=replacement');
  const retained = context.createResourceOriginTransport(scope, old);
  await retained.fetch('https://api.crystal.test/rpc/documents/file/probe');
  expect(requests[0]?.headers.get('x-crystal-resource-link')).toBe('first');
  expect(requests[0]?.headers.get('x-crystal-csrf')).toBe('test-csrf-proof');
  expect(
    new URL(
      retained.realtimeEndpoint('https://api.crystal.test/realtime/workspace'),
    ).searchParams.get('linkId'),
  ).toBe('first');
  expect(links.capture({ kind: 'workspace', id: 'file' }).linkId).toBe(
    'replacement',
  );
  scope.destroy();
  await expect(
    retained.fetch('https://api.crystal.test/rpc/documents/file/probe'),
  ).rejects.toThrow();
});

it('reads a link-only hosted preview asset using the exact manifest request origin', async () => {
  const { openHostedWorkspaceCatalog } =
    await import('@/features/workspace-catalog/hostedCatalogApi');
  const calls: Request[] = [];
  const opened = await openHostedWorkspaceCatalog({
    baseUrl: 'https://api.crystal.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      calls.push(request);
      const path = new URL(request.url).pathname;
      if (path.endsWith('/bootstrap'))
        return Response.json({
          userId: 'test-user',
          selectedTeamId: null,
          capabilities: { catalog: 2, teamsEnabled: true },
        });
      if (path.endsWith('/getManifest'))
        return Response.json({
          json: {
            workspaceId: 'file',
            preset: 'workspace-card-v1',
            rendererVersion: '4:light',
            width: 960,
            height: 600,
            targetRevision: 'rev',
            renderedRevision: 'rev',
            firstPageId: 'page',
            reference: 'opaque',
            status: 'fresh',
            generatedAt: 1,
            lastFailureAt: null,
            lease: null,
          },
        });
      if (path.endsWith('/readAsset'))
        return Response.json({
          json: { mimeType: 'image/jpeg', bytesBase64: '/9j/2Q==' },
        });
      return new Response(null, { status: 404 });
    },
  });
  opened.runtime.links.remember(
    'https://crystal.test/workspace/file?linkId=preview-link',
  );
  const manifest = await opened.catalog.previews.getManifest(
    'file' as import('@repo/workspace').WorkspaceId,
    1,
  );
  await opened.catalog.previews.readAsset(manifest!.reference!);
  expect(
    calls
      .find((request) => new URL(request.url).pathname.endsWith('/readAsset'))
      ?.headers.get('x-crystal-resource-link'),
  ).toBe('preview-link');
  await opened.catalog.destroy();
});

it("reads hosted page previews through the file's link origin and reports their changes", async () => {
  const { openHostedWorkspaceCatalog } =
    await import('@/features/workspace-catalog/hostedCatalogApi');
  const calls: Request[] = [];
  const opened = await openHostedWorkspaceCatalog({
    baseUrl: 'https://api.crystal.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      calls.push(request);
      const path = new URL(request.url).pathname;
      if (path.endsWith('/bootstrap'))
        return Response.json({
          userId: 'test-user',
          selectedTeamId: null,
          capabilities: { catalog: 2, teamsEnabled: true },
        });
      if (path === '/rpc/catalog/events')
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'event: message\ndata: {"json":{"seq":1,"kind":"changed","resource":{"kind":"workspace","id":"file"}}}\n\n',
                ),
              );
              request.signal.addEventListener(
                'abort',
                () =>
                  controller.error(new DOMException('Aborted', 'AbortError')),
                { once: true },
              );
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      if (path === '/rpc/catalog/pagePreviews/list')
        return Response.json({
          json: [
            {
              workspaceId: 'file',
              pageId: 'page',
              preset: 'page-card-v1',
              fingerprint: 'pf1:abc',
              reference: 'opaque-page',
              width: 720,
              height: 450,
              incomplete: false,
              renderedAt: 1,
            },
          ],
        });
      if (path === '/rpc/catalog/pagePreviews/readAsset')
        return Response.json({
          json: { mimeType: 'image/jpeg', bytesBase64: '/9j/2Q==' },
        });
      return new Response(null, { status: 404 });
    },
  });
  try {
    const changed: string[] = [];
    const stop = opened.catalog.pagePreviews.subscribe((id) =>
      changed.push(id),
    );
    await vi.waitFor(() => expect(changed).toContain('file'));
    stop();
    opened.runtime.links.remember(
      'https://crystal.test/workspace/file?linkId=page-link',
    );
    const [record] = await opened.catalog.pagePreviews.list(
      'file' as import('@repo/workspace').WorkspaceId,
    );
    expect(record).toMatchObject({ pageId: 'page', fingerprint: 'pf1:abc' });
    expect(record!.reference).toMatch(/^hosted-preview:/);
    expect(
      await opened.catalog.pagePreviews.readAsset(record!.reference),
    ).toEqual({
      bytes: new Uint8Array([255, 216, 255, 217]),
      mimeType: 'image/jpeg',
    });
    const read = calls.find(
      (request) =>
        new URL(request.url).pathname === '/rpc/catalog/pagePreviews/readAsset',
    );
    expect(read?.headers.get('x-crystal-resource-link')).toBe('page-link');
    expect(await read?.json()).toEqual({ json: { reference: 'opaque-page' } });
  } finally {
    await opened.catalog.destroy();
  }
});

it('binds a project collection query to its project URL without granting unrelated discovery', async () => {
  const { createHostedCatalogApi } =
    await import('@/features/workspace-catalog/hostedCatalogApi');
  const calls: Request[] = [];
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.crystal.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      calls.push(request);
      return Response.json({ json: { items: [], next: null } });
    },
  });
  context
    .createResourceLinkContext({ scope })
    .remember('https://crystal.test/project/project-one?linkId=project-link');
  const api = createHostedCatalogApi(scope);
  await api.catalog.workspaces.list({
    query: { kind: 'project', projectId: 'project-one' },
    page: { after: null, limit: 100 },
  });
  await api.catalog.workspaces.list({
    query: { kind: 'shared-with-me' },
    page: { after: null, limit: 100 },
  });
  expect(
    calls.map((request) => request.headers.get('x-crystal-resource-link')),
  ).toEqual(['project-link', null]);
  scope.destroy();
});

it('transfer destination hints remain independent, frozen, exact-target scoped and absent on unrelated RPCs', async () => {
  const { createHostedCatalogApi } =
    await import('@/features/workspace-catalog/hostedCatalogApi');
  const requests: Request[] = [];
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      requests.push(request);
      return Response.json({ json: {} });
    },
  });
  const links = context.createResourceLinkContext({ scope });
  links.remember('https://app.test/workspace/file?linkId=source');
  links.remember('https://app.test/project/target?linkId=target-original');
  const source = links.capture({ kind: 'workspace', id: 'file' }),
    target = links.capture({ kind: 'project', id: 'target' });
  const api = createHostedCatalogApi(scope, source, target);
  links.remember('https://app.test/project/target?linkId=replacement');
  const input = {
    resource: { kind: 'workspace' as const, id: 'file' },
    destination: { kind: 'project' as const, projectId: 'target' },
  };
  await api.catalog.transfers.preview(input);
  await api.catalog.transfers.commit({ ...input, expectedVersion: 'v1' });
  await api.catalog.workspaces.get({ workspaceId: 'file' });
  expect(
    requests.map((request) =>
      request.headers.get('x-crystal-transfer-destination-link'),
    ),
  ).toEqual(['target-original', 'target-original', null]);
  expect(
    requests.map((request) => request.headers.get('x-crystal-resource-link')),
  ).toEqual(['source', 'source', 'source']);
  await expect(
    api.catalog.transfers.preview({
      ...input,
      destination: { kind: 'project', projectId: 'other' },
    }),
  ).rejects.toThrow();
  await expect(
    api.catalog.transfers.preview({
      ...input,
      resource: { kind: 'project', id: 'file' },
    }),
  ).rejects.toThrow();
  await expect(
    api.catalog.transfers.preview({ ...input, destination: { kind: 'draft' } }),
  ).rejects.toThrow();
  await expect(
    createHostedCatalogApi(scope, source, {
      ...target,
      sessionId: 'other',
    }).catalog.transfers.preview(input),
  ).rejects.toThrow();
  expect(requests).toHaveLength(3);
  scope.destroy();
  await expect(api.catalog.transfers.preview(input)).rejects.toThrow();
  expect(requests).toHaveLength(3);
});

it('shares the actor catalog feed with editor access while retaining the editor link and owner lifetime', async () => {
  const { openHostedWorkspaceCatalog } =
    await import('@/features/workspace-catalog/hostedCatalogApi');
  const { createEditorResourceOrigin } =
    await import('@/features/editor/core/workspace/createEditorResourceOrigin');
  const { env } = await import('@/env');
  const session = signedInProductAuth().session;
  const streams: Request[] = [];
  const inspect: Request[] = [];
  vi.stubGlobal('window', { location: { href: 'https://editor.test/' } });
  vi.stubGlobal('fetch', async (request: Request) => {
    const route = new URL(request.url).pathname;
    if (route === '/rpc/catalog/bootstrap')
      return Response.json({
        userId: 'test-user',
        selectedTeamId: null,
        capabilities: { catalog: 2, teamsEnabled: false },
      });
    if (route === '/rpc/catalog/events') {
      streams.push(request);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'event: message\ndata: {"json":{"seq":1,"kind":"changed","resource":{"kind":"workspace","id":"file"}}}\n\n',
              ),
            );
            const abort = () =>
              controller.error(new DOMException('Aborted', 'AbortError'));
            request.signal.addEventListener('abort', abort, { once: true });
            if (request.signal.aborted) abort();
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    if (route === '/rpc/sharing/inspect') {
      inspect.push(request);
      return Response.json({
        json: {
          access: {
            authorizationVersion: 'v1',
            capabilities: { canView: true, canEdit: true },
          },
        },
      });
    }
    return new Response(null, { status: 404 });
  });
  let opened:
    | Awaited<ReturnType<typeof openHostedWorkspaceCatalog>>
    | undefined;
  let editor: ReturnType<typeof createEditorResourceOrigin> | undefined;
  let stop = () => {};
  try {
    opened = await openHostedWorkspaceCatalog({
      baseUrl: env.VITE_API_URL,
      session,
    });
    editor = createEditorResourceOrigin(session, 'file', 'captured-link');
    const refresh = vi.fn();
    stop = editor.subscribeAccessChanges(refresh);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(streams).toHaveLength(1);
    expect(streams[0]!.headers.get('x-crystal-resource-link')).toBeNull();
    const access = await editor.readAccess();
    expect('kind' in access).toBe(false);
    expect(inspect[0]!.headers.get('x-crystal-resource-link')).toBe(
      'captured-link',
    );
    stop();
    editor.releaseOrigin();
    expect(streams[0]!.signal.aborted).toBe(false);
    await opened.catalog.destroy();
    expect(streams[0]!.signal.aborted).toBe(true);
  } finally {
    stop();
    editor?.releaseOrigin();
    await opened?.catalog.destroy();
    vi.unstubAllGlobals();
  }
});

it('keeps agent commands on the shipped route and external ownership on its own route', async () => {
  const { createEditorResourceOrigin } =
    await import('@/features/editor/core/workspace/createEditorResourceOrigin');
  const requests: Request[] = [];
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(request);
    return Response.json({ json: { action: 'find-write', receipt: null } });
  });
  const origin = createEditorResourceOrigin(
    signedInProductAuth().session,
    'file',
  );
  const command = {
    action: 'find-write' as const,
    documentId: 'file',
    commandId: 'command',
  };
  const signal = new AbortController().signal;
  try {
    await origin.executeAgentDocument({ ...command, turnId: 'turn' }, signal);
    await origin.executeAgentDocument(
      {
        ...command,
        externalOwner: { source: 'mcp', externalOwnerId: 'connection' },
      },
      signal,
    );
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      '/rpc/agentDocument/execute',
      '/rpc/externalDocument/execute',
    ]);
    expect(
      requests.map((request) => request.headers.get('x-crystal-csrf')),
    ).toEqual(['test-csrf-proof', 'test-csrf-proof']);
  } finally {
    origin.releaseOrigin();
  }
});

it('refuses a missing external endpoint without falling back to an agent mutation', async () => {
  const { createEditorResourceOrigin } =
    await import('@/features/editor/core/workspace/createEditorResourceOrigin');
  const requests: Request[] = [];
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(request);
    return new Response(null, { status: 404 });
  });
  const origin = createEditorResourceOrigin(
    signedInProductAuth().session,
    'file',
  );
  try {
    await expect(
      origin.executeAgentDocument(
        {
          action: 'find-write',
          documentId: 'file',
          commandId: 'command',
          externalOwner: { source: 'mcp', externalOwnerId: 'connection' },
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'document-access-denied' });
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      '/rpc/externalDocument/execute',
    ]);
  } finally {
    origin.releaseOrigin();
  }
});
