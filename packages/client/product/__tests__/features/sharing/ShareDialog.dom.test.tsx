import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../onboarding/_existingAccountRpc';
import { webcrypto } from 'node:crypto';
import { transferableAbortController } from 'node:util';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
  act,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { TopBarShare } from '@/features/editor/templates/primary/TopBarShare';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  AccessRequest,
  ResourceSharingSnapshot,
} from '@repo/api-contracts';
import { AccessRequestScreen } from '@/features/sharing/ui/AccessRequestScreen';
import { ShareDialog } from '@/features/sharing/ui/ShareDialog';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import {
  WorkspaceCatalogProvider,
  RequireWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import { RouterProvider } from '@/navigation/RouterProvider';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { getClientHost } from '@/platform';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { WorkspaceAccessDeniedError } from '@/features/editor/core/workspace/hydrateFromAuthority';
import { createFakeWorkspaceCatalog } from '../workspace-catalog/_fakeCatalog';
import { chooseOption } from '../../_helpers/chooseOption';
const realtime = vi.hoisted(() => ({ deny: false }));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceRealtimeProvider',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceRealtimeProvider')
    >()),
    WorkspaceRealtimeProvider: ({
      children,
      failed,
    }: {
      children: React.ReactNode;
      failed: (error: Error, retry: () => void) => React.ReactNode;
    }) =>
      realtime.deny
        ? failed(new WorkspaceAccessDeniedError(), () => {})
        : children,
  }),
);
vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));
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
let originalPublicOrigin: (() => string | null) | undefined;
const clients: QueryClient[] = [];
const scopes: ReturnType<typeof createHostedCatalogScope>[] = [];
beforeEach(() => {
  originalPublicOrigin = getClientHost().publicApplicationOrigin;
  realtime.deny = false;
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
afterEach(() => {
  if (originalPublicOrigin)
    getClientHost().publicApplicationOrigin = originalPublicOrigin;
  else delete getClientHost().publicApplicationOrigin;
  vi.restoreAllMocks();
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  scopes.splice(0).forEach((s) => s.destroy());
  vi.unstubAllGlobals();
});
const resource = { kind: 'workspace', id: 'file-private' } as const;

function initialSharingSnapshot(): ResourceSharingSnapshot {
  return {
    access: {
      resource,
      capabilities: {
        canView: true,
        canEdit: true,
        canManageAccess: true,
        canTransfer: false,
        canTrash: false,
        canRestore: false,
        canExport: true,
        canCreateChild: false,
      },
      sources: [
        {
          kind: 'admin',
          resource: { kind: 'team', id: 'team' },
          level: 'view',
        },
        {
          kind: 'project-grant',
          resource: { kind: 'project', id: 'project' },
          level: 'edit',
        },
      ],
      authorizationVersion: 'initial',
    },
    grants: [
      { id: 'grant', resource, userId: 'guest', level: 'view', revision: 1 },
    ],
    invitations: [],
    administratorAccess: { teamId: 'team', automaticView: true },
    link: {
      resource,
      mode: 'any-authenticated-with-link',
      level: 'view',
      revision: 1,
      url: '/workspace/file-private?linkId=old',
    },
  };
}

/** A dialog moves focus into itself on the frame after it opens; a person
 * never acts inside it sooner, so a test waits for that before going on. */
async function focusedDialog(name: string): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name });
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true),
  );
  return dialog;
}

function fixture(
  surface:
    'share' | 'request' | 'denied-editor' | 'project' | 'invitation' = 'share',
  shareSurface?: ReactNode,
) {
  const fake = createFakeWorkspaceCatalog();
  let eventListener: () => void = () => {};
  vi.mocked(fake.catalog.subscribe).mockImplementation((listener) => {
    eventListener = listener;
    return () => {};
  });
  let snapshot = initialSharingSnapshot();
  const calls: { path: string; input: unknown }[] = [];
  const handlers = new Map<
    string,
    (input: unknown) => unknown | Promise<unknown>
  >();
  handlers.set('sharing/inspect', () => snapshot);
  handlers.set('sharing/details', () => ({
    sharing: snapshot,
    audience: { kind: 'workspace', access: 'invited-only' },
    people: [{ userId: 'guest', displayName: 'Guest designer', avatar: null }],
  }));
  handlers.set('sharing/accessRequests/list', () => ({
    items: [],
    next: null,
  }));
  handlers.set('sharing/revoke', () => {
    snapshot = { ...snapshot, grants: [] };
    return snapshot;
  });
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.example.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      const req = new Request(request);
      const path = new URL(req.url).pathname.replace('/rpc/', '');
      const body: unknown = await req.json();
      const input =
        body && typeof body === 'object' && 'json' in body
          ? body.json
          : undefined;
      calls.push({ path, input });
      const handler = handlers.get(path);
      if (!handler) throw new Error(`Unexpected transport ${path}`);
      const value = await handler(input);
      return value instanceof Response ? value : Response.json({ json: value });
    },
  });
  scopes.push(scope);
  const runtime = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const service = {
    createWorkspaceCatalog: async () => fake.catalog,
    getHostedRuntime: () => runtime,
    queryOptions: {
      retry: false as const,
      networkMode: 'always' as const,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
    },
    mutationOptions: { retry: false as const, networkMode: 'always' as const },
  };
  if (
    surface === 'denied-editor' ||
    surface === 'project' ||
    surface === 'invitation'
  ) {
    realtime.deny = surface === 'denied-editor';
    window.history.replaceState(
      null,
      '',
      surface === 'project'
        ? '/project/project-private'
        : surface === 'invitation'
          ? '/invitations?token=private-token'
          : '/workspace/file-private',
    );
    const local = createTestProductServices();
    const view = render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            auth: signedInProductAuth(),
            agent: local.agent,
            workspacePreview: local.workspacePreview,
            workspaceCatalog: service,
          },
        })}
      />,
    );
    return {
      view,
      calls,
      handlers,
      scope,
      client,
      fake,
      user: userEvent.setup(),
      setSnapshot: (value: ResourceSharingSnapshot) => {
        snapshot = value;
      },
      snapshot: () => snapshot,
      emit: () => eventListener(),
    };
  }
  const view = render(
    <OverlayProvider>
      <QueryClientProvider client={client}>
        <RouterProvider>
          <WorkspaceCatalogProvider
            service={{
              createWorkspaceCatalog: async () => fake.catalog,
              getHostedRuntime: () => runtime,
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
              {surface === 'share' ? (
                (shareSurface ?? (
                  <ShareDialog resource={resource} onClose={vi.fn()} />
                ))
              ) : (
                <AccessRequestScreen resource={resource} />
              )}{' '}
            </RequireWorkspaceCatalog>
          </WorkspaceCatalogProvider>
        </RouterProvider>
      </QueryClientProvider>
    </OverlayProvider>,
  );
  return {
    view,
    calls,
    handlers,
    scope,
    client,
    fake,
    user: userEvent.setup(),
    setSnapshot: (value: ResourceSharingSnapshot) => {
      snapshot = value;
    },
    snapshot: () => snapshot,
    emit: () => eventListener(),
  };
}
it('keeps a new edit invitation pending while resending and canceling a separate view invitation', async () => {
  const f = fixture();
  const pendingView = {
    id: 'pending-view',
    resource,
    email: 'pending@example.test',
    level: 'view' as const,
    teamRole: null,
    status: 'pending' as const,
    createdAt: 1,
    expiresAt: 1900000000000,
    invitedBy: 'owner',
  };
  f.setSnapshot({ ...f.snapshot(), invitations: [pendingView] });
  f.handlers.set('sharing/invitations/resend', () => pendingView);
  f.handlers.set('sharing/invitations/cancel', () => {
    const canceled = { ...pendingView, status: 'canceled' as const };
    f.setSnapshot({
      ...f.snapshot(),
      invitations: f
        .snapshot()
        .invitations.map((invite) =>
          invite.id === pendingView.id ? canceled : invite,
        ),
    });
    return canceled;
  });
  f.handlers.set('sharing/invitations/create', (input) => {
    const value = input as { email: string; level: 'edit' };
    const invitation = {
      id: 'invite',
      resource,
      email: value.email,
      level: value.level,
      teamRole: null,
      status: 'pending' as const,
      createdAt: 1,
      expiresAt: 1900000000000,
      invitedBy: 'owner',
    };
    f.setSnapshot({
      ...f.snapshot(),
      invitations: [...f.snapshot().invitations, invitation],
    });
    return invitation;
  });
  await f.user.click(
    await screen.findByRole('button', { name: 'Invite by email' }),
  );
  await f.user.type(
    screen.getByRole('textbox', { name: 'Email address' }),
    'guest@example.test',
  );
  await chooseOption(
    f.user,
    screen.getByRole('combobox', { name: 'Access' }),
    'Can edit',
  );
  await f.user.click(screen.getByRole('button', { name: 'Send invitation' }));
  await screen.findByText('guest@example.test');
  expect(
    f.calls.find((c) => c.path === 'sharing/invitations/create')?.input,
  ).toEqual({ resource, email: 'guest@example.test', level: 'edit' });
  expect(screen.getByText('pending · Can edit')).toBeTruthy();

  const pendingRow = (await screen.findByText('pending@example.test')).closest(
    'li',
  );
  if (!pendingRow) throw new Error('Pending invitation row was not rendered');
  const viewInvitation = within(pendingRow);
  await f.user.click(viewInvitation.getByRole('button', { name: 'Resend' }));
  const cancel = viewInvitation.getByRole<HTMLButtonElement>('button', {
    name: 'Cancel invitation',
  });
  await waitFor(() => expect(cancel.disabled).toBe(false));
  await f.user.click(cancel);
  expect(await screen.findByText('canceled · Can view')).toBeVisible();
  expect(screen.getByText('pending · Can edit')).toBeVisible();
  expect(
    f.calls.filter((call) =>
      ['sharing/invitations/resend', 'sharing/invitations/cancel'].includes(
        call.path,
      ),
    ),
  ).toEqual([
    {
      path: 'sharing/invitations/resend',
      input: { resource, invitationId: pendingView.id },
    },
    {
      path: 'sharing/invitations/cancel',
      input: { resource, invitationId: pendingView.id },
    },
  ]);
  expect(
    f.calls.some((call) => call.path === 'sharing/invitations/accept'),
  ).toBe(false);
  expect(f.calls.some((call) => call.path.startsWith('teams/'))).toBe(false);
});
it('copies a signed-in link, reads its replacement and retires the private sharing scope', async () => {
  getClientHost().publicApplicationOrigin = () => 'https://design.example.test';
  const f = fixture();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await f.user.click(await screen.findByRole('button', { name: 'Copy link' }));
  await screen.findByText('Link copied');
  const oldUrl =
    'https://design.example.test/workspace/file-private?linkId=old';
  const replacementUrl =
    'https://design.example.test/workspace/file-private?linkId=replacement';
  expect(copy.mock.calls).toEqual([[oldUrl]]);
  expect(
    (
      screen.getByRole('textbox', {
        name: 'Current sharing link',
      }) as HTMLInputElement
    ).value,
  ).toBe(oldUrl);

  f.handlers.set('sharing/links/update', () => {
    const link = {
      ...f.snapshot().link!,
      level: 'edit' as const,
      revision: 2,
      url: '/workspace/file-private?linkId=replacement',
    };
    f.setSnapshot({ ...f.snapshot(), link });
    return link;
  });
  await screen.findByText('Team administrators');
  await chooseOption(
    f.user,
    screen.getByRole('combobox', { name: 'Link permission' }),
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
    ).toBe(replacementUrl),
  );
  const copyReplacement = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Copy link',
  });
  await waitFor(() => expect(copyReplacement.disabled).toBe(false));
  await f.user.click(copyReplacement);
  await waitFor(() =>
    expect(copy.mock.calls).toEqual([[oldUrl], [replacementUrl]]),
  );
  expect(screen.getByText('Anyone with the link, signed in')).toBeVisible();
  expect(screen.getByText(/Owners and admins can always edit/)).toBeTruthy();

  await screen.findByText('Guest designer');
  act(() => f.scope.destroy());
  expect(screen.queryByText('Guest designer')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Invite by email' })).toBeNull();
  expect(
    screen.queryByRole('textbox', { name: 'Current sharing link' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
  expect(
    screen.getByText(/Sharing is unavailable for this session/),
  ).toBeTruthy();
});
it('remote access changes retire actionable grants and discard an open invite draft', async () => {
  const f = fixture();
  await f.user.click(
    await screen.findByRole('button', { name: 'Invite by email' }),
  );
  await f.user.type(
    screen.getByRole('textbox', { name: 'Email address' }),
    'old@example.test',
  );
  const before = f.snapshot();
  f.setSnapshot({
    ...before,
    access: {
      ...before.access,
      capabilities: {
        ...before.access.capabilities,
        canManageAccess: false,
        canEdit: false,
      },
      sources: [
        {
          kind: 'admin',
          resource: { kind: 'team', id: 'team' },
          level: 'view',
        },
      ],
    },
    grants: [],
    invitations: [],
    link: null,
  });
  act(() => f.emit());
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Send invitation' }),
    ).toBeNull(),
  );
  expect(screen.queryByRole('button', { name: 'Invite by email' })).toBeNull();
  expect(screen.getByText('Your access: Can view')).toBeTruthy();
});
it('does not invent request eligibility from a resource ID and retries failed eligibility reads', async () => {
  const f = fixture('request');
  f.handlers.set('sharing/accessRequests/availability', () =>
    Response.json(
      {
        json: {
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: 'unavailable',
        },
      },
      { status: 500 },
    ),
  );
  await screen.findByText('Could not check whether access can be requested.');
  expect(screen.queryByRole('button', { name: 'Request access' })).toBeNull();
  f.handlers.set('sharing/accessRequests/availability', () => ({
    canRequest: false,
    request: null,
  }));
  await f.user.click(
    screen.getByRole('button', { name: 'Retry access check' }),
  );
  await screen.findByText('Access cannot be requested for this resource.');
  expect(screen.queryByRole('button', { name: 'Request access' })).toBeNull();
  expect(screen.queryByText('Guest designer')).toBeNull();
});
it('shows denied and pending requests without private names or optimistic approval', async () => {
  const f = fixture('request');
  let request: AccessRequest = {
    id: 'request',
    resource,
    userId: 'test-user',
    level: 'view',
    status: 'denied',
    createdAt: 1,
    resolvedAt: 2,
  };
  f.handlers.set('sharing/accessRequests/availability', () => ({
    canRequest: true,
    request,
  }));
  f.handlers.set('sharing/accessRequests/create', () => {
    request = {
      ...request,
      status: 'pending',
      level: 'edit',
      resolvedAt: null,
    };
    return request;
  });
  await screen.findByText(/previous request was declined/);
  await chooseOption(
    f.user,
    screen.getByRole('combobox', { name: 'Requested access' }),
    'Can edit',
  );
  await f.user.click(screen.getByRole('button', { name: 'Request access' }));
  await screen.findByText('Your request for edit access is pending.');
  expect(screen.queryByRole('button', { name: 'Request access' })).toBeNull();
  expect(
    f.calls.find((c) => c.path === 'sharing/accessRequests/create')?.input,
  ).toEqual({ resource, level: 'edit' });
});
it('keeps administrator and inherited access visible through direct grant refusal and retry', async () => {
  const f = fixture();
  expect(await screen.findByText('Team administrators')).toBeVisible();
  expect(screen.getByText('Access inherited from project')).toBeVisible();
  expect(screen.getByText('Anyone with the link, signed in')).toBeVisible();
  const administrators = screen.getByRole('group', {
    name: 'Team administrators',
  });
  expect(
    within(administrators).queryByRole('button', { name: /remove/i }),
  ).toBeNull();
  const removeGrant = f.handlers.get('sharing/revoke')!;
  f.handlers.set('sharing/revoke', () =>
    Response.json(
      { json: { code: 'FORBIDDEN', status: 403, message: 'denied' } },
      { status: 403 },
    ),
  );
  await f.user.click(
    await screen.findByRole('button', {
      name: 'Remove direct grant for Guest designer',
    }),
  );
  await screen.findByText(/Access could not be updated/);
  expect(screen.getByText('Guest designer')).toBeTruthy();
  await f.user.click(screen.getByRole('button', { name: 'Refresh access' }));
  f.handlers.set('sharing/revoke', removeGrant);
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'Remove direct grant for Guest designer',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  await f.user.click(
    screen.getByRole('button', {
      name: 'Remove direct grant for Guest designer',
    }),
  );
  await screen.findByText('No direct grants.');
  expect(
    screen.queryByRole('button', {
      name: 'Remove direct grant for Guest designer',
    }),
  ).toBeNull();
  expect(screen.getByText('Access inherited from project')).toBeVisible();
  expect(f.calls.filter((call) => call.path === 'sharing/revoke')).toEqual([
    { path: 'sharing/revoke', input: { resource, grantId: 'grant' } },
    { path: 'sharing/revoke', input: { resource, grantId: 'grant' } },
  ]);
  expect(f.calls.some((call) => call.path.startsWith('teams/'))).toBe(false);
});

it('actual editor access-denied route reaches the server-authored request workflow', async () => {
  const f = fixture('denied-editor');
  f.handlers.set('sharing/accessRequests/availability', () => ({
    canRequest: true,
    request: null,
  }));
  await screen.findByRole('button', { name: 'Request access' });
  expect(
    f.calls.find((c) => c.path === 'sharing/accessRequests/availability')
      ?.input,
  ).toEqual({ resource });
  expect(screen.queryByText('Guest designer')).toBeNull();
});
it('actual hosted project toolbar opens Share without using a team directory', async () => {
  const f = fixture('project');
  f.handlers.set('catalog/projects/get', () => ({
    id: 'project-private',
    name: 'Private design project',
    teamId: 'team',
    description: '',
    teamAccess: 'invited-only',
    revision: 1,
    createdBy: null,
    updatedBy: null,
    createdAt: 1,
    updatedAt: 1,
    sortKey: 'a',
    trashedAt: null,
    capabilities: f.snapshot().access.capabilities,
  }));
  await f.user.click(
    await screen.findByRole('button', { name: 'Share project' }),
  );
  await screen.findByRole('dialog', { name: 'Share' });
  expect(f.calls.find((c) => c.path === 'sharing/details')?.input).toEqual({
    resource: { kind: 'project', id: 'project-private' },
  });
  expect(f.calls.some((c) => c.path.startsWith('teams/members'))).toBe(false);
  await f.user.keyboard('{Escape}');
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Share' })).toBeNull(),
  );
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Share project' }),
  );
});
it('approves and denies resource requests without calling team membership commands', async () => {
  const f = fixture();
  const requests: AccessRequest[] = [
    {
      id: 'approve',
      resource,
      userId: 'guest',
      level: 'edit',
      status: 'pending',
      createdAt: 1,
      resolvedAt: null,
    },
    {
      id: 'deny',
      resource,
      userId: 'guest',
      level: 'view',
      status: 'pending',
      createdAt: 2,
      resolvedAt: null,
    },
  ];
  f.handlers.set('sharing/accessRequests/list', () => ({
    items: requests,
    next: null,
  }));
  f.handlers.set('sharing/accessRequests/approve', () => {
    requests[0] = { ...requests[0]!, status: 'approved', resolvedAt: 3 };
    return requests[0];
  });
  f.handlers.set('sharing/accessRequests/deny', () => {
    requests[1] = { ...requests[1]!, status: 'denied', resolvedAt: 3 };
    return requests[1];
  });
  await f.user.click(
    (await screen.findAllByRole('button', { name: 'Approve' }))[0]!,
  );
  await screen.findByText('approved · Requests edit access');
  await f.user.click(screen.getByRole('button', { name: 'Deny' }));
  await screen.findByText('denied · Requests view access');
  expect(f.calls.some((c) => c.path.startsWith('teams/'))).toBe(false);
});
it('keeps personal Drafts separate from administrator and team default access', async () => {
  const f = fixture();
  const sharing = {
    ...f.snapshot(),
    administratorAccess: null,
    access: {
      ...f.snapshot().access,
      sources: [{ kind: 'owner' as const, resource, level: 'edit' as const }],
    },
  };
  f.handlers.set('sharing/details', () => ({
    sharing,
    audience: null,
    people: [],
  }));
  await screen.findByText(
    'Personal Drafts are outside teams. Team administrators do not gain access to them.',
  );
  expect(screen.queryByRole('combobox', { name: 'Default access' })).toBeNull();
  expect(screen.queryByText('Team administrators')).toBeNull();
});

it.each(['expired', 'canceled'] as const)(
  'recipient landing shows %s without accepting on mount',
  async (status) => {
    const f = fixture('invitation');
    f.handlers.set('sharing/invitations/inspect', () => ({
      id: 'invite',
      resource,
      email: 'test@example.test',
      level: 'view',
      teamRole: null,
      status,
      createdAt: 1,
      expiresAt: 1,
      invitedBy: 'owner',
    }));
    await screen.findByText(
      `This invitation has ${status}. Ask the sender for a new invitation.`,
    );
    expect(
      screen.queryByRole('button', { name: 'Accept invitation' }),
    ).toBeNull();
    expect(f.calls.some((c) => c.path === 'sharing/invitations/accept')).toBe(
      false,
    );
    expect(window.location.search).not.toContain('private-token');
  },
);
it('recipient wrong-account refusal retries inspection and needs an explicit accept action', async () => {
  const f = fixture('invitation');
  f.handlers.set('sharing/invitations/inspect', () =>
    Response.json(
      { json: { code: 'FORBIDDEN', status: 403, message: 'denied' } },
      { status: 403 },
    ),
  );
  await screen.findByText(/invited, verified email address/);
  expect(
    screen.queryByRole('button', { name: 'Accept invitation' }),
  ).toBeNull();
  f.handlers.set('sharing/invitations/inspect', () => ({
    id: 'invite',
    resource,
    email: 'test@example.test',
    level: 'edit',
    teamRole: null,
    status: 'pending',
    createdAt: 1,
    expiresAt: 1900000000000,
    invitedBy: 'owner',
  }));
  f.handlers.set('sharing/invitations/accept', () =>
    Response.json(
      { json: { code: 'FORBIDDEN', status: 403, message: 'changed account' } },
      { status: 403 },
    ),
  );
  await f.user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('button', { name: 'Accept invitation' });
  expect(f.calls.some((c) => c.path === 'sharing/invitations/accept')).toBe(
    false,
  );
  await f.user.click(screen.getByRole('button', { name: 'Accept invitation' }));
  await screen.findByText(/invitation could not be accepted/);
  expect(
    f.calls.filter((c) => c.path === 'sharing/invitations/accept'),
  ).toHaveLength(1);
  expect(f.calls.some((c) => c.path.startsWith('teams/'))).toBe(false);
});

it('a retired in-flight invite never publishes success or old metadata into the new session', async () => {
  const f = fixture();
  let complete!: (value: unknown) => void;
  f.handlers.set(
    'sharing/invitations/create',
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  await f.user.click(
    await screen.findByRole('button', { name: 'Invite by email' }),
  );
  await f.user.type(
    screen.getByRole('textbox', { name: 'Email address' }),
    'old@example.test',
  );
  await f.user.click(screen.getByRole('button', { name: 'Send invitation' }));
  await waitFor(() => expect(complete).toBeTypeOf('function'));
  act(() => f.scope.destroy());
  await act(async () => {
    complete({
      id: 'late',
      resource,
      email: 'old@example.test',
      level: 'view',
      teamRole: null,
      status: 'pending',
      createdAt: 1,
      expiresAt: 1900000000000,
      invitedBy: 'owner',
    });
  });
  expect(screen.queryByText('old@example.test')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send invitation' })).toBeNull();
  expect(
    screen.getByText(/Sharing is unavailable for this session/),
  ).toBeTruthy();
});

it('an explicitly unavailable native public origin never falls back to the browser or API', async () => {
  getClientHost().publicApplicationOrigin = () => null;
  const f = fixture();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await screen.findByText(/Copying links is unavailable in this app/);
  expect(
    (screen.getByRole('button', { name: 'Copy link' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    screen.queryByRole('textbox', { name: 'Current sharing link' }),
  ).toBeNull();
  expect(copy).not.toHaveBeenCalled();
  expect(f.calls.some((c) => c.path.startsWith('teams/'))).toBe(false);
});
it('refuses incorrect link origin and resource values after independent server readbacks', async () => {
  getClientHost().publicApplicationOrigin = () => 'https://design.example.test';
  const f = fixture();
  const link = f.snapshot().link!;
  const badUrls = [
    'https://attacker.example/workspace/file-private?linkId=secret',
    '//attacker.example/workspace/file-private?linkId=secret',
    '/workspace/another-file?linkId=secret',
  ];
  for (const [index, url] of badUrls.entries()) {
    if (index > 0) {
      const restored = `/workspace/file-private?linkId=known-${index}`;
      f.setSnapshot({
        ...f.snapshot(),
        link: { ...link, revision: index * 2, url: restored },
      });
      act(() => f.emit());
      await waitFor(() => {
        expect(
          screen.getByRole<HTMLInputElement>('textbox', {
            name: 'Current sharing link',
          }).value,
        ).toBe(`https://design.example.test${restored}`);
        expect(
          screen.getByRole<HTMLButtonElement>('button', { name: 'Copy link' })
            .disabled,
        ).toBe(false);
      });
    }
    f.setSnapshot({
      ...f.snapshot(),
      link: { ...link, revision: index * 2 + 1, url },
    });
    if (index > 0) act(() => f.emit());
    await screen.findByText(/Copying links is unavailable in this app/);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Copy link' })
        .disabled,
    ).toBe(true);
    expect(
      screen.queryByRole('textbox', { name: 'Current sharing link' }),
    ).toBeNull();
  }
});
it('a clipboard completion after remote link rotation cannot report that the new link was copied', async () => {
  const f = fixture();
  let complete!: () => void;
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  await f.user.click(await screen.findByRole('button', { name: 'Copy link' }));
  f.setSnapshot({
    ...f.snapshot(),
    link: {
      ...f.snapshot().link!,
      revision: 2,
      url: '/workspace/file-private?linkId=new',
    },
  });
  act(() => f.emit());
  await waitFor(() =>
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Current sharing link',
        }) as HTMLInputElement
      ).value,
    ).toContain('linkId=new'),
  );
  await act(async () => complete());
  expect(screen.queryByText('Link copied')).toBeNull();
  expect(
    (screen.getByRole('button', { name: 'Copy link' }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});
it.each(['resolve', 'reject'] as const)(
  'retired clipboard %s publishes no success or failure in another session',
  async (outcome) => {
    const f = fixture();
    let complete!: (error?: Error) => void;
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(
      () =>
        new Promise<void>((resolve, reject) => {
          complete = (error) => (error ? reject(error) : resolve());
        }),
    );
    await f.user.click(
      await screen.findByRole('button', { name: 'Copy link' }),
    );
    act(() => f.scope.destroy());
    await act(async () =>
      complete(
        outcome === 'reject' ? new Error('clipboard refused') : undefined,
      ),
    );
    expect(screen.queryByText('Link copied')).toBeNull();
    expect(screen.queryByText(/Could not copy/)).toBeNull();
  },
);

it('a clipboard completion after the configured public origin changes cannot report success', async () => {
  let origin = 'https://first.example.test';
  getClientHost().publicApplicationOrigin = () => origin;
  const f = fixture();
  let complete!: () => void;
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  await f.user.click(await screen.findByRole('button', { name: 'Copy link' }));
  origin = 'https://second.example.test';
  await act(async () => complete());
  expect(copy).toHaveBeenCalledWith(
    'https://first.example.test/workspace/file-private?linkId=old',
  );
  expect(screen.queryByText('Link copied')).toBeNull();
  expect(screen.queryByText(/Could not copy/)).toBeNull();
});

it('editor Share traps nested tabs and restores both actual triggers after unfocused activation', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: resource.id });
  const f = fixture(
    'share',
    <WorkspaceDocProvider value={doc}>
      <TopBarShare />
    </WorkspaceDocProvider>,
  );
  try {
    const trigger = await screen.findByRole('button', { name: 'Share' });
    expect(document.activeElement).toBe(document.body);
    // Safari pointer activation opens buttons without giving them DOM focus.
    act(() => trigger.click());
    const invite = await screen.findByRole('button', {
      name: 'Invite by email',
    });
    await focusedDialog('Share');
    await f.user.click(invite);
    const dialog = await focusedDialog('Invite to resource');
    for (let tab = 0; tab < 8; tab++) {
      await f.user.tab();
      await waitFor(() =>
        expect(dialog.contains(document.activeElement)).toBe(true),
      );
    }
    await f.user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Invite to resource' }),
      ).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(invite));
    expect(screen.getByRole('dialog', { name: 'Share' })).toBeTruthy();
    await f.user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Share' })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  } finally {
    f.view.unmount();
    await doc.destroy();
  }
});

it('keeps every focused invitation control and refuses submission during each held sharing read', async () => {
  const f = fixture();
  const trigger = await screen.findByRole('button', {
    name: 'Invite by email',
  });
  await focusedDialog('Share');
  await f.user.click(trigger);
  const dialog = await focusedDialog('Invite to resource');
  const email = within(dialog).getByRole('textbox', {
    name: 'Email address',
  });
  const access = within(dialog).getByRole('combobox', { name: 'Access' });
  const send = within(dialog).getByRole('button', {
    name: 'Send invitation',
  });
  await f.user.type(email, 'invited@example.test');
  const readDetails = f.handlers.get('sharing/details')!;
  for (const focused of [email, access, send]) {
    act(() => focused.focus());
    const detailsReads = () =>
      f.calls.filter((call) => call.path === 'sharing/details');
    const readsBeforeRefresh = detailsReads().length;
    let finishRefresh!: () => void;
    const refreshing = new Promise<void>((resolve) => {
      finishRefresh = resolve;
    });
    f.handlers.set('sharing/details', async () => {
      await refreshing;
      return readDetails(undefined);
    });
    try {
      act(() => f.emit());
      await waitFor(() => {
        expect(detailsReads()).toHaveLength(readsBeforeRefresh + 1);
        expect(detailsReads().at(-1)?.input).toEqual({ resource });
      });
      await waitFor(() =>
        expect(trigger.getAttribute('aria-disabled')).toBe('true'),
      );
      // Real browsers retire focus to BODY when the focused control becomes disabled.
      expect(focused.matches(':disabled')).toBe(false);
      expect(document.activeElement).toBe(focused);
      expect(send.getAttribute('aria-disabled')).toBe('true');
      for (let tab = 0; tab < 8; tab++) {
        await f.user.tab();
        await waitFor(() =>
          expect(dialog.contains(document.activeElement)).toBe(true),
        );
      }
      await f.user.click(send);
      await f.user.keyboard('{Enter}');
      act(() => {
        dialog
          .querySelector('form')!
          .dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });
      expect(
        f.calls.some((call) => call.path === 'sharing/invitations/create'),
      ).toBe(false);
      expect(
        within(dialog)
          .getByRole('textbox', { name: 'Email address' })
          .getAttribute('value'),
      ).toBe('invited@example.test');
    } finally {
      await act(async () => finishRefresh());
    }
    await waitFor(() => expect(send.hasAttribute('aria-disabled')).toBe(false));
  }
});

it('nested invitation returns focus to its unavailable trigger while sharing refreshes', async () => {
  const f = fixture();
  const trigger = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'Invite by email',
  });
  await focusedDialog('Share');
  await f.user.click(trigger);
  let finishRefresh!: () => void;
  const refreshing = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  const readDetails = f.handlers.get('sharing/details')!;
  f.handlers.set('sharing/details', async () => {
    await refreshing;
    return readDetails(undefined);
  });
  act(() => f.emit());
  await waitFor(() =>
    expect(trigger.getAttribute('aria-disabled')).toBe('true'),
  );
  await f.user.keyboard('{Escape}');
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Invite to resource' }),
    ).toBeNull(),
  );
  expect(screen.getByRole('dialog', { name: 'Share' })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await f.user.keyboard('{Enter}');
  expect(
    screen.queryByRole('dialog', { name: 'Invite to resource' }),
  ).toBeNull();
  await f.user.click(trigger);
  expect(
    screen.queryByRole('dialog', { name: 'Invite to resource' }),
  ).toBeNull();
  expect(
    f.calls.some((call) => call.path === 'sharing/invitations/create'),
  ).toBe(false);
  await act(async () => finishRefresh());
  await waitFor(() =>
    expect(trigger.hasAttribute('aria-disabled')).toBe(false),
  );
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await f.user.click(trigger);
  expect(
    screen.getByRole('dialog', { name: 'Invite to resource' }),
  ).toBeTruthy();
});

it('labels a project grant as direct on that project and inherited only on a child file', async () => {
  const { AccessSources } = await import('@/features/sharing/ui/AccessSources');
  const snapshot = initialSharingSnapshot();
  const project = { kind: 'project' as const, id: 'project' };
  const view = render(
    <AccessSources
      sharing={{
        ...snapshot,
        access: {
          ...snapshot.access,
          resource: project,
          sources: [
            { kind: 'project-grant', resource: project, level: 'edit' },
          ],
        },
      }}
    />,
  );
  expect(screen.getByText('Direct project access')).toBeVisible();
  expect(screen.queryByText('Access inherited from project')).toBeNull();
  view.rerender(
    <AccessSources
      sharing={{
        ...snapshot,
        access: {
          ...snapshot.access,
          resource,
          sources: [
            { kind: 'project-grant', resource: project, level: 'edit' },
          ],
        },
      }}
    />,
  );
  expect(screen.getByText('Access inherited from project')).toBeVisible();
  expect(screen.queryByText('Direct project access')).toBeNull();
});

it('an existing admin invitation with stored view access explains the fixed team edit permission', async () => {
  const f = fixture('invitation');
  f.handlers.set('sharing/invitations/inspect', () => ({
    id: 'admin-invite',
    resource: { kind: 'team', id: 'team' },
    email: 'admin@example.test',
    level: 'view',
    teamRole: 'admin',
    status: 'pending',
    createdAt: 1,
    expiresAt: 1900000000000,
    invitedBy: 'owner',
  }));
  await screen.findByText(/with edit access/);
  expect(
    screen.getByText(/Owners and admins can edit all team projects and files/),
  ).toBeTruthy();
  expect(screen.queryByText(/with view access/)).toBeNull();
});
