import { afterEach, expect, it, vi } from 'vitest';
import type { ResourceCatalogEvent } from '@repo/api-contracts';
import type { HostedCatalogEventListener } from '@repo/workspace/catalog';
import {
  createHostedCatalogApi,
  createHostedCatalogScope,
  createResourceLinkContext,
  type CommittedWorkspace,
} from '@/features/workspace-catalog';
import { watchFileRemoval } from '@/features/import-jobs/core/watchFileRemoval';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

const location = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function hostedFile(trashed: () => boolean | 'missing') {
  const requests: Request[] = [];
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      requests.push(request);
      const state = trashed();
      if (state === 'missing') return new Response(null, { status: 404 });
      return Response.json({
        json: {
          id: 'file',
          name: 'Imported',
          location,
          sortKey: 'a',
          createdBy: fakeUserId,
          updatedBy: fakeUserId,
          createdAt: 1,
          updatedAt: 1,
          trashedAt: state ? 2 : null,
          capabilities: { canView: true, canEdit: true },
        },
      });
    },
  });
  stops.push(() => scope.destroy());
  const listeners = new Set<HostedCatalogEventListener>();
  const committed = {
    runtime: {
      scope,
      version: 2 as const,
      api: createHostedCatalogApi(scope),
      links: createResourceLinkContext({ scope }),
      subscribeEvents: (listener: HostedCatalogEventListener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    origin: {
      endpoint: scope.endpoint,
      accountId: scope.userId,
      sessionId: scope.sessionId,
      resource: { kind: 'workspace' as const, id: 'file' },
      linkId: 'project-link',
    },
    phase: 'completion' as const,
  } satisfies CommittedWorkspace;
  const emit = (event: ResourceCatalogEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { committed, requests, emit };
}

it('looks a hosted file up only on an event about it, through its own link', async () => {
  let trashed = false;
  const { committed, requests, emit } = hostedFile(() => trashed);
  const fake = createFakeWorkspaceCatalog();
  const removed = vi.fn();
  stops.push(
    watchFileRemoval({
      workspaceId: 'file',
      catalog: fake.catalog,
      location,
      committed,
    })(removed),
  );

  emit({
    seq: 1,
    kind: 'changed',
    resource: { kind: 'workspace', id: 'another-file' },
  });
  await Promise.resolve();
  expect(requests).toHaveLength(0);
  expect(fake.catalog.subscribe).not.toHaveBeenCalled();

  trashed = true;
  emit({
    seq: 2,
    kind: 'changed',
    resource: { kind: 'workspace', id: 'file' },
  });
  await vi.waitFor(() => expect(removed).toHaveBeenCalledOnce());
  expect(requests).toHaveLength(1);
  expect(requests[0]!.headers.get('x-crystal-resource-link')).toBe(
    'project-link',
  );
});

it('ends a hosted file the server no longer has once its project changes', async () => {
  const { committed, emit } = hostedFile(() => 'missing');
  const removed = vi.fn();
  stops.push(
    watchFileRemoval({
      workspaceId: 'file',
      catalog: createFakeWorkspaceCatalog().catalog,
      location,
      committed,
    })(removed),
  );
  emit({
    seq: 1,
    kind: 'removed',
    resource: { kind: 'project', id: fakeProjectId },
  });
  await vi.waitFor(() => expect(removed).toHaveBeenCalledOnce());
});

it('ends a local file once the catalog lists it as trashed', async () => {
  const fake = createFakeWorkspaceCatalog();
  let changed!: () => void;
  vi.mocked(fake.catalog.subscribe).mockImplementation((listener) => {
    changed = listener;
    return () => {};
  });
  const removed = vi.fn();
  stops.push(
    watchFileRemoval({
      workspaceId: 'missing-file',
      catalog: fake.catalog,
      location,
    })(removed),
  );
  changed();
  await vi.waitFor(() => expect(removed).toHaveBeenCalledOnce());
});
