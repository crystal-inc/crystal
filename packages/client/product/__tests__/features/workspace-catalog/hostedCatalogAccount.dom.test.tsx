import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import 'fake-indexeddb/auto';
import { transferableAbortController } from 'node:util';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createLocalWorkspaceCatalog } from '@repo/workspace';
import type { WorkspaceCatalog, WorkspaceId, UserId } from '@repo/workspace';
import {
  WorkspaceCatalogProvider,
  RequireWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { WorkspacePreviewRuntimeProvider } from '@/features/workspace-preview/context/WorkspacePreviewRuntimeProvider';
import { RequireWorkspacePreviewRuntime } from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import { useWorkspacePreview } from '@/features/workspace-preview/queries/useWorkspacePreview';
import { useAppThemeStore } from '@/shared/stores/theme';
import { useWorkspaceCollection } from '@/features/workspace-catalog/queries/useWorkspaceCollection';
import { useWorkspaceCatalog } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { useWorkspaceSummary } from '@/features/workspace-catalog/queries/useWorkspaceSummary';
import * as hosted from '@/features/workspace-catalog/hostedCatalogApi';
import * as transport from '@/features/workspace-catalog/hostedCatalogTransport';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import type {
  BrowserAuthSnapshot,
  RequestAuthorization,
} from '@/features/auth/authSession';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function sessionFixture() {
  const original = signedInProductAuth().session;
  let snapshot: BrowserAuthSnapshot = original.getSnapshot();
  const listeners = new Set<() => void>();
  return {
    session: {
      ...original,
      getSnapshot: () => snapshot,
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    switchAccount(userId: string, sessionId: string) {
      snapshot = {
        status: 'authenticated',
        principal: {
          userId,
          sessionId,
          email: 'test@crystal.local',
          roles: ['user'],
        },
        expiresAt: 100000,
        refreshAfter: 90000,
        providers: [],
      };
      for (const fn of listeners) fn();
    },
  };
}
const clients: QueryClient[] = [];
// Node's Request and jsdom's AbortController have different brands.
beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  vi.unstubAllGlobals();
});
function Preview() {
  const query = useWorkspacePreview('shared-file' as WorkspaceId);
  return <p data-testid='preview'>{query.data?.src ?? 'placeholder'}</p>;
}
function Cards() {
  const { identity } = useWorkspaceCatalog();
  const query = useWorkspaceCollection({
    kind: 'drafts',
    userId: identity.userId,
  });
  return (
    <p data-testid='cards'>
      {query.data?.map((item) => item.id).join(',') ?? 'loading'}
    </p>
  );
}
function Summary() {
  const query = useWorkspaceSummary('shared-file');
  return <p>{query.data?.id ?? 'missing'}</p>;
}
describe('hosted account consumers', () => {
  it('opens an accessible file with no Recents entry and no selected team', async () => {
    const catalog = {
      getLocalIdentity: async () => ({ userId: 'viewer' as UserId }),
      getCurrentTeam: async () => null,
      getWorkspace: async () => ({ id: 'shared-file' as WorkspaceId }),
      listWorkspaces: async () => [],
      subscribe: () => () => {},
      destroy: async () => {},
    } as unknown as WorkspaceCatalog;
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    clients.push(client);
    render(
      <QueryClientProvider client={client}>
        <WorkspaceCatalogProvider
          service={{
            createWorkspaceCatalog: async () => catalog,
            queryOptions: {
              retry: false,
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
            },
            mutationOptions: { retry: false, networkMode: 'always' },
          }}
        >
          <RequireWorkspaceCatalog>
            <Summary />
          </RequireWorkspaceCatalog>
        </WorkspaceCatalogProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('shared-file')).not.toBeNull();
  });
  it.each([
    ['on this device is read once more', undefined, 2],
    ['of a hosted catalog is not asked for twice', 2, 1],
  ] as const)(
    'after a change during its first read, a list %s',
    async (_name, version, reads) => {
      const f = sessionFixture();
      const scope = transport.createHostedCatalogScope({
        baseUrl: 'https://crystal.test',
        session: f.session,
      });
      const answer = deferred<[]>();
      const listWorkspaces = vi.fn(() => answer.promise);
      let changed = () => {};
      const catalog = {
        getLocalIdentity: async () => ({ userId: 'test-user' as UserId }),
        listWorkspaces,
        subscribe: (listener: () => void) => {
          changed = listener;
          return () => {};
        },
        destroy: async () => scope.destroy(),
      } as unknown as WorkspaceCatalog;
      const client = new QueryClient();
      clients.push(client);
      const policy = {
        networkMode: 'always' as const,
        retry: false,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
      };
      render(
        <QueryClientProvider client={client}>
          <WorkspaceCatalogProvider
            service={{
              createWorkspaceCatalog: async () => catalog,
              getHostedRuntime: () =>
                version && {
                  scope,
                  links: createResourceLinkContext({ scope }),
                  version,
                  api: hosted.createHostedCatalogApi(scope),
                },
              queryOptions: policy,
              mutationOptions: policy,
            }}
          >
            <RequireWorkspaceCatalog>
              <Cards />
            </RequireWorkspaceCatalog>
          </WorkspaceCatalogProvider>
        </QueryClientProvider>,
      );
      // The list is drawn as loading before its read starts.
      await waitFor(() => expect(listWorkspaces).toHaveBeenCalledTimes(1));
      changed();
      answer.resolve([]);
      await waitFor(() =>
        expect(screen.getByTestId('cards').textContent).toBe(''),
      );
      expect(listWorkspaces).toHaveBeenCalledTimes(reads);
    },
  );
  it('never dispatches old read or mutation with new credentials after A→B→A', async () => {
    expect(transport.createHostedCatalogScope).toBeTypeOf('function');
    const f = sessionFixture();
    const credential = deferred<RequestAuthorization>();
    const fetch = vi.fn(async () => new Response('{}'));
    const scope = transport.createHostedCatalogScope({
      baseUrl: 'https://crystal.test',
      session: {
        ...f.session,
        getRequestAuthorization: () => credential.promise,
      },
      fetch,
    });
    const read = scope.fetch('https://crystal.test/read');
    const mutation = scope.fetch('https://crystal.test/mutate', {
      method: 'POST',
    });
    const rejectedRead = expect(read).rejects.toThrow();
    const rejectedMutation = expect(mutation).rejects.toThrow();
    f.switchAccount('b', 'b-session');
    f.switchAccount('test-user', 'test-session');
    credential.resolve({
      credential: 'b-token',
      credentials: 'omit',
      headers: { authorization: 'Bearer b-token' },
    });
    await rejectedRead;
    await rejectedMutation;
    expect(fetch).not.toHaveBeenCalled();
    scope.destroy();
  });
  it('rejects a late dispatched mutation result without using replacement credentials', async () => {
    const f = sessionFixture();
    const response = deferred<Response>();
    const fetch = vi.fn(async (_request: Request) => response.promise);
    const scope = transport.createHostedCatalogScope({
      baseUrl: 'https://crystal.test',
      session: f.session,
      fetch,
    });
    const api = hosted.createHostedCatalogApi(scope);
    const operation = api.catalog.workspaces.rename({
      workspaceId: 'file',
      name: 'changed',
    });
    const rejected = expect(operation).rejects.toThrow();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(fetch.mock.calls[0]?.[0].headers.get('x-crystal-csrf')).toBe(
      'test-csrf-proof',
    );
    f.switchAccount('b', 'b-session');
    response.resolve(Response.json({ json: { ok: true } }));
    await rejected;
    expect(fetch).toHaveBeenCalledTimes(1);
    scope.destroy();
  });

  it.each([1, 2] as const)(
    'selects actual capability %s runtime without raw V2 fallback',
    async (version) => {
      expect(hosted.openHostedWorkspaceCatalog).toBeTypeOf('function');
      const f = sessionFixture();
      const calls: string[] = [];
      const fetch = vi.fn(async (request: Request) => {
        const path = new URL(request.url).pathname;
        calls.push(path);
        if (path === '/rpc/catalog/bootstrap')
          return Response.json(
            version === 2
              ? {
                  userId: 'test-user',
                  selectedTeamId: null,
                  capabilities: { catalog: 2, teamsEnabled: false },
                }
              : {
                  capabilities: { catalog: 1, teamsEnabled: false },
                  bootstrapIds: {
                    userId: 'test-user',
                    teamId: 'legacy-team',
                    projectId: 'legacy-project',
                    workspaceId: 'legacy-workspace',
                  },
                  teamAliases: [],
                },
          );
        if (path === '/rpc/catalog/state' || path === '/rpc/catalog/update')
          return Response.json({ update: '' });
        if (path === '/rpc/catalog/workspaces/get')
          return Response.json({
            json: {
              id: 'shared-file',
              name: 'Shared',
              location: { kind: 'draft', userId: 'other' },
              sortKey: 'a',
              createdBy: 'other',
              updatedBy: 'other',
              createdAt: 1,
              updatedAt: 1,
              trashedAt: null,
              lastOpenedAt: null,
              thumbnail: null,
            },
          });
        throw new Error(`Unexpected request: ${path}`);
      });
      const opened = await hosted.openHostedWorkspaceCatalog({
        baseUrl: 'https://crystal.test',
        session: f.session,
        fetch,
      });
      if (version === 2) {
        expect(
          (await opened.catalog.getWorkspace('shared-file' as WorkspaceId))?.id,
        ).toBe('shared-file');
        expect(calls).not.toContain('/rpc/catalog/state');
        expect(calls).not.toContain('/rpc/catalog/update');
      } else {
        expect(
          (await opened.catalog.getWorkspace('legacy-workspace' as WorkspaceId))
            ?.id,
        ).toBe('legacy-workspace');
        expect(calls).toContain('/rpc/catalog/state');
      }
      expect(opened.runtime.version).toBe(version);
      await opened.catalog.destroy();
    },
  );

  it.each(['fresh', 'stale', 'failed', 'missing'] as const)(
    'readonly hosted %s preview uses the shared light image on a dark host without generating',
    async (status) => {
      useAppThemeStore.setState({ theme: 'dark' });
      const createUrl = vi.fn(() => 'blob:shared');
      const revoke = vi.fn();
      vi.stubGlobal(
        'URL',
        class extends URL {
          static createObjectURL = createUrl;
          static revokeObjectURL = revoke;
        },
      );
      const f = sessionFixture();
      const scope = transport.createHostedCatalogScope({
        baseUrl: 'https://crystal.test',
        session: f.session,
      });
      const previews = {
        getManifest: async () =>
          status === 'missing'
            ? null
            : {
                workspaceId: 'shared-file',
                preset: 'workspace-card-v1',
                rendererVersion: '4:light',
                width: 960,
                height: 600,
                targetRevision: 'remote',
                renderedRevision: 'remote',
                firstPageId: 'page',
                reference: 'asset',
                status,
                generatedAt: 1,
                lastFailureAt: null,
                lease: null,
              },
        readAsset: vi.fn(async () => ({
          bytes: new Uint8Array([255, 216, 255, 217]),
          mimeType: 'image/jpeg',
        })),
        subscribe: () => () => {},
        markStale: vi.fn(),
        beginGeneration: vi.fn(),
        commitGeneration: vi.fn(),
      };
      const catalog = {
        previews,
        getLocalIdentity: async () => ({ userId: 'test-user' }),
        subscribe: () => () => {},
        destroy: async () => scope.destroy(),
      } as unknown as WorkspaceCatalog;
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      clients.push(client);
      const policy = {
        networkMode: 'always' as const,
        retry: false,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
      };
      const renderer = vi.fn(() => null);
      const view = render(
        <QueryClientProvider client={client}>
          <WorkspaceCatalogProvider
            service={{
              createWorkspaceCatalog: async () => catalog,
              getHostedRuntime: () => ({
                scope,
                links: createResourceLinkContext({ scope }),
                version: 2,
                api: hosted.createHostedCatalogApi(scope),
              }),
              queryOptions: policy,
              mutationOptions: policy,
            }}
          >
            <WorkspacePreviewRuntimeProvider
              service={{
                createRenderer: renderer,
                createSource: vi.fn(),
                queryOptions: policy,
                mutationOptions: policy,
              }}
            >
              <RequireWorkspacePreviewRuntime>
                <Preview />
              </RequireWorkspacePreviewRuntime>
            </WorkspacePreviewRuntimeProvider>
          </WorkspaceCatalogProvider>
        </QueryClientProvider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('preview').textContent).toBe(
          status === 'fresh' ? 'blob:shared' : 'placeholder',
        ),
      );
      await act(async () => useAppThemeStore.setState({ theme: 'light' }));
      await waitFor(() =>
        expect(screen.getByTestId('preview').textContent).toBe(
          status === 'fresh' ? 'blob:shared' : 'placeholder',
        ),
      );
      expect(renderer).not.toHaveBeenCalled();
      expect(previews.markStale).not.toHaveBeenCalled();
      expect(previews.beginGeneration).not.toHaveBeenCalled();
      expect(previews.commitGeneration).not.toHaveBeenCalled();
      view.unmount();
      if (status === 'fresh')
        expect(revoke).toHaveBeenCalledWith('blob:shared');
      useAppThemeStore.setState({ theme: 'light' });
    },
  );

  it('keeps a concurrent legacy acquisition alive after the other scoped transport retires', async () => {
    const f = sessionFixture();
    const fetch = vi.fn(async (request: Request) => {
      if (new URL(request.url).pathname.endsWith('/bootstrap'))
        return Response.json({
          capabilities: { catalog: 1, teamsEnabled: false },
          bootstrapIds: {
            userId: 'test-user',
            teamId: 'legacy-team',
            projectId: 'legacy-project',
            workspaceId: 'legacy-workspace',
          },
          teamAliases: [],
        });
      return Response.json({ update: '' });
    });
    const input = {
      baseUrl: 'https://concurrent.crystal.test',
      session: f.session,
      fetch,
    };
    const [first, second] = await Promise.all([
      hosted.openHostedWorkspaceCatalog(input),
      hosted.openHostedWorkspaceCatalog(input),
    ]);
    await first.catalog.destroy();
    await expect(
      second.catalog.renameWorkspace({
        id: 'legacy-workspace' as WorkspaceId,
        name: 'Still active',
        actorId: 'test-user' as UserId,
        at: Date.now(),
      }),
    ).resolves.toBeUndefined();
    expect(
      (await second.catalog.getWorkspace('legacy-workspace' as WorkspaceId))
        ?.name,
    ).toBe('Still active');
    await second.catalog.destroy();
  });

  it('retains the exact legacy persisted database identity', async () => {
    const baseUrl = 'https://persisted.crystal.test';
    const bootstrapIds = {
      userId: 'test-user' as UserId,
      teamId: 'legacy-team' as import('@repo/workspace').TeamId,
      projectId: 'legacy-project' as import('@repo/workspace').ProjectId,
      workspaceId: 'legacy-workspace' as WorkspaceId,
    };
    const old = await createLocalWorkspaceCatalog({
      dbName: `designer-hosted-workspace-catalog-v1:${baseUrl}:test-user`,
      bootstrapIds,
    });
    await old.renameWorkspace({
      id: bootstrapIds.workspaceId,
      name: 'Persisted local name',
      actorId: bootstrapIds.userId,
      at: Date.now(),
    });
    await old.destroy();
    const opened = await hosted.openHostedWorkspaceCatalog({
      baseUrl,
      session: sessionFixture().session,
      fetch: async (request) =>
        new URL(request.url).pathname.endsWith('/bootstrap')
          ? Response.json({
              capabilities: { catalog: 1, teamsEnabled: false },
              bootstrapIds,
              teamAliases: [],
            })
          : Response.json({ update: '' }),
    });
    expect(
      (await opened.catalog.getWorkspace(bootstrapIds.workspaceId))?.name,
    ).toBe('Persisted local name');
    await opened.catalog.destroy();
  });

  it('account switch during pending catalog/thumbnail read cannot publish stale cards or recreate revoked URLs', async () => {
    const f = sessionFixture();
    const oldList = deferred<Response>();
    const oldAsset = deferred<Response>();
    const createUrl = vi.fn(() => 'blob:old-account');
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createUrl;
        static revokeObjectURL = revoke;
      },
    );
    let waitOnOldAsset = false;
    const apiFetch = vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      const current = f.session.getSnapshot();
      const userId =
        current.status === 'authenticated' ? current.principal.userId : '';
      if (path.endsWith('/bootstrap'))
        return Response.json({
          userId,
          selectedTeamId: null,
          capabilities: { catalog: 2, teamsEnabled: true },
        });
      if (path.endsWith('/workspaces/list'))
        return userId === 'test-user' &&
          current.status === 'authenticated' &&
          current.principal.sessionId === 'test-session'
          ? oldList.promise
          : Response.json({
              json: {
                items: [
                  {
                    id: 'new-account-file',
                    location: { kind: 'draft', userId: 'b' },
                    name: 'New file',
                    createdBy: 'b',
                    updatedBy: 'b',
                    createdAt: 1,
                    updatedAt: 1,
                    trashedAt: null,
                    sortKey: 'a',
                    lastOpenedAt: null,
                    thumbnail: null,
                  },
                ],
                next: null,
              },
            });
      if (path.endsWith('/getManifest'))
        return Response.json({
          json: {
            workspaceId: 'shared-file',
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
        return waitOnOldAsset
          ? oldAsset.promise
          : Response.json({
              json: { bytesBase64: '/9j/2Q==', mimeType: 'image/jpeg' },
            });
      return new Response(null, { status: 404 });
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    clients.push(client);
    const policy = {
      networkMode: 'always' as const,
      retry: false,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
    };
    const runtimes = new WeakMap<
      WorkspaceCatalog,
      hosted.HostedCatalogRuntime
    >();
    const service = {
      createWorkspaceCatalog: async (signal?: AbortSignal) => {
        const opened = await hosted.openHostedWorkspaceCatalog({
          baseUrl: 'https://race.crystal.test',
          session: f.session,
          signal,
          fetch: apiFetch,
        });
        runtimes.set(opened.catalog, opened.runtime);
        return opened.catalog;
      },
      getHostedRuntime: (catalog: WorkspaceCatalog) => runtimes.get(catalog),
      queryOptions: policy,
      mutationOptions: policy,
    };
    const tree = (key: string, preview: boolean) => (
      <QueryClientProvider client={client}>
        <WorkspaceCatalogProvider key={key} service={service}>
          <RequireWorkspaceCatalog>
            <Cards />
          </RequireWorkspaceCatalog>
          <WorkspacePreviewRuntimeProvider
            service={{
              createRenderer: () => null,
              createSource: vi.fn(),
              queryOptions: policy,
              mutationOptions: policy,
            }}
          >
            <RequireWorkspacePreviewRuntime>
              {preview ? <Preview /> : null}
            </RequireWorkspacePreviewRuntime>
          </WorkspacePreviewRuntimeProvider>
        </WorkspaceCatalogProvider>
      </QueryClientProvider>
    );
    const view = render(tree('a', true));
    await waitFor(() =>
      expect(screen.getByTestId('preview').textContent).toBe(
        'blob:old-account',
      ),
    );
    waitOnOldAsset = true;
    void client.invalidateQueries({ queryKey: ['workspace-preview'] });
    await waitFor(() =>
      expect(
        apiFetch.mock.calls.filter(([request]) =>
          new URL(request.url).pathname.endsWith('/readAsset'),
        ).length,
      ).toBe(2),
    );
    await act(async () => {
      f.switchAccount('b', 'session-b');
      view.rerender(tree('b', false));
    });
    await waitFor(() =>
      expect(screen.getByTestId('cards').textContent).toBe('new-account-file'),
    );
    const revokedPreviewUrl = revoke.mock.calls.some(
      ([url]) => url === 'blob:old-account',
    );
    expect(revokedPreviewUrl).toBe(true);
    await act(async () => {
      oldList.resolve(
        Response.json({
          json: {
            items: [
              {
                id: 'old-account-file',
                location: { kind: 'draft', userId: 'test-user' },
                name: 'Old file',
                createdBy: 'test-user',
                updatedBy: 'test-user',
                createdAt: 1,
                updatedAt: 1,
                trashedAt: null,
                sortKey: 'a',
                lastOpenedAt: null,
                thumbnail: null,
              },
            ],
            next: null,
          },
        }),
      );
      oldAsset.resolve(
        Response.json({
          json: { bytesBase64: '/9j/2Q==', mimeType: 'image/jpeg' },
        }),
      );
    });
    const newAccountWorkspaceCards = screen.getByTestId('cards').textContent;
    expect(newAccountWorkspaceCards).not.toContain('old-account-file');
    expect(createUrl).toHaveBeenCalledTimes(1);
    await act(async () => {
      f.switchAccount('test-user', 'return-session');
      view.rerender(tree('a-return', false));
    });
    await waitFor(() =>
      expect(screen.getByTestId('cards').textContent).toBe('new-account-file'),
    );
    expect(createUrl).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});
