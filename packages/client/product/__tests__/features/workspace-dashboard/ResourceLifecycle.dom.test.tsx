import { NewWorkspaceButton } from '@/features/workspace-dashboard/shell/NewWorkspaceButton';
import { ProjectFileButton } from '@/features/workspace-dashboard/projects/CreateFileButton';
import type { DashboardRoute } from '@/navigation/routes';
import { File as NodeFile } from 'node:buffer';
import {
  WorkspaceDoc,
  workspaceDbName,
  type WorkspaceSummary,
  type WorkspaceId,
} from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { fakeUserId } from '../workspace-catalog/_fakeCatalog';
import { seededBundleBytes } from '../crystal-file/_crystalFixtures';
import { fakeDocuments } from '../import-jobs/_fakeDocuments';
import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { readPlainText } from '@repo/engine/nodes';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { claimDocumentHandoff } from '@/features/workspace-runtime/documentHandoff';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { hostedWorkspaceCacheKey } from '@/features/workspace-catalog/resourceLinkContext';
import { RouterProvider } from '@/navigation/RouterProvider';
import { webcrypto } from 'node:crypto';
import { transferableAbortController } from 'node:util';
import {
  cleanup,
  render,
  screen,
  waitFor,
  act,
  fireEvent,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState, type ReactNode } from 'react';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { FullProductAccess } from '../product-access/_fullProductAccess';
import { createFakeWorkspaceCatalog } from '../workspace-catalog/_fakeCatalog';
import { chooseOption } from '../../_helpers/chooseOption';
beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.stubGlobal('crypto', webcrypto);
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
expect.extend({
  toBeVisible(received: unknown) {
    let pass = received instanceof HTMLElement && received.isConnected;
    if (received instanceof HTMLElement)
      for (
        let node: HTMLElement | null = received;
        node;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        if (
          node.hidden ||
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          style.opacity === '0'
        )
          pass = false;
      }
    return {
      pass,
      message: () => `expected element ${pass ? 'not ' : ''}to be visible`,
    };
  },
});
const clients: QueryClient[] = [];
const scopes: ReturnType<typeof createHostedCatalogScope>[] = [];
let sourceBundle: Uint8Array | undefined;

async function workspaceBundle() {
  const bytes = sourceBundle ?? (await seededBundleBytes());
  sourceBundle = bytes;
  return bytes.slice();
}

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  scopes.splice(0).forEach((s) => s.destroy());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const capabilities = {
  canView: true,
  canEdit: true,
  canTransfer: true,
  canTrash: true,
  canRestore: true,
  canManageAccess: true,
  canCreateChild: true,
  canExport: true,
};
function fixture(
  children: ReactNode,
  mutationRetry: number | false = false,
  version: 'local' | 1 | 2 = 2,
  documentsForScope: (
    scope: ReturnType<typeof createHostedCatalogScope>,
  ) => WorkspaceDocumentService = () => fakeDocuments,
) {
  const fake = createFakeWorkspaceCatalog();
  const requests: Request[] = [];
  const calls: { path: string; input: Record<string, unknown> }[] = [];
  const handlers = new Map<
    string,
    (input: Record<string, unknown>) => unknown
  >();
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      const req = new Request(request);
      requests.push(req.clone());
      const path = new URL(req.url).pathname.replace('/rpc/', '');
      const { json: input }: { json: Record<string, unknown> } =
        await req.json();
      calls.push({ path, input });
      const handler = handlers.get(path);
      if (!handler) throw new Error(`Unexpected ${path}`);
      const value = await handler(input);
      return value instanceof Response ? value : Response.json({ json: value });
    },
  });
  scopes.push(scope);
  const hosted = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, retryDelay: 0 },
    },
  });
  clients.push(client);
  const value = {
    catalog: fake.catalog,
    identity: fake.identity,
    hosted: version === 'local' ? undefined : { ...hosted, version },
    queryOptions: {
      retry: false as const,
      staleTime: Infinity,
      networkMode: 'always' as const,
      refetchOnWindowFocus: false,
    },
    mutationOptions: { retry: mutationRetry, networkMode: 'always' as const },
  };
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceCatalogContext value={{ status: 'ready', value }}>
        <WorkspaceDocumentsProvider service={documentsForScope(scope)}>
          {children}
        </WorkspaceDocumentsProvider>
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
  return {
    view,
    requests,
    calls,
    handlers,
    scope,
    client,
    hosted,
    user: userEvent.setup(),
    fake,
  };
}

async function transferFixture() {
  const { TransferResourceDialog } =
    await import('@/features/workspace-dashboard/resource-transfer/TransferResourceDialog');
  const close = vi.fn();
  const done = vi.fn();
  const f = fixture(
    <TransferResourceDialog
      resource={{ kind: 'workspace', id: 'file' }}
      onClose={close}
      onTransferred={done}
    />,
  );
  const source = {
    id: 'file',
    name: 'Design',
    location: { kind: 'draft', userId: 'user' },
    capabilities,
  };
  f.handlers.set('catalog/workspaces/get', () => source);
  f.handlers.set('teams/list', () => [
    { id: 'team', name: 'Design team', role: 'owner', capabilities },
  ]);
  f.handlers.set('catalog/projects/list', () => ({
    items: [
      { id: 'project', teamId: 'team', name: 'Design project', capabilities },
      {
        id: 'denied',
        name: 'Read only',
        capabilities: { ...capabilities, canCreateChild: false },
      },
    ],
    next: null,
  }));
  const preview = {
    resource: { kind: 'workspace', id: 'file' },
    from: { kind: 'draft', userId: 'user' },
    to: { kind: 'project', projectId: 'project' },
    keptGrants: [],
    lostSources: [],
    newAdminTeamId: 'team',
    authorizationVersion: 'v1',
  };
  f.handlers.set('catalog/transfers/preview', () => preview);
  f.handlers.set('catalog/transfers/commit', () => ({ id: 'file' }));
  await screen.findByRole('combobox', { name: 'Destination' });
  return { ...f, source, preview, close, done };
}
it('shows gained and lost access, then requires explicit confirmation of a refreshed transfer version', async () => {
  const f = await transferFixture();
  f.handlers.set('catalog/transfers/preview', () => ({
    ...f.preview,
    lostSources: [
      {
        kind: 'owner',
        resource: { kind: 'workspace', id: 'file' },
        level: 'edit',
      },
    ],
  }));
  let commits = 0;
  f.handlers.set('catalog/transfers/commit', () => {
    commits++;
    if (commits === 1) {
      f.preview.authorizationVersion = 'v2';
      return Response.json(
        { json: { code: 'CONFLICT', status: 409, message: 'changed' } },
        { status: 409 },
      );
    }
    return { id: 'file' };
  });
  await f.user.click(screen.getByRole('combobox', { name: 'Destination' }));
  await screen.findByRole('option', { name: 'Personal Drafts' });
  expect(screen.queryByRole('option', { name: /Read only/ })).toBeNull();
  await f.user.click(
    screen.getByRole('option', { name: 'Design team / Design project' }),
  );
  await f.user.click(screen.getByRole('button', { name: 'Preview transfer' }));
  expect(
    await screen.findByText('Team administrators will gain access'),
  ).toBeVisible();
  expect(screen.getByText(/Personal ownership.*will be removed/)).toBeVisible();
  await f.user.click(screen.getByRole('button', { name: 'Confirm transfer' }));
  await screen.findByText(/Review the refreshed preview/);
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'Confirm transfer',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  expect(commits).toBe(1);
  expect(f.done).not.toHaveBeenCalled();
  await f.user.click(screen.getByRole('button', { name: 'Confirm transfer' }));
  await waitFor(() => expect(f.done).toHaveBeenCalledOnce());
  expect(
    f.calls
      .filter((c) => c.path === 'catalog/transfers/commit')
      .map((c) => c.input.expectedVersion),
  ).toEqual(['v1', 'v2']);
});
it('remote resource invalidation removes transfer controls after capability revocation', async () => {
  const f = await transferFixture();
  f.source.capabilities = { ...capabilities, canTransfer: false };
  await act(async () => {
    await f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
  });
  await screen.findByText(
    'You do not have permission to transfer this resource.',
  );
  expect(screen.queryByRole('button', { name: 'Confirm transfer' })).toBeNull();
  expect(f.calls.some((c) => c.path === 'catalog/transfers/commit')).toBe(
    false,
  );
});
it('retired pending previews cannot show old access or invoke completion', async () => {
  const f = await transferFixture();
  let resolve!: (value: unknown) => void;
  f.handlers.set(
    'catalog/transfers/preview',
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await chooseOption(
    f.user,
    screen.getByRole('combobox', { name: 'Destination' }),
    'Design team / Design project',
  );
  await f.user.click(screen.getByRole('button', { name: 'Preview transfer' }));
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  act(() => f.scope.destroy());
  await act(async () => resolve(f.preview));
  expect(screen.queryByText('Team administrators will gain access')).toBeNull();
  expect(f.done).not.toHaveBeenCalled();
});
it('reports a late restore refusal and restores only the separately authorized file', async () => {
  const { ResourceTrashPage } =
    await import('@/features/workspace-dashboard/trash/ResourceTrashPage');
  const f = fixture(<ResourceTrashPage scope={{ teamId: 'team' }} />);
  const retained = {
    resource: { kind: 'workspace', id: 'late-file' },
    name: 'Retained file',
    trashedAt: 1,
    expiresAt: 2000000000000,
    capabilities,
  };
  const restorable = {
    ...retained,
    resource: { kind: 'workspace', id: 'file' },
    name: 'Deleted file',
  };
  let restored = false;
  f.handlers.set('catalog/trash/list', () => ({
    items: restored ? [retained] : [retained, restorable],
    next: null,
  }));
  f.handlers.set('catalog/trash/restore', ({ resource }) => {
    if ((resource as { id: string }).id === 'late-file')
      return Response.json(
        {
          code: 'RESOURCE_TRASH_EXPIRED',
          message: 'Expired',
          status: 409,
          defined: false,
        },
        { status: 409 },
      );
    restored = true;
    return { ok: true };
  });
  const restore = async (label: string) => {
    const row = (await screen.findByText(label)).closest('li');
    if (!row) throw new Error(`Missing trash row for ${label}`);
    const button = within(row).getByRole<HTMLButtonElement>('button', {
      name: 'Restore file',
    });
    await waitFor(() => expect(button.disabled).toBe(false));
    await f.user.click(button);
  };
  await restore('Retained file');
  expect((await screen.findByRole('alert')).textContent).toContain(
    'access or recovery window may have changed',
  );
  expect(screen.getByText('Retained file')).toBeVisible();
  expect(screen.getByText('Deleted file')).toBeVisible();

  await restore('Deleted file');
  await waitFor(() => expect(screen.queryByText('Deleted file')).toBeNull());
  expect(screen.getByText('Retained file')).toBeVisible();
  // The actual restore action must not retry the denied file or issue access writes.
  expect(f.calls.filter((c) => c.path !== 'catalog/trash/list')).toEqual([
    { path: 'catalog/trash/restore', input: { resource: retained.resource } },
    { path: 'catalog/trash/restore', input: { resource: restorable.resource } },
  ]);
});
it('trash recovery is capability-gated for teams, projects and files and retains exact expiry', async () => {
  const { ResourceTrashPage } =
    await import('@/features/workspace-dashboard/trash/ResourceTrashPage');
  const f = fixture(<ResourceTrashPage scope={{ teamId: 'team' }} />);
  f.handlers.set('catalog/trash/list', () => ({
    items: ['team', 'project', 'workspace'].map((kind) => ({
      resource: { kind, id: kind },
      name: kind,
      expiresAt: 2000000000000,
      trashedAt: 1,
      capabilities: { ...capabilities, canRestore: kind === 'project' },
    })),
    next: null,
  }));
  await screen.findByRole('button', { name: 'Restore project' });
  expect(screen.queryByRole('button', { name: 'Restore team' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Restore file' })).toBeNull();
  expect(document.querySelector('time')?.dateTime).toBe(
    new Date(2000000000000).toISOString(),
  );
  expect(f.calls[0]?.input.scope).toEqual({ kind: 'team', teamId: 'team' });
});
it('project settings submit description, policy and generated position with metadata authority', async () => {
  const { ProjectSettingsDialog } =
    await import('@/features/workspace-dashboard/projects/ProjectSettingsDialog');
  const close = vi.fn();
  const f = fixture(
    <RouterProvider>
      <ProjectSettingsDialog projectId='project' onClose={close} />
    </RouterProvider>,
  );
  const record = {
    id: 'project',
    name: 'Project',
    description: '',
    teamId: f.fake.team.id,
    sortKey: 'a1',
    teamAccess: 'inherit',
    revision: 1,
    capabilities,
  };
  f.handlers.set('catalog/projects/get', () => record);
  f.fake.catalog.listProjects = vi.fn(async () =>
    [
      { id: 'before', name: 'Before', sortKey: 'a0' },
      { id: 'after', name: 'After', sortKey: 'a2' },
    ].map((p) => ({
      ...p,
      id: p.id as import('@repo/workspace').ProjectId,
      teamId: f.fake.team.id,
      createdBy: f.fake.identity.userId,
      updatedBy: f.fake.identity.userId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    })),
  );
  f.handlers.set('catalog/projects/update', () => ({ ...record, revision: 2 }));
  const description = await screen.findByRole('textbox', {
    name: 'Description',
  });
  // The dialog moves its initial focus a frame after opening
  // (`FloatingFocusManager`). Typing before that frame lands has the
  // keystrokes pulled onto Close mid-way, so wait for the focus to settle.
  await waitFor(() =>
    expect(
      screen
        .getByRole('dialog', { name: 'Project settings' })
        .contains(document.activeElement),
    ).toBe(true),
  );
  await f.user.type(description, 'A product project');
  await chooseOption(
    f.user,
    await screen.findByRole('combobox', { name: 'Project position' }),
    'After Before',
  );
  expect(screen.queryByRole('textbox', { name: 'Sort order' })).toBeNull();
  await chooseOption(
    f.user,
    screen.getByRole('combobox', { name: 'Team default access' }),
    'Invited only',
  );
  await f.user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(
    f.calls.find((c) => c.path === 'catalog/projects/update')?.input,
  ).toEqual({
    projectId: 'project',
    name: 'Project',
    description: 'A product project',
    sortKey: expect.any(String),
    teamAccess: 'invited-only',
  });
  const generated = f.calls.find((c) => c.path === 'catalog/projects/update')
    ?.input.sortKey;
  expect(typeof generated).toBe('string');
  if (typeof generated !== 'string')
    throw new Error('Project update must include its generated position key');
  expect(generated > 'a0').toBe(true);
  expect(generated < 'a2').toBe(true);
  expect(f.fake.catalog.listProjects).toHaveBeenCalledWith(f.fake.team.id);
});

it('shared collection discovers empty projects without requesting a Team directory and removes revoked or retired results', async () => {
  const { PersonalCollectionPage } =
    await import('@/features/workspace-dashboard/personal/PersonalCollectionPage');
  const f = fixture(
    <RouterProvider>
      <PersonalCollectionPage kind='shared-with-me' />
    </RouterProvider>,
  );
  let rows = [
    {
      id: 'empty',
      teamId: 'secret-team',
      name: 'Empty shared project',
      capabilities,
    },
  ];
  f.handlers.set('catalog/projects/list', () => ({ items: rows, next: null }));
  await screen.findByRole('button', { name: 'Empty shared project' });
  expect(f.calls.map((c) => c.path)).toEqual(['catalog/projects/list']);
  expect(f.calls[0]?.input).toEqual({
    kind: 'shared-with-me',
    page: { after: null, limit: 100 },
  });
  expect(screen.queryByText('secret-team')).toBeNull();
  rows = [];
  await act(async () => {
    await f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
  });
  await screen.findByText(
    'Projects and files shared directly with you will appear here.',
  );
  let resolve!: (value: unknown) => void;
  f.handlers.set(
    'catalog/projects/list',
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  act(() => {
    void f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
  });
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  act(() => f.scope.destroy());
  await act(async () =>
    resolve({
      items: [{ id: 'late', name: 'Old account project', capabilities }],
      next: null,
    }),
  );
  expect(screen.queryByText('Old account project')).toBeNull();
  await screen.findByText('This collection is unavailable for this session.');
});
it('transfer merges shared empty projects with member projects once and labels guests only by accessible project name', async () => {
  const { TransferResourceDialog } =
    await import('@/features/workspace-dashboard/resource-transfer/TransferResourceDialog');
  const f = fixture(
    <TransferResourceDialog
      resource={{ kind: 'workspace', id: 'file' }}
      onClose={() => {}}
      onTransferred={() => {}}
    />,
  );
  f.handlers.set('catalog/workspaces/get', () => ({
    id: 'file',
    name: 'Design',
    location: { kind: 'draft', userId: 'user' },
    capabilities,
  }));
  f.handlers.set('teams/list', () => [
    { id: 'team', name: 'Design team', role: 'owner', capabilities },
  ]);
  const member = {
    id: 'member',
    teamId: 'team',
    name: 'Member project',
    capabilities,
  };
  f.handlers.set('catalog/projects/list', (input) => ({
    items:
      'kind' in input
        ? [
            member,
            {
              id: 'empty',
              teamId: 'secret-team',
              name: 'Guest empty project',
              capabilities,
            },
            {
              id: 'view',
              teamId: 'secret-team',
              name: 'Read only project',
              capabilities: { ...capabilities, canCreateChild: false },
            },
          ]
        : [member],
    next: null,
  }));
  f.handlers.set('catalog/transfers/preview', () => ({
    resource: { kind: 'workspace', id: 'file' },
    from: { kind: 'draft', userId: 'user' },
    to: { kind: 'project', projectId: 'empty' },
    keptGrants: [],
    lostSources: [],
    newAdminTeamId: 'secret-team',
    authorizationVersion: 'shared-v1',
  }));
  f.handlers.set('catalog/transfers/commit', () => ({ id: 'file' }));
  await f.user.click(
    await screen.findByRole('combobox', { name: 'Destination' }),
  );
  expect(
    await screen.findAllByRole('option', {
      name: 'Design team / Member project',
    }),
  ).toHaveLength(1);
  expect(
    screen.queryByRole('option', { name: 'Read only project' }),
  ).toBeNull();
  await f.user.click(
    screen.getByRole('option', { name: 'Guest empty project' }),
  );
  expect(screen.queryByText(/secret-team/)).toBeNull();
  await f.user.click(screen.getByRole('button', { name: 'Preview transfer' }));
  await screen.findByText('Team administrators will gain access');
  await f.user.click(screen.getByRole('button', { name: 'Confirm transfer' }));
  await waitFor(() =>
    expect(
      f.calls.find((c) => c.path === 'catalog/transfers/commit')?.input
        .destination,
    ).toEqual({ kind: 'project', projectId: 'empty' }),
  );
  expect(
    f.calls
      .filter((c) => c.path === 'catalog/projects/list')
      .every((c) => c.input.teamId !== 'secret-team'),
  ).toBe(true);
});

async function duplicateFixture() {
  vi.stubGlobal('File', NodeFile);
  const reader =
    await import('@/features/workspace-dashboard/workspace-actions/hooks/readHostedWorkspace');
  const bytes = await workspaceBundle();
  let release!: (value: { bytes: Uint8Array; name: string }) => void;
  const read = vi.spyOn(reader, 'readHostedWorkspace').mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const { WorkspaceActionsMenu } =
    await import('@/features/workspace-dashboard/workspace-actions/WorkspaceActionsMenu');
  const workspace: WorkspaceSummary = {
    id: 'duplicate-source' as WorkspaceId,
    name: 'Source',
    location: { kind: 'draft', userId: fakeUserId },
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: null,
    thumbnail: null,
  };
  const f = fixture(
    <RouterProvider>
      <WorkspaceActionsMenu workspace={workspace} surface={{ kind: 'drafts' }}>
        <div>Source card</div>
      </WorkspaceActionsMenu>
    </RouterProvider>,
  );
  let canExport = true;
  const child = { ...workspace, id: 'server-copy', capabilities };
  f.handlers.set('catalog/workspaces/get', (input) =>
    input.workspaceId === 'server-copy'
      ? child
      : { ...workspace, capabilities: { ...capabilities, canExport } },
  );
  f.handlers.set('catalog/workspaces/create', () => child);
  f.hosted.links.remember(
    'https://app.test/workspace/duplicate-source?linkId=original-source',
  );
  await f.user.click(
    await screen.findByRole('button', { name: 'Actions for Source' }),
  );
  await f.user.click(await screen.findByText('Duplicate to Drafts'));
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  return {
    ...f,
    metadata: child,
    read,
    bytes,
    release: () => release({ bytes, name: 'Source' }),
    revoke: () => {
      canExport = false;
    },
  };
}
it('actual duplicate menu freezes source acquisition and creates the actual returned Draft child in its private cache', async () => {
  const f = await duplicateFixture();
  expect(f.calls.some((c) => c.path === 'catalog/workspaces/create')).toBe(
    false,
  );
  f.hosted.links.remember(
    'https://app.test/workspace/duplicate-source?linkId=replacement',
  );
  await act(async () => f.release());
  await waitFor(() =>
    expect(window.location.pathname).toBe('/editor/server-copy'),
  );
  const created = f.calls.find((c) => c.path === 'catalog/workspaces/create');
  expect(created?.input.location).toEqual({ kind: 'draft' });
  expect(f.fake.catalog.createWorkspace).not.toHaveBeenCalled();
  const postRead = f.requests.filter(
    (req) => new URL(req.url).pathname === '/rpc/catalog/workspaces/get',
  );
  expect(
    postRead
      .slice(1)
      .filter(
        (req) =>
          req.headers.get('x-crystal-resource-link') === 'original-source',
      ),
  ).toHaveLength(3);
  const origin = f.hosted.links.capture({
    kind: 'workspace',
    id: 'server-copy',
  });
  const cacheKey = hostedWorkspaceCacheKey(origin);
  const doc = await WorkspaceDoc.open({ workspaceId: 'server-copy', cacheKey });
  claimImportHandoff('server-copy', cacheKey);
  try {
    expect(doc.getPages()).not.toHaveLength(0);
    expect(
      (await indexedDB.databases()).some(
        (db) => db.name === workspaceDbName('server-copy'),
      ),
    ).toBe(false);
  } finally {
    await doc.destroy();
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(
        workspaceDbName('server-copy', cacheKey),
      );
      request.onsuccess = () => resolve();
    });
  }
});
it('actual duplicate menu rejects revoked source rights after delayed source hydration', async () => {
  const f = await duplicateFixture();
  f.revoke();
  await act(async () => f.release());
  await waitFor(() =>
    expect(
      f.calls.filter((c) => c.path === 'catalog/workspaces/get').length,
    ).toBeGreaterThan(1),
  );
  expect(f.calls.some((c) => c.path === 'catalog/workspaces/create')).toBe(
    false,
  );
});
it('actual duplicate menu ignores a delayed result from a retired account', async () => {
  const f = await duplicateFixture();
  const path = window.location.pathname;
  act(() => f.scope.destroy());
  await act(async () => f.release());
  expect(f.calls.some((c) => c.path === 'catalog/workspaces/create')).toBe(
    false,
  );
  expect(window.location.pathname).toBe(path);
});

it('personal creation keeps a newer navigation intent after the server returns its actual child', async () => {
  const f = fixture(
    <RouterProvider>
      <NewWorkspaceButton route={{ screen: 'drafts' }} />
    </RouterProvider>,
  );
  let resolve!: (value: unknown) => void;
  f.handlers.set(
    'catalog/workspaces/create',
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const metadata = {
    id: 'late-personal',
    name: 'Untitled',
    location: { kind: 'draft', userId: fakeUserId },
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    capabilities,
  };
  f.handlers.set('catalog/workspaces/get', () => metadata);
  await f.user.click(await screen.findByRole('button', { name: 'New file' }));
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  act(() => {
    window.history.pushState(null, '', '/shared');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await act(async () => resolve(metadata));
  await waitFor(() =>
    expect(
      f.calls.filter((c) => c.path === 'catalog/workspaces/get').length,
    ).toBeGreaterThan(2),
  );
  expect(window.location.pathname).toBe('/shared');
  claimImportHandoff(
    'late-personal',
    hostedWorkspaceCacheKey(
      f.hosted.links.capture({ kind: 'workspace', id: 'late-personal' }),
    ),
  );
});
it('hosted project creation stays disabled during refetch and after current permission lookup fails', async () => {
  const f = fixture(
    <RouterProvider>
      <ProjectCreationControl
        route={{
          screen: 'project',
          projectId: 'project' as import('@repo/workspace').ProjectId,
        }}
      />
    </RouterProvider>,
  );
  f.handlers.set('catalog/projects/get', () => ({
    id: 'project',
    teamId: 'team',
    name: 'Project',
    capabilities,
  }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'New file',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  let resolve!: (value: unknown) => void;
  f.handlers.set(
    'catalog/projects/get',
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  act(() => {
    void f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
  });
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  expect(
    (screen.getByRole('button', { name: 'New file' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await act(async () =>
    resolve(
      Response.json(
        { json: { code: 'FORBIDDEN', status: 403, message: 'revoked' } },
        { status: 403 },
      ),
    ),
  );
  expect(
    (screen.getByRole('button', { name: 'New file' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(f.calls.some((c) => c.path === 'catalog/workspaces/create')).toBe(
    false,
  );
});

it.each([
  'matching',
  'wrong-id',
  'wrong-location',
  'no-view',
  'retired',
] as const)(
  'known project lookup freezes target link separately through actual preview and %s commit receipt without enumerating its Team',
  async (receipt) => {
    const { TransferResourceDialog } =
      await import('@/features/workspace-dashboard/resource-transfer/TransferResourceDialog');
    const done = vi.fn();
    const f = fixture(
      <TransferResourceDialog
        resource={{ kind: 'workspace', id: 'file' }}
        onClose={() => {}}
        onTransferred={done}
      />,
    );
    f.handlers.set('catalog/workspaces/get', () => ({
      id: 'file',
      name: 'File',
      location: { kind: 'draft', userId: fakeUserId },
      capabilities,
    }));
    f.handlers.set('teams/list', () => []);
    f.handlers.set('catalog/projects/list', () => ({ items: [], next: null }));
    let release!: (value: unknown) => void;
    const project = {
      id: 'known',
      teamId: 'hidden-team',
      name: 'Linked destination',
      capabilities,
    };
    let pending = true;
    f.handlers.set('catalog/projects/get', () =>
      pending
        ? new Promise((resolve) => {
            release = resolve;
          })
        : project,
    );
    f.handlers.set('catalog/transfers/preview', () => ({
      resource: { kind: 'workspace', id: 'file' },
      from: { kind: 'draft', userId: fakeUserId },
      to: { kind: 'project', projectId: 'known' },
      keptGrants: [],
      lostSources: [],
      newAdminTeamId: 'hidden-team',
      authorizationVersion: 'target-v1',
    }));
    const retainedSource = f.hosted.links.capture({
      kind: 'workspace',
      id: 'file',
    });
    const movedRecord = {
      id: receipt === 'wrong-id' ? 'unrelated' : 'file',
      name: 'File',
      location: {
        kind: 'project',
        projectId: receipt === 'wrong-location' ? 'unrelated' : 'known',
        teamId: 'hidden-team',
      },
      capabilities: {
        ...capabilities,
        canTransfer: false,
        canView: receipt !== 'no-view',
      },
    };
    let finishCommit!: (value: unknown) => void;
    f.handlers.set('catalog/transfers/commit', () => {
      f.handlers.set('catalog/workspaces/get', () => movedRecord);
      return receipt === 'retired'
        ? new Promise((resolve) => {
            finishCommit = resolve;
          })
        : movedRecord;
    });
    const destinationInput = await screen.findByRole('textbox', {
      name: 'Known project URL or ID',
    });
    fireEvent.change(destinationInput, {
      target: {
        value: 'https://app.test/project/known?linkId=acquired-target',
      },
    });
    await f.user.click(screen.getByRole('button', { name: 'Look up project' }));
    await waitFor(() => expect(release).toBeTypeOf('function'));
    f.hosted.links.remember(
      'https://app.test/project/known?linkId=replacement',
    );
    pending = false;
    await act(async () => release(project));
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Destination' }).textContent,
      ).toBe('Linked destination'),
    );
    expect(screen.queryByText(/hidden-team/)).toBeNull();
    await f.user.click(
      screen.getByRole('button', { name: 'Preview transfer' }),
    );
    await screen.findByText('Team administrators will gain access');
    await f.user.click(
      screen.getByRole('button', { name: 'Confirm transfer' }),
    );
    await waitFor(() =>
      expect(f.calls.some((c) => c.path === 'catalog/transfers/commit')).toBe(
        true,
      ),
    );
    if (receipt === 'retired') {
      await waitFor(() => expect(finishCommit).toBeTypeOf('function'));
      act(() => f.scope.destroy());
      await act(async () => finishCommit(movedRecord));
      const nextScope = createHostedCatalogScope({
        baseUrl: 'https://api.test',
        session: signedInProductAuth().session,
        fetch: async () => Response.json({ json: {} }),
      });
      scopes.push(nextScope);
      expect(
        createResourceLinkContext({ scope: nextScope }).capture({
          kind: 'workspace',
          id: 'file',
        }).linkId,
      ).toBeUndefined();
      expect(done).not.toHaveBeenCalled();
      return;
    }
    if (receipt !== 'matching') {
      if (receipt === 'no-view')
        await waitFor(() => expect(done).toHaveBeenCalledOnce());
      else
        await screen.findByText(
          'You do not have permission to transfer this resource.',
        );
      expect(
        f.hosted.links.capture({ kind: 'workspace', id: 'file' }).linkId,
      ).toBeUndefined();
      if (receipt !== 'no-view') expect(done).not.toHaveBeenCalled();
      return;
    }
    await waitFor(() =>
      expect(
        f.hosted.links.capture({ kind: 'workspace', id: 'file' }).linkId,
      ).toBe('acquired-target'),
    );
    const reopened = f.hosted.links.capture({ kind: 'workspace', id: 'file' });
    expect(retainedSource.linkId).toBeUndefined();
    expect(hostedWorkspaceCacheKey(reopened)).not.toBe(
      hostedWorkspaceCacheKey(retainedSource),
    );
    const next = await createHostedCatalogApi(
      f.scope,
      reopened,
    ).catalog.workspaces.get({ workspaceId: 'file' });
    expect(next.location).toEqual(movedRecord.location);
    expect(f.requests.at(-1)?.headers.get('x-crystal-resource-link')).toBe(
      'acquired-target',
    );
    const transfers = f.requests.filter((request) =>
      new URL(request.url).pathname.includes('/transfers/'),
    );
    expect(transfers.length).toBeGreaterThanOrEqual(2);
    expect(
      transfers.every(
        (request) =>
          request.headers.get('x-crystal-transfer-destination-link') ===
          'acquired-target',
      ),
    ).toBe(true);
    expect(
      f.calls
        .filter((c) => c.path === 'catalog/projects/list')
        .every((c) => c.input.kind === 'shared-with-me'),
    ).toBe(true);
  },
);
it('late known-project results cannot restore transfer options after session retirement', async () => {
  const { TransferResourceDialog } =
    await import('@/features/workspace-dashboard/resource-transfer/TransferResourceDialog');
  const f = fixture(
    <TransferResourceDialog
      resource={{ kind: 'workspace', id: 'file' }}
      onClose={() => {}}
      onTransferred={() => {}}
    />,
  );
  f.handlers.set('catalog/workspaces/get', () => ({
    id: 'file',
    name: 'File',
    capabilities,
  }));
  f.handlers.set('teams/list', () => []);
  f.handlers.set('catalog/projects/list', () => ({ items: [], next: null }));
  let release!: (value: unknown) => void;
  f.handlers.set(
    'catalog/projects/get',
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  fireEvent.change(
    await screen.findByRole('textbox', { name: 'Known project URL or ID' }),
    { target: { value: 'known' } },
  );
  await f.user.click(screen.getByRole('button', { name: 'Look up project' }));
  await waitFor(() => expect(release).toBeTypeOf('function'));
  act(() => f.scope.destroy());
  await act(async () =>
    release({ id: 'known', name: 'Late destination', capabilities }),
  );
  expect(screen.queryByText('Late destination')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirm transfer' })).toBeNull();
});

it.each(['unchanged', 'same-parent revision', 'link retirement'] as const)(
  'actual hosted project import captures its parent before the file picker completes and opens only the server-returned child: %s',
  async (ending) => {
    const childId = `picker-child-${ending.replaceAll(' ', '-')}`;
    vi.stubGlobal('File', NodeFile);
    const { pickFiles } = await import('../../_setup/clientHost');
    const { ProjectPage } =
      await import('@/features/workspace-dashboard/projects/ProjectPage');
    const { DashboardBarActions } =
      await import('@/features/workspace-dashboard');
    let release!: (value: Awaited<ReturnType<typeof pickFiles>>) => void;
    pickFiles.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    let revision = 1;
    function Parent() {
      const [link, setLink] = useState('parent-initial');
      return (
        <>
          <button onClick={() => setLink('another-parent-link')}>
            Change acquired link
          </button>
          {/* The project's importers are in the dashboard bar's Import menu. */}
          <DashboardBarActions
            route={{
              screen: 'project',
              projectId: 'project' as import('@repo/workspace').ProjectId,
              linkId: link,
            }}
          />
          <ProjectPage
            projectId={'project' as import('@repo/workspace').ProjectId}
            linkId={link}
          />
        </>
      );
    }
    const openImports = async () =>
      f.user.click(
        await screen.findByRole('button', { name: /^Import into / }),
      );
    const f = fixture(
      <RouterProvider>
        <Parent />
      </RouterProvider>,
    );
    f.handlers.set('catalog/projects/get', () => ({
      id: 'project',
      teamId: 'team',
      name: 'Hosted project',
      revision,
      capabilities,
    }));
    const metadata = {
      id: childId,
      name: 'Imported',
      location: { kind: 'project', teamId: 'team', projectId: 'project' },
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      sortKey: 'a',
      capabilities,
    };
    f.handlers.set('catalog/workspaces/create', () => metadata);
    f.handlers.set('catalog/workspaces/get', () => metadata);
    await openImports();
    await f.user.click(
      await screen.findByRole('button', { name: 'Import .crystal' }),
    );
    await waitFor(() => expect(release).toBeTypeOf('function'));
    f.hosted.links.remember(
      'https://app.test/project/project?linkId=parent-replacement',
    );
    if (ending === 'same-parent revision') {
      revision = 2;
      await act(async () => {
        await f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
      });
    }
    if (ending === 'link retirement')
      await f.user.click(
        screen.getByRole('button', { name: 'Change acquired link' }),
      );
    const file = new NodeFile([await workspaceBundle()], 'Imported.crystal');
    await act(async () =>
      release({
        status: 'selected',
        files: [
          { name: file.name, toFile: async () => file as unknown as File },
        ],
      }),
    );
    if (ending === 'link retirement') {
      // A new link starts the menu's importers afresh, closed.
      await openImports();
      await screen.findByRole('button', { name: 'Import .crystal' });
      expect(
        f.calls.some((call) => call.path === 'catalog/workspaces/create'),
      ).toBe(false);
      expect(window.location.pathname).toBe('/');
      return;
    }
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/editor/${childId}`),
    );
    const request = f.requests.find((request) =>
      new URL(request.url).pathname.endsWith('/workspaces/create'),
    );
    expect(request?.headers.get('x-crystal-resource-link')).toBe(
      'parent-initial',
    );
    expect(
      f.calls.find((c) => c.path === 'catalog/workspaces/create')?.input
        .location,
    ).toEqual({ kind: 'project', projectId: 'project' });
    claimImportHandoff(
      childId,
      hostedWorkspaceCacheKey({
        ...f.hosted.links.capture({ kind: 'workspace', id: childId }),
        linkId: 'parent-initial',
      }),
    );
  },
);

it('duplicate completion rechecks source after target creation and rejects late source revocation before navigation', async () => {
  const f = await duplicateFixture();
  let finish!: (value: unknown) => void;
  f.handlers.set(
    'catalog/workspaces/create',
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => f.release());
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  f.revoke();
  await act(async () => finish(f.metadata));
  await waitFor(() =>
    expect(
      f.calls.filter(
        (c) =>
          c.path === 'catalog/workspaces/get' &&
          c.input.workspaceId === 'duplicate-source',
      ),
    ).toHaveLength(4),
  );
  expect(window.location.pathname).toBe('/');
  expect(
    await screen.findByText('File created, but setup did not finish.'),
  ).toBeVisible();
  expect(screen.getByText('server-copy')).toBeVisible();
  expect(screen.getByText(/Stopped during finishing setup/)).toBeVisible();
  await f.user.click(screen.getByRole('button', { name: 'Open created file' }));
  await waitFor(() =>
    expect(window.location.pathname).toBe('/editor/server-copy'),
  );
  expect(
    f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
  ).toHaveLength(1);
});

it('I1 duplicate reports the committed child after local open fails and recovery never creates another file', async () => {
  const f = await duplicateFixture();
  vi.spyOn(WorkspaceDoc, 'open').mockRejectedValueOnce(
    new Error('disk unavailable'),
  );
  await act(async () => f.release());
  expect(
    await screen.findByText('File created, but setup did not finish.'),
  ).toBeVisible();
  expect(screen.getByText('server-copy')).toBeVisible();
  expect(
    f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
  ).toHaveLength(1);
  await f.user.click(screen.getByRole('button', { name: 'Open created file' }));
  await waitFor(() =>
    expect(window.location.pathname).toBe('/editor/server-copy'),
  );
  expect(
    f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
  ).toHaveLength(1);
});

it.each(['supersede'] as const)(
  'I2 %s retires an older file pick before it can register or open',
  async (action) => {
    vi.stubGlobal('File', NodeFile);
    const { useCrystalImport } =
      await import('@/features/crystal-file/useCrystalImport');
    const { pickFiles } = await import('../../_setup/clientHost');
    const { pack } = await import('@repo/crystal-format');
    let release!: (file: File) => void;
    let older!: Promise<void>;
    let newer!: Promise<void>;
    const oldFile = new File([await workspaceBundle()], 'Older.crystal');
    const newFile = new File(
      [
        new Uint8Array(
          pack({
            text: '<Crystal version="1" baseFontSize={16}>\n<Page id="p" name="Home">\n<Rect id="r" name="R" x={12.5} y={0} w={100} h={40} />\n</Page>\n</Crystal>\n',
            images: new Map(),
            fonts: [],
          }),
        ),
      ],
      'Current.crystal',
    );
    pickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [
        {
          name: oldFile.name,
          toFile: () =>
            new Promise<File>((r) => {
              release = r;
            }),
        },
      ],
    });
    pickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name: newFile.name, toFile: async () => newFile }],
    });
    function Harness() {
      const importer = useCrystalImport(
        { kind: 'draft', userId: fakeUserId },
        () => {},
      );
      return (
        <>
          <button
            onClick={() => {
              older = importer.pick();
            }}
          >
            Older pick
          </button>
          <button
            onClick={() => {
              newer = importer.pick();
            }}
          >
            Current pick
          </button>
        </>
      );
    }
    const f = fixture(
      <RouterProvider>
        <Harness />
      </RouterProvider>,
    );
    let count = 0;
    const children = new Map<string, unknown>();
    f.handlers.set('catalog/workspaces/create', (input) => {
      const child = {
        id: `attempt-${action}-child-${++count}`,
        name: input.name,
        location: { kind: 'draft', userId: fakeUserId },
        sortKey: 'a',
        createdBy: fakeUserId,
        updatedBy: fakeUserId,
        createdAt: 1,
        updatedAt: 1,
        trashedAt: null,
        capabilities,
      };
      children.set(child.id, child);
      return child;
    });
    f.handlers.set('catalog/workspaces/get', (input) =>
      children.get(String(input.workspaceId)),
    );
    await f.user.click(screen.getByRole('button', { name: 'Older pick' }));
    await waitFor(() => expect(release).toBeTypeOf('function'));
    // The older pick stays pending while the current gesture opens its file.
    await f.user.click(screen.getByRole('button', { name: 'Current pick' }));
    await act(async () => {
      await newer;
    });
    const opened = `/editor/attempt-${action}-child-1`;
    expect(window.location.pathname).toBe(opened);
    await act(async () => {
      release(oldFile);
      await older;
    });
    expect(
      f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
    ).toHaveLength(1);
    expect(window.location.pathname).toBe(opened);
  },
);

it('I1 actual create partial outcome blocks automatic and ordinary retry and recovery uses current child rights', async () => {
  const f = fixture(
    <RouterProvider>
      <NewWorkspaceButton route={{ screen: 'drafts' }} />
    </RouterProvider>,
    1,
  );
  const id = 'create-partial-child';
  const metadata = {
    id,
    name: 'Partial',
    location: { kind: 'draft', userId: fakeUserId },
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    capabilities,
  };
  let canView = true;
  f.handlers.set('catalog/workspaces/create', () => metadata);
  f.handlers.set('catalog/workspaces/get', () => ({
    ...metadata,
    capabilities: { ...capabilities, canView },
  }));
  vi.spyOn(WorkspaceDoc, 'open').mockRejectedValueOnce(
    new Error('local storage unavailable'),
  );
  const trigger = 'New file';
  await f.user.click(screen.getByRole('button', { name: trigger }));
  expect(
    await screen.findByText('File created, but setup did not finish.'),
  ).toBeVisible();
  expect(screen.getByText(id)).toBeVisible();
  expect(
    (screen.getByRole('button', { name: trigger }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await f.user.click(screen.getByRole('button', { name: trigger }));
  expect(
    f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
  ).toHaveLength(1);
  f.hosted.links.remember(
    `https://app.test/workspace/${id}?linkId=replacement`,
  );
  canView = false;
  await f.user.click(screen.getByRole('button', { name: 'Open created file' }));
  expect(
    await screen.findByText(/The created file is not currently accessible/),
  ).toBeVisible();
  expect(window.location.pathname).toBe('/');
  canView = true;
  await f.user.click(screen.getByRole('button', { name: 'Open created file' }));
  await waitFor(() => expect(window.location.pathname).toBe(`/editor/${id}`));
  expect(
    f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
  ).toHaveLength(1);
  // Starting another resource is explicitly acknowledged and does not itself create one.
  await f.user.click(
    screen.getByRole('button', { name: 'Create another file' }),
  );
  expect(
    (screen.getByRole('button', { name: trigger }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  expect(
    f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
  ).toHaveLength(1);
});

it.each(['retire', 'another', 'wrong-child'] as const)(
  'I1 recovery ignores a delayed lookup after %s',
  async (ending) => {
    const f = await duplicateFixture();
    vi.spyOn(WorkspaceDoc, 'open').mockRejectedValueOnce(
      new Error('open failed'),
    );
    await act(async () => f.release());
    await screen.findByText('File created, but setup did not finish.');
    let release!: (value: unknown) => void;
    f.handlers.set(
      'catalog/workspaces/get',
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await f.user.click(
      screen.getByRole('button', { name: 'Open created file' }),
    );
    await waitFor(() => expect(release).toBeTypeOf('function'));
    if (ending === 'retire') act(() => f.scope.destroy());
    if (ending === 'another')
      await f.user.click(
        screen.getByRole('button', { name: 'Duplicate another file' }),
      );
    await act(async () =>
      release({
        ...f.metadata,
        ...(ending === 'wrong-child' ? { id: 'unrelated' } : {}),
      }),
    );
    expect(window.location.pathname).toBe('/');
    expect(
      f.calls.filter((c) => c.path === 'catalog/workspaces/create'),
    ).toHaveLength(1);
    if (ending !== 'wrong-child')
      expect(
        screen.queryByText('File created, but setup did not finish.'),
      ).toBeNull();
    else
      expect(
        await screen.findByText(/The created file is not currently accessible/),
      ).toBeVisible();
  },
);

it.each(['picker', 'conversion'] as const)(
  'I2 an import whose page closes while waiting for %s cannot register or navigate',
  async (stage) => {
    vi.stubGlobal('File', NodeFile);
    const { useCrystalImport } =
      await import('@/features/crystal-file/useCrystalImport');
    const { ImportCrystalButton } =
      await import('@/features/crystal-file/ImportCrystalButton');
    const { pickFiles } = await import('../../_setup/clientHost');
    const bytes = await workspaceBundle();
    const file = new File([bytes], 'Cancelled.crystal');
    let release!: () => void;
    let finished!: Promise<void>;
    const selected = {
      status: 'selected' as const,
      files: [
        {
          name: file.name,
          toFile:
            stage === 'conversion'
              ? () =>
                  new Promise<File>((resolve) => {
                    release = () => resolve(file);
                  })
              : async () => file,
        },
      ] as [{ name: string; toFile(): Promise<File> }],
    };
    pickFiles.mockImplementationOnce(
      stage === 'picker'
        ? () =>
            new Promise((resolve) => {
              release = () => resolve(selected);
            })
        : async () => selected,
    );
    function Harness() {
      const importer = useCrystalImport(
        { kind: 'draft', userId: fakeUserId },
        () => {},
      );
      return (
        <ImportCrystalButton
          importer={{
            ...importer,
            pick: () => {
              finished = importer.pick();
              return finished;
            },
          }}
        />
      );
    }
    const f = fixture(
      <RouterProvider>
        <Harness />
      </RouterProvider>,
    );
    await f.user.click(screen.getByRole('button', { name: 'Import .crystal' }));
    await waitFor(() => expect(release).toBeTypeOf('function'));
    f.view.unmount();
    await act(async () => {
      release();
      await finished;
    });
    expect(f.calls).toHaveLength(0);
    expect(window.location.pathname).toBe('/');
  },
);

it('I2 closing the page during an admitted server create keeps the file without navigating', async () => {
  vi.stubGlobal('File', NodeFile);
  const { useCrystalImport } =
    await import('@/features/crystal-file/useCrystalImport');
  const { ImportCrystalButton } =
    await import('@/features/crystal-file/ImportCrystalButton');
  const { pickFiles } = await import('../../_setup/clientHost');
  const file = new File([await workspaceBundle()], 'Admitted.crystal');
  pickFiles.mockResolvedValueOnce({
    status: 'selected',
    files: [{ name: file.name, toFile: async () => file }],
  });
  const workspaceId = 'admitted-created-child';
  const receipt = { id: workspaceId };
  const metadata = {
    ...receipt,
    name: 'Admitted',
    location: { kind: 'draft', userId: fakeUserId },
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    capabilities,
  };
  let populated: WorkspaceDoc | undefined;
  let closed: Promise<void> | undefined;
  let finished!: Promise<void>;
  let release!: (value: unknown) => void;
  function Harness() {
    const importer = useCrystalImport(
      { kind: 'draft', userId: fakeUserId },
      () => {},
    );
    return (
      <ImportCrystalButton
        importer={{
          ...importer,
          pick: () => {
            finished = importer.pick();
            return finished;
          },
        }}
      />
    );
  }
  const f = fixture(
    <RouterProvider>
      <Harness />
    </RouterProvider>,
    false,
    2,
    (scope) =>
      createWorkspaceDocumentService({
        session: scope.session,
        apiUrl: scope.endpoint,
        lifetime: scope.signal,
        assertHosted: scope.assertActive,
        captureHosted: (ref) => {
          if (ref.origin.kind !== 'hosted')
            throw new Error('Expected the hosted import cache');
          return {
            endpoint: ref.origin.endpoint,
            cacheKey: hostedWorkspaceCacheKey({
              ...ref.origin,
              resource: { kind: 'workspace', id: ref.workspaceId },
            }),
            webSocketProtocols: () => scope.session.requireRealtimeProtocols(),
            openDocument: async (options) => {
              const doc = await WorkspaceDoc.open(options);
              populated = doc;
              closed = new Promise((resolve) =>
                doc.subscribeDestroyed(resolve),
              );
              return doc;
            },
          };
        },
      }),
  );
  f.handlers.set('catalog/workspaces/get', ({ workspaceId: requestedId }) => {
    expect(requestedId).toBe(workspaceId);
    return metadata;
  });
  f.handlers.set(
    'catalog/workspaces/create',
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const cacheKey = hostedWorkspaceCacheKey(
    f.hosted.links.capture({ kind: 'workspace', id: workspaceId }),
  );
  const cacheName = workspaceDbName(workspaceId, cacheKey);
  let reopened: WorkspaceDoc | undefined;
  try {
    await f.user.click(screen.getByRole('button', { name: 'Import .crystal' }));
    await waitFor(() => expect(release).toBeTypeOf('function'));
    f.view.unmount();
    await act(async () => {
      release(receipt);
      await finished;
    });
    const creates = f.calls.filter(
      (c) => c.path === 'catalog/workspaces/create',
    );
    expect(creates).toHaveLength(1);
    expect(creates[0]!.input).toMatchObject({
      name: 'Admitted',
      location: { kind: 'draft' },
    });
    expect(f.fake.catalog.createWorkspace).not.toHaveBeenCalled();
    expect(
      f.calls
        .filter((c) => c.path === 'catalog/workspaces/get')
        .map((c) => c.input),
    ).toEqual([{ workspaceId }, { workspaceId }, { workspaceId }]);
    await waitFor(() => {
      expect(populated).toBeDefined();
      expect(importJob(workspaceId)).toBeUndefined();
    });
    // Let the last borrower close before checking the persisted document.
    claimDocumentHandoff(populated!);
    await closed;
    const databaseNames = (await indexedDB.databases()).map((db) => db.name);
    expect(databaseNames).toContain(cacheName);
    expect(databaseNames).not.toContain(workspaceDbName(workspaceId));
    reopened = await WorkspaceDoc.open({
      workspaceId,
      cacheKey,
      onFreshDocument: async () => 'await-authority',
    });
    expect(reopened).not.toBe(populated);
    expect(reopened.isAwaitingAuthority()).toBe(false);
    const pages = reopened.getUserPages();
    expect(pages).toHaveLength(2);
    expect(pages[1]?.name).toBe('Library');
    const graph = pages[0]!.sceneGraph;
    const [frame] = graph.getRootIds().map((id) => graph.getNode(id));
    expect(frame).toMatchObject({ type: 'frame', name: 'Hero' });
    const title = graph
      .getChildren(frame!.id)
      .find((node) => node.name === 'Title');
    expect(title?.type).toBe('text');
    expect(readPlainText(title?.components.text?.doc)).toBe('Hello');
    expect(
      screen.queryByText('File created, but setup did not finish.'),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open file' })).toBeNull();
    expect(window.location.pathname).toBe('/');
  } finally {
    f.scope.destroy();
    release?.(receipt);
    await finished;
    await closed;
    await reopened?.destroy();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(cacheName);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () =>
        reject(new Error('The import cache is still open'));
    });
  }
});

it.each([
  ['local', 'identity', 'supersede'],
  ['local', 'open', 'supersede'],
  [1, 'identity', 'supersede'],
  [1, 'open', 'supersede'],
] as const)(
  'I2 local/cap1 %s delayed %s still registers after %s, without opening',
  async (version, stage, _ending) => {
    vi.stubGlobal('File', NodeFile);
    const { useCrystalImport } =
      await import('@/features/crystal-file/useCrystalImport');
    const { ImportCrystalButton } =
      await import('@/features/crystal-file/ImportCrystalButton');
    const { pickFiles } = await import('../../_setup/clientHost');
    const { pack } = await import('@repo/crystal-format');
    const oldFile = new File([await workspaceBundle()], 'Obsolete.crystal');
    const currentFile = new File(
      [
        new Uint8Array(
          pack({
            text: '<Crystal version="1" baseFontSize={16}>\n<Page id="p" name="Home">\n<Rect id="r" name="R" x={12.5} y={0} w={100} h={40} />\n</Page>\n</Crystal>\n',
            images: new Map(),
            fonts: [],
          }),
        ),
      ],
      'Current.crystal',
    );
    pickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name: oldFile.name, toFile: async () => oldFile }],
    });
    const navigate = vi.fn();
    let oldFinished!: Promise<void>;
    let currentFinished!: Promise<string | null>;
    let release!: () => void;
    function Harness() {
      const importer = useCrystalImport(
        { kind: 'draft', userId: fakeUserId },
        navigate,
      );
      return (
        <>
          <ImportCrystalButton
            importer={{
              ...importer,
              pick: () => {
                oldFinished = importer.pick();
                return oldFinished;
              },
            }}
          />
          <button
            onClick={() => {
              currentFinished = importer.importFile(currentFile);
            }}
          >
            Import current selection
          </button>
        </>
      );
    }
    const f = fixture(
      <RouterProvider>
        <Harness />
      </RouterProvider>,
      false,
      version,
    );
    if (stage === 'identity')
      vi.spyOn(f.fake.catalog, 'getLocalIdentity').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve(f.fake.identity);
          }),
      );
    else {
      const open = WorkspaceDoc.open;
      vi.spyOn(WorkspaceDoc, 'open').mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return open(...args);
      });
    }
    try {
      await f.user.click(
        screen.getByRole('button', { name: 'Import .crystal' }),
      );
      await waitFor(() => expect(release).toBeTypeOf('function'));
      expect(f.fake.catalog.createWorkspace).not.toHaveBeenCalled();
      await f.user.click(
        screen.getByRole('button', { name: 'Import current selection' }),
      );
      await act(async () => {
        await currentFinished;
      });
      expect(f.fake.workspaces.map((w) => w.name)).toEqual(['Current']);
      const current = f.fake.workspaces[0]!.id;
      await act(async () => {
        release();
        await oldFinished;
      });
      // The earlier file is created and listed, and keeps importing there.
      expect(f.fake.workspaces.map((w) => w.name).sort()).toEqual([
        'Current',
        'Obsolete',
      ]);
      expect(f.fake.catalog.createWorkspace).toHaveBeenCalledTimes(2);
      expect(f.calls).toHaveLength(0);
      expect(window.location.pathname).toBe('/');
      // The current file opens at once: no step to accept it.
      expect(screen.queryByRole('button', { name: 'Open file' })).toBeNull();
      expect(navigate).toHaveBeenCalledExactlyOnceWith(current);
    } finally {
      f.view.unmount();
      for (const workspace of f.fake.workspaces) {
        claimImportHandoff(workspace.id);
        await new Promise<void>((resolve) => {
          const request = indexedDB.deleteDatabase(
            workspaceDbName(workspace.id),
          );
          request.onsuccess = () => resolve();
          request.onerror = () => resolve();
        });
      }
    }
  },
);

it.each(['refetch', 'permission-error', 'permission-loss'] as const)(
  'hosted creation keeps its original pending observer through background %s and opens only the actual returned child',
  async (ending) => {
    const f = fixture(
      <RouterProvider>
        <ProjectCreationControl
          route={{
            screen: 'project',
            projectId:
              'background-parent' as import('@repo/workspace').ProjectId,
            linkId: 'original-parent-link',
          }}
        />
      </RouterProvider>,
    );
    const project = {
      id: 'background-parent',
      teamId: 'background-team',
      name: 'Original parent',
      capabilities,
    };
    f.handlers.set('catalog/projects/get', () => project);
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'New file',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    const id = `background-${ending}-child`;
    const metadata = {
      id,
      name: 'Actual child',
      location: {
        kind: 'project',
        teamId: 'background-team',
        projectId: 'background-parent',
      },
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      capabilities,
    };
    let releaseCreation!: (value: unknown) => void;
    let releaseProject!: (value: unknown) => void;
    f.handlers.set(
      'catalog/workspaces/create',
      () =>
        new Promise((resolve) => {
          releaseCreation = resolve;
        }),
    );
    f.handlers.set('catalog/workspaces/get', () => metadata);
    await f.user.click(screen.getByRole('button', { name: 'New file' }));
    await waitFor(() => expect(releaseCreation).toBeTypeOf('function'));
    f.handlers.set(
      'catalog/projects/get',
      () =>
        new Promise((resolve) => {
          releaseProject = resolve;
        }),
    );
    act(() => {
      void f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
    });
    await waitFor(() => expect(releaseProject).toBeTypeOf('function'));
    expect(
      (
        screen.getByRole('button', {
          name: 'New file',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await act(async () =>
      releaseProject(
        ending === 'permission-error'
          ? Response.json(
              {
                json: {
                  code: 'FORBIDDEN',
                  status: 403,
                  message: 'parent removed',
                },
              },
              { status: 403 },
            )
          : {
              ...project,
              capabilities: {
                ...capabilities,
                canCreateChild: ending !== 'permission-loss',
              },
            },
      ),
    );
    if (ending !== 'refetch')
      expect(
        (
          screen.getByRole('button', {
            name: 'New file',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    await act(async () => releaseCreation(metadata));
    await waitFor(() => expect(window.location.pathname).toBe(`/editor/${id}`));
    expect(new URLSearchParams(window.location.search).get('linkId')).toBe(
      'original-parent-link',
    );
    expect(
      f.calls.filter((call) => call.path === 'catalog/workspaces/create'),
    ).toHaveLength(1);
    expect(
      f.calls.find((call) => call.path === 'catalog/workspaces/create')?.input
        .location,
    ).toEqual({ kind: 'project', projectId: 'background-parent' });
    expect(
      f.requests
        .find((request) =>
          new URL(request.url).pathname.endsWith('/workspaces/create'),
        )
        ?.headers.get('x-crystal-resource-link'),
    ).toBe('original-parent-link');
    claimImportHandoff(
      id,
      hostedWorkspaceCacheKey({
        ...f.hosted.links.capture({ kind: 'workspace', id }),
        linkId: 'original-parent-link',
      }),
    );
  },
);

it.each(['parent', 'link'] as const)(
  'hosted creation retires its old observer when the actual %s target changes',
  async (ending) => {
    function Targets() {
      const [changed, setChanged] = useState(false);
      return (
        <>
          <button onClick={() => setChanged(true)}>Change target</button>
          <ProjectCreationControl
            route={{
              screen: 'project',
              projectId: (changed && ending === 'parent'
                ? 'new-parent'
                : 'original-parent') as import('@repo/workspace').ProjectId,
              linkId:
                changed && ending === 'link' ? 'new-link' : 'original-link',
            }}
          />
        </>
      );
    }
    const f = fixture(
      <RouterProvider>
        <Targets />
      </RouterProvider>,
    );
    f.handlers.set('catalog/projects/get', (input) => ({
      id: input.projectId,
      teamId: 'team',
      name: 'Parent',
      capabilities,
    }));
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'New file',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    const id = `retired-${ending}-child`;
    const metadata = {
      id,
      name: 'Old target child',
      location: {
        kind: 'project',
        teamId: 'team',
        projectId: 'original-parent',
      },
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      capabilities,
    };
    let release!: (value: unknown) => void;
    f.handlers.set(
      'catalog/workspaces/create',
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    f.handlers.set('catalog/workspaces/get', () => metadata);
    await f.user.click(screen.getByRole('button', { name: 'New file' }));
    await waitFor(() => expect(release).toBeTypeOf('function'));
    await f.user.click(screen.getByRole('button', { name: 'Change target' }));
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'New file',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    await act(async () => release(metadata));
    await waitFor(() =>
      expect(
        f.calls.filter((call) => call.path === 'catalog/workspaces/get').length,
      ).toBeGreaterThan(2),
    );
    expect(window.location.pathname).toBe('/');
    expect(
      f.calls.filter((call) => call.path === 'catalog/workspaces/create'),
    ).toHaveLength(1);
    expect(
      f.calls.find((call) => call.path === 'catalog/workspaces/create')?.input
        .location,
    ).toEqual({ kind: 'project', projectId: 'original-parent' });
    expect(
      f.requests
        .find((request) =>
          new URL(request.url).pathname.endsWith('/workspaces/create'),
        )
        ?.headers.get('x-crystal-resource-link'),
    ).toBe('original-link');
    claimImportHandoff(
      id,
      hostedWorkspaceCacheKey({
        ...f.hosted.links.capture({ kind: 'workspace', id }),
        linkId: 'original-link',
      }),
    );
  },
);

it('project Share keeps the acquired dialog through its own committed link-save revision refetch', async () => {
  const { ProjectShare } =
    await import('@/features/workspace-dashboard/shell/WorkspaceTopBar');
  const { ProjectPage } =
    await import('@/features/workspace-dashboard/projects/ProjectPage');
  let revision = 1;
  const resource = { kind: 'project', id: 'project' };
  let link = {
    resource,
    mode: 'any-authenticated-with-link',
    level: 'view',
    revision: 1,
    url: '/project/project?linkId=old',
  };
  const f = fixture(
    <RouterProvider>
      <ProjectShare
        projectId={'project' as import('@repo/workspace').ProjectId}
      />
      <ProjectPage
        projectId={'project' as import('@repo/workspace').ProjectId}
      />
    </RouterProvider>,
  );
  f.handlers.set('catalog/projects/get', () => ({
    id: 'project',
    teamId: 'team',
    name: 'Project',
    revision,
    capabilities,
  }));
  f.handlers.set('sharing/details', () => ({
    sharing: {
      access: {
        resource,
        capabilities,
        sources: [],
        authorizationVersion: `v${revision}`,
      },
      grants: [],
      invitations: [],
      administratorAccess: { teamId: 'team', automaticView: true },
      link,
    },
    audience: { kind: 'project', access: 'invited-only' },
    people: [],
  }));
  f.handlers.set('sharing/accessRequests/list', () => ({
    items: [],
    next: null,
  }));
  f.handlers.set('sharing/links/update', () => {
    revision = 2;
    link = {
      ...link,
      revision: 2,
      level: 'edit',
      url: '/project/project?linkId=current',
    };
    return link;
  });
  await f.user.click(
    await screen.findByRole('button', { name: 'Share project' }),
  );
  await screen.findByRole('dialog', { name: 'Share' });
  await chooseOption(
    f.user,
    await screen.findByRole('combobox', { name: 'Link permission' }),
    'Can edit',
  );
  await f.user.click(screen.getByRole('button', { name: 'Save link access' }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Current sharing link',
        }) as HTMLInputElement
      ).value,
    ).toBe('http://localhost:3000/project/project?linkId=current'),
  );
  expect(screen.getByRole('dialog', { name: 'Share' })).toBeVisible();
  expect(
    f.calls.filter((call) => call.path === 'sharing/links/update'),
  ).toHaveLength(1);
});

it('trash refreshes at the nearest server expiry without waiting for focus or a mutation', async () => {
  const { ResourceTrashPage } =
    await import('@/features/workspace-dashboard/trash/ResourceTrashPage');
  const f = fixture(<ResourceTrashPage scope={{ teamId: 'team' }} />);
  const expiresAt = Date.now() + 500;
  let expired = false;
  f.handlers.set('catalog/trash/list', () => ({
    items: expired
      ? []
      : [
          {
            resource: { kind: 'workspace', id: 'expired-file' },
            name: 'Expired file',
            trashedAt: expiresAt - 720 * 3600_000,
            expiresAt,
            capabilities,
          },
        ],
    next: null,
  }));
  await screen.findByRole('button', { name: 'Restore file' });
  expired = true;
  await waitFor(
    () =>
      expect(screen.queryByRole('button', { name: 'Restore file' })).toBeNull(),
    { timeout: 2500 },
  );
  expect(screen.getByText('Trash is empty.')).toBeVisible();
  expect(
    f.calls.filter((call) => call.path === 'catalog/trash/list').length,
  ).toBeGreaterThan(1);
  expect(f.calls.every((call) => call.path === 'catalog/trash/list')).toBe(
    true,
  );
});

it.each([
  'metadata-only',
  'missing neighbour',
  'equal neighbours',
  'revoked edit',
  'unmounted',
] as const)(
  'project position uses current authority and refuses stale ordering: %s',
  async (kind) => {
    const { ProjectSettingsDialog } =
      await import('@/features/workspace-dashboard/projects/ProjectSettingsDialog');
    const f = fixture(
      <RouterProvider>
        <ProjectSettingsDialog projectId='position-project' onClose={vi.fn()} />
      </RouterProvider>,
    );
    let editable = true;
    let rows = [
      { id: 'before', name: 'Before', sortKey: 'a0' },
      { id: 'after', name: 'After', sortKey: 'a2' },
    ];
    const record = () => ({
      id: 'position-project',
      teamId: f.fake.team.id,
      name: 'Project',
      description: null,
      sortKey: 'a1',
      teamAccess: 'inherit',
      revision: 1,
      capabilities: { ...capabilities, canEdit: editable },
    });
    f.handlers.set('catalog/projects/get', record);
    let finishRead: (() => void) | undefined;
    f.fake.catalog.listProjects = vi.fn(async () => {
      if (finishRead !== undefined)
        await new Promise<void>((resolve) => {
          finishRead = resolve;
        });
      return rows.map((p) => ({
        ...p,
        id: p.id as import('@repo/workspace').ProjectId,
        teamId: f.fake.team.id,
        createdBy: f.fake.identity.userId,
        updatedBy: f.fake.identity.userId,
        createdAt: 1,
        updatedAt: 1,
        trashedAt: null,
      }));
    });
    f.handlers.set('catalog/projects/update', () => ({
      ...record(),
      revision: 2,
    }));
    await screen.findByRole('textbox', { name: 'Project name' });
    await waitFor(() =>
      expect(
        screen
          .getByRole('combobox', { name: 'Project position' })
          .hasAttribute('aria-disabled'),
      ).toBe(false),
    );
    if (kind !== 'metadata-only')
      await chooseOption(
        f.user,
        screen.getByRole('combobox', { name: 'Project position' }),
        'After Before',
      );
    if (kind === 'missing neighbour')
      rows = rows.filter((p) => p.id !== 'before');
    if (kind === 'equal neighbours')
      rows = rows.map((p) => ({ ...p, sortKey: 'a0' }));
    if (kind === 'revoked edit') editable = false;
    if (kind === 'unmounted') finishRead = () => undefined;
    await f.user.click(screen.getByRole('button', { name: 'Save changes' }));
    if (kind === 'unmounted') {
      await waitFor(() =>
        expect(f.fake.catalog.listProjects).toHaveBeenCalledTimes(2),
      );
      f.view.unmount();
      await act(async () => finishRead?.());
      expect(
        f.calls.filter((c) => c.path === 'catalog/projects/update'),
      ).toHaveLength(0);
    } else if (kind === 'metadata-only') {
      await waitFor(() =>
        expect(
          f.calls.filter((c) => c.path === 'catalog/projects/update'),
        ).toHaveLength(1),
      );
      expect(
        f.calls.find((c) => c.path === 'catalog/projects/update')?.input
          .sortKey,
      ).toBe('a1');
    } else {
      expect((await screen.findByRole('alert')).textContent).toContain(
        'Refresh the project',
      );
      expect(
        f.calls.filter((c) => c.path === 'catalog/projects/update'),
      ).toHaveLength(0);
    }
  },
);

it.each([false, true])(
  'final review: project settings safe selfloss success exits only when canView is %s',
  async (canView) => {
    const { ProjectSettingsDialog } =
      await import('@/features/workspace-dashboard/projects/ProjectSettingsDialog');
    window.history.replaceState(null, '', '/project/project');
    const close = vi.fn();
    const f = fixture(
      <RouterProvider>
        <ProjectSettingsDialog projectId='project' onClose={close} />
      </RouterProvider>,
    );
    const record = {
      id: 'project',
      name: 'Project',
      description: '',
      teamId: f.fake.team.id,
      sortKey: 'a1',
      teamAccess: 'inherit',
      revision: 1,
      capabilities,
    };
    f.handlers.set('catalog/projects/get', () => record);
    f.handlers.set('catalog/projects/update', () => ({
      ...record,
      teamAccess: 'invited-only',
      revision: 2,
      capabilities: canView
        ? capabilities
        : Object.fromEntries(Object.keys(capabilities).map((k) => [k, false])),
    }));
    await chooseOption(
      f.user,
      await screen.findByRole('combobox', { name: 'Team default access' }),
      'Invited only',
    );
    await f.user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(window.location.pathname).toBe(canView ? '/project/project' : '/'),
    );
    expect(
      f.calls.filter((c) => c.path === 'catalog/projects/update'),
    ).toHaveLength(1);
  },
);

function ProjectCreationControl({
  route,
}: {
  route: Extract<DashboardRoute, { screen: 'project' }>;
}) {
  return (
    <ProjectFileButton projectId={route.projectId} linkId={route.linkId} />
  );
}

it('Drafts imports a file as a personal draft and other personal collections keep the same Import into Drafts', async () => {
  vi.stubGlobal('File', NodeFile);
  const { pickFiles } = await import('../../_setup/clientHost');
  const { PersonalCollectionPage } =
    await import('@/features/workspace-dashboard/personal/PersonalCollectionPage');
  const { DashboardBarActions } =
    await import('@/features/workspace-dashboard/dashboard/components/BarActions');
  // A collection's importers live in the action bar's Import menu, not in the page.
  function Collections() {
    const [kind, setKind] = useState<'drafts' | 'shared-with-me'>('drafts');
    return (
      <>
        <button onClick={() => setKind('shared-with-me')}>Show shared</button>
        <DashboardBarActions route={{ screen: kind }} />
        <PersonalCollectionPage kind={kind} />
      </>
    );
  }
  const f = fixture(
    <FullProductAccess>
      <RouterProvider>
        <Collections />
      </RouterProvider>
    </FullProductAccess>,
  );
  const childId = 'drafts-imported-child';
  const metadata = {
    id: childId,
    name: 'Imported',
    location: { kind: 'draft', userId: fakeUserId },
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    sortKey: 'a',
    capabilities,
  };
  f.handlers.set('catalog/workspaces/create', () => metadata);
  f.handlers.set('catalog/workspaces/get', () => metadata);
  await screen.findByRole('region', { name: 'Drafts file collection' });
  await f.user.click(screen.getByRole('button', { name: 'Import' }));
  const menu = await screen.findByRole('dialog', { name: 'Import a file' });
  for (const name of ['Import .fig', 'Import .crystal', 'Import from web'])
    expect(within(menu).getByRole('button', { name })).toBeTruthy();
  const file = new NodeFile([await workspaceBundle()], 'Imported.crystal');
  pickFiles.mockResolvedValueOnce({
    status: 'selected',
    files: [{ name: file.name, toFile: async () => file as unknown as File }],
  });
  await f.user.click(screen.getByRole('button', { name: 'Import .crystal' }));
  await waitFor(() =>
    expect(window.location.pathname).toBe(`/editor/${childId}`),
  );
  expect(
    f.calls.find((c) => c.path === 'catalog/workspaces/create')?.input.location,
  ).toEqual({ kind: 'draft' });
  claimImportHandoff(
    childId,
    hostedWorkspaceCacheKey(
      f.hosted.links.capture({ kind: 'workspace', id: childId }),
    ),
  );
  f.handlers.set('catalog/projects/list', () => ({ items: [], next: null }));
  await f.user.click(screen.getByRole('button', { name: 'Show shared' }));
  await screen.findByRole('region', { name: 'Shared with me file collection' });
  // The bar keeps its Import on every page, still into Drafts: Shared with me
  // is no place a new file could go.
  await f.user.click(screen.getByRole('button', { name: 'Import' }));
  expect(
    within(
      await screen.findByRole('dialog', { name: 'Import a file' }),
    ).getByText('Into Drafts'),
  ).toBeTruthy();
});
it('moves a cloud file to trash through the shared trash mutation, pending until the server answers', async () => {
  const { useTrashWorkspaceMutation } =
    await import('@/features/workspace-catalog');
  function Probe() {
    const trash = useTrashWorkspaceMutation();
    return (
      <button
        type='button'
        disabled={trash.isPending}
        onClick={() => void trash.mutateAsync('file' as WorkspaceId)}
      >
        Trash
      </button>
    );
  }
  const f = fixture(<Probe />);
  let answer!: (value: unknown) => void;
  f.handlers.set(
    'catalog/trash/move',
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const button = () =>
    screen.getByRole('button', { name: 'Trash' }) as HTMLButtonElement;
  await f.user.click(button());
  await waitFor(() => expect(answer).toBeTypeOf('function'));
  expect(button().disabled).toBe(true);
  await act(async () => answer(null));
  await waitFor(() => expect(button().disabled).toBe(false));
  expect(f.calls).toEqual([
    {
      path: 'catalog/trash/move',
      input: { resource: { kind: 'workspace', id: 'file' } },
    },
  ]);
  expect(f.fake.catalog.trashWorkspace).not.toHaveBeenCalled();
});
it('confirms a cloud file moved to trash the way a local one is', async () => {
  const { WorkspaceActionsMenu } =
    await import('@/features/workspace-dashboard/workspace-actions/WorkspaceActionsMenu');
  const workspace: WorkspaceSummary = {
    id: 'cloud-file' as WorkspaceId,
    name: 'Pitch',
    location: { kind: 'draft', userId: fakeUserId },
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: null,
    thumbnail: null,
  };
  const f = fixture(
    <RouterProvider>
      <WorkspaceActionsMenu workspace={workspace} surface={{ kind: 'drafts' }}>
        <div>Pitch card</div>
      </WorkspaceActionsMenu>
    </RouterProvider>,
  );
  f.handlers.set('catalog/workspaces/get', () => ({
    ...workspace,
    capabilities,
  }));
  f.handlers.set('catalog/trash/move', () => null);
  clearAllToasts();
  await f.user.click(
    await screen.findByRole('button', { name: 'Actions for Pitch' }),
  );
  await f.user.click(
    await screen.findByRole('menuitem', { name: 'Move to trash' }),
  );
  const confirmation = await screen.findByRole('dialog', {
    name: 'Move file to trash?',
  });
  await f.user.click(
    within(confirmation).getByRole('button', { name: 'Move to trash' }),
  );
  await waitFor(() =>
    expect(getToastsSnapshot().map((toast) => toast.message)).toContain(
      'Moved Pitch to trash.',
    ),
  );
});

it('asks what may be done with a file only once its card is in view', async () => {
  const cards = new Map<Element, IntersectionObserverCallback>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      readonly callback: IntersectionObserverCallback;
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }
      observe = (card: Element) => cards.set(card, this.callback);
      disconnect = () => {};
    },
  );
  const { WorkspaceActionsMenu } =
    await import('@/features/workspace-dashboard/workspace-actions/WorkspaceActionsMenu');
  const file = (name: string): WorkspaceSummary => ({
    id: name as WorkspaceId,
    name,
    location: { kind: 'draft', userId: fakeUserId },
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: null,
    thumbnail: null,
  });
  const f = fixture(
    <RouterProvider>
      {['first', 'second'].map((name) => (
        <WorkspaceActionsMenu
          key={name}
          workspace={file(name)}
          surface={{ kind: 'drafts' }}
        >
          <div>{name}</div>
        </WorkspaceActionsMenu>
      ))}
    </RouterProvider>,
  );
  f.handlers.set('catalog/workspaces/get', ({ workspaceId }) => ({
    ...file(String(workspaceId)),
    capabilities,
  }));
  const asked = () =>
    f.calls
      .filter((call) => call.path === 'catalog/workspaces/get')
      .map((call) => call.input.workspaceId);
  expect(cards.size).toBe(2);
  await act(async () => {});
  expect(asked()).toEqual([]);

  const [card, callback] = [...cards][1]!;
  act(() =>
    callback(
      [{ isIntersecting: true, target: card } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    ),
  );
  await waitFor(() => expect(asked()).toEqual(['second']));
});
