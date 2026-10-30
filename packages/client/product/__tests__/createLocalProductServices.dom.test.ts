import { afterEach, expect, it, vi } from 'vitest';
import { claimImportHandoff } from '@repo/workspace/operations';
import { createLocalProductServices } from '@/createLocalProductServices';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { createEditorResourceOrigin } from '@/features/editor/core/workspace/createEditorResourceOrigin';
import { createWorkspace } from '@/features/workspace-catalog';
import { signedInProductAuth } from './features/auth/_testProductRuntime';
import { hostedCreatedWorkspaceFixture } from './features/workspace-catalog/_hostedCreatedWorkspace';
import {
  fakeProjectId,
  fakeTeamId,
} from './features/workspace-catalog/_fakeCatalog';

const authentication = vi.hoisted(() => ({
  session: undefined as BrowserAuthSession | undefined,
}));
vi.mock('@/features/auth/authSession', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/features/auth/authSession')>();
  const current = () => {
    if (!authentication.session) throw new Error('No test account');
    return authentication.session;
  };
  return {
    ...original,
    browserAuthSession: {
      ...original.browserAuthSession,
      getSnapshot: () => current().getSnapshot(),
      subscribe: (listener: () => void) => current().subscribe(listener),
      getRequestAuthorization: () => current().getRequestAuthorization(),
    },
  };
});

afterEach(() => {
  authentication.session = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('registers a new file with the authenticated catalog before the default editor checks access', async () => {
  const session = signedInProductAuth().session;
  authentication.session = session;
  const location = {
    kind: 'project' as const,
    teamId: fakeTeamId,
    projectId: fakeProjectId,
  };
  const server = hostedCreatedWorkspaceFixture(session, location);
  const fetch = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === '/rpc/catalog/bootstrap')
        return Response.json({
          userId: 'test-user',
          selectedTeamId: null,
          capabilities: { catalog: 2, teamsEnabled: false },
        });
      return fetch(request);
    },
  );
  const services = createLocalProductServices();
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  const runtime = services.workspaceCatalog.getHostedRuntime?.(catalog);
  const id = `default-composition-${crypto.randomUUID()}`;
  let cacheKey: string | undefined;
  try {
    expect((await catalog.getLocalIdentity()).userId).toBe('test-user');
    expect(runtime?.version).toBe(2);
    if (!runtime)
      throw new Error('The authenticated catalog must own creation.');
    server.expectCreate(id);
    const workspace = await createWorkspace({
      catalog,
      location,
      hosted: {
        runtime,
        origin: runtime.links.capture({ kind: 'project', id: fakeProjectId }),
      },
      generateId: () => id,
    });
    const origin = createEditorResourceOrigin(
      services.auth.session,
      workspace.id,
    );
    cacheKey = origin.cacheKey;
    try {
      await expect(origin.readAccess()).resolves.toMatchObject({
        capabilities: { canView: true, canEdit: true },
      });
    } finally {
      origin.releaseOrigin();
    }
    expect(
      server.requests.some(
        (request) =>
          new URL(request.url).pathname === '/rpc/catalog/workspaces/create',
      ),
    ).toBe(true);
  } finally {
    claimImportHandoff(id, cacheKey);
    await catalog.destroy();
    server.destroy();
  }
});

it('reports an unavailable account catalog instead of creating unreachable device files', async () => {
  const session = signedInProductAuth().session;
  authentication.session = session;
  const server = hostedCreatedWorkspaceFixture(session, {
    kind: 'project',
    teamId: fakeTeamId,
    projectId: fakeProjectId,
  });
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
  try {
    const services = createLocalProductServices();
    await expect(
      services.workspaceCatalog.createWorkspaceCatalog(),
    ).rejects.toThrow('Hosted catalog request failed (503)');
  } finally {
    server.destroy();
  }
});

it('selects the authenticated legacy catalog when the server still advertises capability 1', async () => {
  const session = signedInProductAuth().session;
  authentication.session = session;
  const server = hostedCreatedWorkspaceFixture(session, {
    kind: 'project',
    teamId: fakeTeamId,
    projectId: fakeProjectId,
  });
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(new Request(input, init).url).pathname;
      if (path === '/rpc/catalog/bootstrap')
        return Response.json({
          capabilities: { catalog: 1, teamsEnabled: false },
          bootstrapIds: {
            userId: 'test-user',
            teamId: fakeTeamId,
            projectId: fakeProjectId,
            workspaceId: 'legacy-workspace',
          },
          teamAliases: [],
        });
      if (path === '/rpc/catalog/state' || path === '/rpc/catalog/update')
        return Response.json({ update: '' });
      return new Response(null, { status: 503 });
    },
  );
  const services = createLocalProductServices();
  try {
    const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
    try {
      expect((await catalog.getLocalIdentity()).userId).toBe('test-user');
      expect(
        services.workspaceCatalog.getHostedRuntime?.(catalog)?.version,
      ).toBe(1);
    } finally {
      await catalog.destroy();
    }
  } finally {
    server.destroy();
  }
});
