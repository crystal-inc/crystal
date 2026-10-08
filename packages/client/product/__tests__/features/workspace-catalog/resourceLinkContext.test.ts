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
