import { webcrypto } from 'node:crypto';
import { transferableAbortController } from 'node:util';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createTeamSchema,
  updateTeamSchema,
  updateTeamMemberRoleSchema,
  teamManagementInputSchema,
  createTeamInvitationSchema,
  teamInvitationInputSchema,
  teamMemberInputSchema,
  transferTeamOwnershipSchema,
  prepareTeamAvatarSchema,
  type TeamRole,
  type TeamSummary,
  type ManagedTeamMember,
  type TeamManagementSnapshot,
  type BlockedTeamMember,
  type ResourceInvite,
} from '@repo/api-contracts';
import type { ProjectId, TeamId, UserId } from '@repo/workspace';
import { teamQueryKeys } from '@/features/teams/queries/useTeams';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { TeamPage } from '@/features/teams/ui/TeamPage';
import { TeamSwitcher } from '@/features/teams/ui/TeamSwitcher';
import {
  WorkspaceCatalogProvider,
  RequireWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { createFakeWorkspaceCatalog } from '../workspace-catalog/_fakeCatalog';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import { chooseOption } from '../../_helpers/chooseOption';

const io = vi.hoisted(() => ({ pick: vi.fn(), upload: vi.fn() }));
vi.mock('@/shared/images/pickAvatarImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/images/pickAvatarImage')>()),
  pickAvatarImage: io.pick,
}));
vi.mock('@/features/uploads/uploadStagedBytes', () => ({
  uploadStagedBytes: io.upload,
}));
vi.mock('react-easy-crop', () => ({
  default: ({
    onMediaLoaded,
    onCropAreaChange,
  }: {
    onMediaLoaded(): void;
    onCropAreaChange(crop: {
      x: number;
      y: number;
      width: number;
      height: number;
    }): void;
  }) => (
    <button
      type='button'
      onClick={() => {
        onMediaLoaded();
        onCropAreaChange({ x: 10, y: 20, width: 50, height: 50 });
      }}
    >
      Move photo
    </button>
  ),
}));
const revokedUrls: string[] = [];
const clients: QueryClient[] = [];
const scopes: ReturnType<typeof createHostedCatalogScope>[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('crypto', webcrypto);
  revokedUrls.length = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return `blob:team-${crypto.randomUUID()}`;
      }
      static revokeObjectURL(url: string) {
        revokedUrls.push(url);
      }
    },
  );
  const file = new File(['source'], 'team.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => new TextEncoder().encode('source').buffer,
  });
  io.pick.mockResolvedValue(file);
  io.upload.mockResolvedValue(undefined);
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
  clients.splice(0).forEach((client) => client.clear());
  scopes.splice(0).forEach((scope) => scope.destroy());
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function CurrentRoute() {
  const { route, navigate } = useNavigation();
  return (
    <>
      <output aria-label='Current route'>{JSON.stringify(route)}</output>
      <button onClick={() => navigate({ screen: 'drafts' })}>
        Open Drafts
      </button>
    </>
  );
}
function fixture(
  options: {
    role?: TeamRole;
    section?: string;
    empty?: boolean;
    local?: boolean;
    overview?: boolean;
    teamsEnabled?: boolean;
  } = {},
) {
  const fake = createFakeWorkspaceCatalog();
  const role = options.role ?? 'owner';
  let team: TeamSummary = {
    id: fake.team.id,
    name: 'Studio',
    description: 'Shared design work',
    avatar: null,
    createdBy: null,
    createdAt: 1,
    updatedAt: 1,
    authority: 'hosted',
    revision: 1,
    role,
    contentAccess: 'view',
    capabilities: {
      canView: true,
      canEdit: role === 'owner',
      canManageAccess: role !== 'member',
      canTransfer: role === 'owner',
      canTrash: role === 'owner',
      canRestore: false,
      canExport: true,
      canCreateChild: role !== 'member',
    },
  };
  const rows: ManagedTeamMember[] = [
    {
      member: {
        userId: 'test-user',
        displayName: 'You',
        avatar: null,
        email: 'you@example.test',
        role,
        contentAccess: 'view',
        joinedAt: 1,
      },
      commands: {
        allowedRoles: role === 'owner' ? ['owner'] : [],
        canSetContentAccess: role === 'owner',
        canRemove: false,
        canBlock: false,
        canTransferOwnership: false,
      },
    },
    {
      member: {
        userId: 'alice',
        displayName: 'Alice',
        avatar: null,
        email: 'alice@example.test',
        role: 'member',
        contentAccess: 'view',
        joinedAt: 1,
      },
      commands: {
        allowedRoles:
          role === 'owner'
            ? ['owner', 'admin', 'member']
            : role === 'admin'
              ? ['member']
              : [],
        canSetContentAccess: role !== 'member',
        canRemove: role !== 'member',
        canBlock: role !== 'member',
        canTransferOwnership: role === 'owner',
      },
    },
  ];
  const blocked: BlockedTeamMember[] = [];
  const invitations: ResourceInvite[] = [
    {
      id: 'invite-1',
      resource: { kind: 'team', id: team.id },
      email: 'invited@example.test',
      level: 'view',
      teamRole: 'member',
      status: 'pending',
      expiresAt: 1800000000000,
      createdAt: 1,
      invitedBy: 'test-user',
    },
  ];
  const calls: { path: string; input: unknown }[] = [];
  const handlers = new Map<
    string,
    (input: unknown) => unknown | Promise<unknown>
  >();
  let snapshot: BrowserAuthSnapshot =
    signedInProductAuth().session.getSnapshot();
  const listeners = new Set<() => void>();
  const session = {
    ...signedInProductAuth().session,
    getSnapshot: () => snapshot,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.example.test',
    session,
    fetch: async (request) => {
      const req = new Request(request);
      const path = new URL(req.url).pathname.replace('/rpc/', '');
      const body: unknown = req.method === 'GET' ? undefined : await req.json();
      const input =
        body && typeof body === 'object' && 'json' in body
          ? body.json
          : undefined;
      calls.push({ path, input });
      const handler = handlers.get(path);
      if (!handler) throw new Error(`Unstubbed transport: ${path}`);
      const result = await handler(input);
      return result instanceof Response
        ? result
        : Response.json({ json: result });
    },
  });
  scopes.push(scope);
  let ownerCount = 1;
  handlers.set('teams/get', () => team);
  handlers.set('teams/avatar/prepare', (value) => {
    const input = prepareTeamAvatarSchema.parse(value);
    return {
      operationId: input.operationId,
      uploadId: 'staged-team',
      url: '/rpc/uploads/staged-team',
      capabilities: {
        maxBodyBytes: 20,
        creationWithUpload: true,
        maxImageBytes: 10485760,
      },
    };
  });
  handlers.set('teams/avatar/finalize', () => ({ state: 'published', team }));
  handlers.set('teams/avatar/status', () => ({ state: 'pending' }));
  handlers.set('teams/avatar/cancel', () => ({ state: 'cancelled' }));
  handlers.set('teams/management/get', (value) => {
    const input = teamManagementInputSchema.parse(value);
    return {
      team,
      activeOwnerCount: ownerCount,
      canLeave: team.role !== 'owner' || ownerCount > 1,
      members: {
        items: rows.filter(
          (row) =>
            !input.members.search ||
            row.member.displayName
              ?.toLowerCase()
              .includes(input.members.search.toLowerCase()),
        ),
        next: null,
      },
      blocked: team.capabilities.canManageAccess
        ? { items: blocked, next: null }
        : null,
    };
  });
  handlers.set('teams/update', (value) => {
    const input = updateTeamSchema.parse(value);
    team = { ...team, ...input, revision: team.revision + 1 };
    return team;
  });
  handlers.set('teams/members/updateRole', (value) => {
    const input = updateTeamMemberRoleSchema.parse(value);
    const row = rows.find((row) => row.member.userId === input.memberId)!;
    row.member = {
      ...row.member,
      role: input.role,
      contentAccess: input.contentAccess,
    };
    return row.member;
  });
  for (const operation of ['remove', 'block', 'unblock'])
    handlers.set(`teams/members/${operation}`, (value) => {
      const input = teamMemberInputSchema.parse(value);
      const index = rows.findIndex(
        (row) => row.member.userId === input.memberId,
      );
      if (operation === 'unblock')
        blocked.splice(
          blocked.findIndex((row) => row.userId === input.memberId),
          1,
        );
      else {
        const row = rows.splice(index, 1)[0]!;
        if (operation === 'block')
          blocked.push({
            userId: row.member.userId,
            displayName: row.member.displayName,
            avatar: null,
            canUnblock: true,
          });
      }
      return { ok: true };
    });
  handlers.set('teams/invitations/list', () => ({
    items: invitations,
    next: null,
  }));
  handlers.set('teams/invitations/create', (value) => {
    const input = createTeamInvitationSchema.parse(value);
    const invite: ResourceInvite = {
      ...invitations[0]!,
      id: 'invite-new',
      email: input.email,
      teamRole: input.role,
      level: input.contentAccess,
      status: 'pending',
    };
    invitations.push(invite);
    return invite;
  });
  handlers.set('teams/invitations/resend', (value) => {
    const { invitationId } = teamInvitationInputSchema.parse(value);
    const invite = invitations.find((row) => row.id === invitationId)!;
    invite.expiresAt += 60000;
    return invite;
  });
  handlers.set('teams/invitations/cancel', (value) => {
    const { invitationId } = teamInvitationInputSchema.parse(value);
    const invite = invitations.find((row) => row.id === invitationId)!;
    invite.status = 'canceled';
    return invite;
  });
  handlers.set('teams/transferOwnership', (value) => {
    const input = transferTeamOwnershipSchema.parse(value);
    rows.find((row) => row.member.userId === input.successorId)!.member.role =
      'owner';
    team = {
      ...team,
      role: 'member',
      capabilities: {
        ...team.capabilities,
        canManageAccess: false,
        canTransfer: false,
      },
    };
    return team;
  });
  handlers.set('teams/leave', () => ({ ok: true }));
  handlers.set('teams/create', (value) => {
    const input = createTeamSchema.parse(value);
    team = { ...team, id: 'actual-created-id', name: input.name };
    return team;
  });
  vi.mocked(fake.catalog.listTeams).mockImplementation(async () =>
    options.empty
      ? []
      : [
          {
            ...team,
            id: team.id as TeamId,
            createdBy: team.createdBy as UserId | null,
          },
        ],
  );
  vi.mocked(fake.catalog.getCurrentTeam).mockResolvedValue(null);
  const runtime = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
    teamsEnabled: options.teamsEnabled ?? true,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider>
        <WorkspaceCatalogProvider
          service={{
            createWorkspaceCatalog: async () => fake.catalog,
            getHostedRuntime: () => (options.local ? undefined : runtime),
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
            {options.empty ? (
              <TeamSwitcher />
            ) : (
              <TeamPage
                teamId={fake.team.id}
                section={
                  options.overview ? undefined : (options.section ?? 'members')
                }
              />
            )}
            <CurrentRoute />
          </RequireWorkspaceCatalog>
        </WorkspaceCatalogProvider>
      </RouterProvider>
    </QueryClientProvider>,
  );
  return {
    view,
    user: userEvent.setup(),
    team: () => team,
    rows,
    blocked,
    invitations,
    calls,
    handlers,
    client,
    fake,
    scope,
    setOwnerCount: (count: number) => {
      ownerCount = count;
    },
    setAvatar: (url: string) => {
      team = { ...team, avatar: { url, revision: '1' } };
    },
    switchAccount: () => {
      snapshot = { status: 'unauthenticated' };
      listeners.forEach((fn) => fn());
    },
    refetch: () => client.invalidateQueries(),
  };
}

async function openCreateTeam(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('button', { name: /^Switch team:/ }),
  );
  await user.click(
    await screen.findByRole('menuitem', { name: 'Create team' }),
  );
}

it('owners manage invitations and administrators can change member access without granting roles', async () => {
  const owner = fixture({ section: 'invitations' });
  await screen.findByRole('heading', { name: 'Studio settings' });
  const ownerView = screen;
  expect(
    ownerView
      .getByRole('button', { name: 'Transfer ownership' })
      .hasAttribute('disabled'),
  ).toBe(false);
  const expiry = owner.invitations[0]!.expiresAt;
  await owner.user.click(
    await screen.findByRole('button', { name: 'Resend invitation' }),
  );
  await waitFor(() =>
    expect(owner.invitations[0]!.expiresAt).toBeGreaterThan(expiry),
  );
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Cancel invitation' })
        .hasAttribute('disabled'),
    ).toBe(false),
  );
  await owner.user.click(
    screen.getByRole('button', { name: 'Cancel invitation' }),
  );
  await screen.findByText('member · view · canceled');
  const canceledInviteStatus = owner.invitations[0]!.status;
  expect(canceledInviteStatus).toBe('canceled');

  const form = within(
    await screen.findByRole('form', { name: 'Invite a team member' }),
  );
  await chooseOption(
    owner.user,
    form.getByRole('combobox', { name: 'Invitation role' }),
    'Admin',
  );
  expect(form.getByText('Can edit all team content')).toBeTruthy();
  expect(
    form.queryByRole('combobox', { name: 'Default content access' }),
  ).toBeNull();
  await owner.user.type(
    form.getByRole('textbox', { name: 'Email' }),
    'new-admin@example.test',
  );
  await owner.user.click(form.getByRole('button', { name: 'Send invitation' }));
  await waitFor(() =>
    expect(owner.invitations).toContainEqual(
      expect.objectContaining({
        email: 'new-admin@example.test',
        teamRole: 'admin',
        level: 'edit',
      }),
    ),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Invitation result' }).textContent,
    ).toContain('new-admin@example.test'),
  );
  expect(
    (screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement).value,
  ).toBe('');
  await chooseOption(
    owner.user,
    form.getByRole('combobox', { name: 'Invitation role' }),
    'Member',
  );
  expect(
    form.getByRole('combobox', { name: 'Default content access' }),
  ).toBeTruthy();
  owner.view.unmount();
  const admin = fixture({ role: 'admin' });
  await screen.findByRole('form', { name: 'Manage Alice' });
  await screen.findByRole('heading', { name: 'Studio settings' });
  expect(screen.getByText(/Your role: admin/).textContent).toContain(
    'Can edit all team content',
  );
  const current = within(screen.getByRole('form', { name: 'Manage You' }));
  expect(current.getByText('Can edit (admin)')).toBeTruthy();
  expect(
    current.queryByRole('combobox', { name: 'Default content access' }),
  ).toBeNull();
  const adminView = screen;
  expect(adminView.queryByRole('button', { name: 'Make owner' })).toBeNull();
  expect(
    adminView.queryByRole('button', { name: 'Transfer ownership' }),
  ).toBeNull();
  expect(adminView.queryByRole('combobox', { name: 'Role' })).toBeNull();
  const alice = within(screen.getByRole('form', { name: 'Manage Alice' }));
  await chooseOption(
    admin.user,
    alice.getByRole('combobox', { name: 'Default content access' }),
    'Can edit',
  );
  await admin.user.click(alice.getByRole('button', { name: 'Save member' }));
  await waitFor(() =>
    expect(admin.calls).toContainEqual({
      path: 'teams/members/updateRole',
      input: {
        teamId: 'test-team',
        memberId: 'alice',
        role: 'member',
        contentAccess: 'edit',
      },
    }),
  );
});
it('promotion to admin has fixed edit access while demotion restores the editable member default', async () => {
  const app = fixture();
  const alice = within(
    await screen.findByRole('form', { name: 'Manage Alice' }),
  );
  await chooseOption(
    app.user,
    alice.getByRole('combobox', { name: 'Role' }),
    'Admin',
  );
  expect(alice.getByText('Can edit (admin)')).toBeTruthy();
  expect(
    alice.queryByRole('combobox', { name: 'Default content access' }),
  ).toBeNull();
  await app.user.click(alice.getByRole('button', { name: 'Save member' }));
  await waitFor(() => expect(app.rows[1]!.member.role).toBe('admin'));
  const updated = within(screen.getByRole('form', { name: 'Manage Alice' }));
  await chooseOption(
    app.user,
    updated.getByRole('combobox', { name: 'Role' }),
    'Member',
  );
  await chooseOption(
    app.user,
    updated.getByRole('combobox', { name: 'Default content access' }),
    'Can view',
  );
  await app.user.click(updated.getByRole('button', { name: 'Save member' }));
  await waitFor(() =>
    expect(app.rows[1]!.member).toMatchObject({
      role: 'member',
      contentAccess: 'view',
    }),
  );
});
it('last owner gets a successor requirement independent of the searched member page', async () => {
  const app = fixture();
  await screen.findByText(/last active owner/);
  await app.user.type(
    screen.getByRole('searchbox', { name: 'Search members' }),
    'Nobody',
  );
  await screen.findByText('No members match this search.');
  expect(
    screen.getByRole('button', { name: 'Leave team' }).hasAttribute('disabled'),
  ).toBe(true);
  expect(screen.getByText(/last active owner/)).toBeTruthy();
  await app.user.click(
    screen.getByRole('button', { name: 'Transfer ownership' }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Transfer ownership' }),
  );
  await app.user.click(await dialog.findByRole('radio', { name: 'Alice' }));
  await app.user.click(
    dialog.getByRole('button', { name: 'Confirm transfer' }),
  );
  await waitFor(() => expect(app.team().role).toBe('member'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
it('ordinary members can leave and see neither administration nor a privileged blocked directory', async () => {
  const app = fixture({ role: 'member' });
  await screen.findByRole('form', { name: 'Manage Alice' });
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Block' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Blocked people' })).toBeNull();
  await app.user.click(screen.getByRole('button', { name: 'Leave team' }));
  await app.user.click(screen.getByRole('button', { name: 'Confirm leave' }));
  await waitFor(() =>
    expect(screen.getByLabelText('Current route').textContent).toContain(
      'drafts',
    ),
  );
});
it('edits team name and description from the explicit route', async () => {
  const app = fixture({ section: 'general' });
  await screen.findByRole('textbox', { name: 'Team name' });
  await app.user.clear(screen.getByRole('textbox', { name: 'Team name' }));
  await app.user.type(
    screen.getByRole('textbox', { name: 'Team name' }),
    'Research',
  );
  await app.user.clear(screen.getByRole('textbox', { name: 'Description' }));
  await app.user.type(
    screen.getByRole('textbox', { name: 'Description' }),
    'Team research',
  );
  await app.user.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('heading', { name: 'Research settings' });
  expect(app.team().description).toBe('Team research');
  expect(app.calls).toContainEqual({
    path: 'teams/update',
    input: {
      teamId: 'test-team',
      name: 'Research',
      description: 'Team research',
    },
  });
});
it('block persists in the blocked directory and unblock does not recreate membership', async () => {
  const app = fixture();
  await screen.findByRole('form', { name: 'Manage Alice' });
  await app.user.click(screen.getByRole('button', { name: 'Block' }));
  expect(
    screen.getByText(/also prevents access through shared links/),
  ).toBeTruthy();
  await app.user.click(screen.getByRole('button', { name: 'Confirm block' }));
  await screen.findByRole('button', { name: 'Unblock' });
  expect(screen.queryByRole('form', { name: 'Manage Alice' })).toBeNull();
  await app.user.click(screen.getByRole('button', { name: 'Unblock' }));
  await app.user.click(screen.getByRole('button', { name: 'Confirm unblock' }));
  await waitFor(() => expect(app.blocked).toEqual([]));
  expect(app.rows.map((row) => row.member.userId)).toEqual(['test-user']);
});
it('remove states the distinct shared-link consequence', async () => {
  const app = fixture();
  await screen.findByRole('button', { name: 'Remove' });
  await app.user.click(screen.getByRole('button', { name: 'Remove' }));
  expect(
    screen.getByText(
      /Shared links and future invitations can still provide access/,
    ),
  ).toBeTruthy();
  await app.user.click(screen.getByRole('button', { name: 'Confirm remove' }));
  await waitFor(() =>
    expect(screen.queryByRole('form', { name: 'Manage Alice' })).toBeNull(),
  );
  expect(app.blocked).toEqual([]);
});
it('keeps the old member access after refusal and until the actual retry returns', async () => {
  const app = fixture({ role: 'admin' });
  const original = app.handlers.get('teams/members/updateRole')!;
  const queryKey = workspaceCatalogQueryKeys.resource([
    ...teamQueryKeys.team(app.scope.key, app.team().id),
    'management',
  ]);
  const committedAccess = () => {
    const [active] = app.client.getQueriesData<TeamManagementSnapshot>({
      queryKey,
      type: 'active',
    });
    return active?.[1]?.members.items.find(
      ({ member }) => member.userId === 'alice',
    )?.member.contentAccess;
  };
  app.handlers.set(
    'teams/members/updateRole',
    () => new Response('Denied', { status: 403 }),
  );
  const alice = within(
    await screen.findByRole('form', { name: 'Manage Alice' }),
  );
  await chooseOption(
    app.user,
    alice.getByRole('combobox', { name: 'Default content access' }),
    'Can edit',
  );
  await app.user.click(alice.getByRole('button', { name: 'Save member' }));
  await screen.findByText(/team could not be updated/);
  expect(committedAccess()).toBe('view');
  const pending = deferred<void>();
  app.handlers.set('teams/members/updateRole', async (input) => {
    await pending.promise;
    return original(input);
  });
  try {
    await app.user.click(alice.getByRole('button', { name: 'Save member' }));
    await waitFor(() =>
      expect(
        app.calls.filter((call) => call.path === 'teams/members/updateRole'),
      ).toHaveLength(2),
    );
    expect(
      alice.getByRole<HTMLButtonElement>('button', { name: 'Save member' })
        .disabled,
    ).toBe(true);
    expect(committedAccess()).toBe('view');
  } finally {
    await act(async () => pending.resolve());
  }
  await waitFor(() => {
    expect(committedAccess()).toBe('edit');
    const current = within(screen.getByRole('form', { name: 'Manage Alice' }));
    expect(
      current.getByRole('combobox', { name: 'Default content access' })
        .textContent,
    ).toBe('Can edit');
    expect(
      current.getByRole<HTMLButtonElement>('button', { name: 'Save member' })
        .disabled,
    ).toBe(true);
  });
});
it('a refused member change refreshes the team, so a member removed meanwhile goes', async () => {
  const app = fixture({ role: 'admin' });
  const remove = app.handlers.get('teams/members/remove')!;
  // Another owner removed Alice while this admin was editing her.
  app.handlers.set('teams/members/updateRole', async () => {
    await remove({ teamId: app.team().id, memberId: 'alice' });
    return new Response('Not found', { status: 404 });
  });
  const alice = within(
    await screen.findByRole('form', { name: 'Manage Alice' }),
  );
  await chooseOption(
    app.user,
    alice.getByRole('combobox', { name: 'Default content access' }),
    'Can edit',
  );
  await app.user.click(alice.getByRole('button', { name: 'Save member' }));
  await screen.findByText(/team could not be updated/);
  await waitFor(() =>
    expect(screen.queryByRole('form', { name: 'Manage Alice' })).toBeNull(),
  );
});
it('member and invitation reads expose actionable failure and retry', async () => {
  const app = fixture({ section: 'invitations' });
  const original = app.handlers.get('teams/invitations/list')!;
  app.handlers.set(
    'teams/invitations/list',
    () => new Response('Offline', { status: 503 }),
  );
  await screen.findByText(/Invitations could not load/);
  app.handlers.set('teams/invitations/list', original);
  await app.user.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('invited@example.test');
});
it('issues an invitation with view as the independent default content access', async () => {
  const app = fixture({ section: 'invitations', role: 'admin' });
  await screen.findByRole('textbox', { name: 'Email' });
  await app.user.type(
    screen.getByRole('textbox', { name: 'Email' }),
    'new@example.test',
  );
  await app.user.click(screen.getByRole('button', { name: 'Send invitation' }));
  await screen.findByText('new@example.test');
  expect(app.calls).toContainEqual({
    path: 'teams/invitations/create',
    input: {
      teamId: 'test-team',
      email: 'new@example.test',
      role: 'member',
      contentAccess: 'view',
    },
  });
});
it('creates from personal space with zero teams and navigates to the actual server team id', async () => {
  const app = fixture({ empty: true });
  const trigger = await screen.findByRole('button', {
    name: /^Switch team:/,
  });
  trigger.focus();
  await app.user.keyboard('{Enter}');
  expect(
    await screen.findByRole('menuitem', {
      name: 'Personal (current)',
    }),
  ).toBeTruthy();
  await app.user.click(screen.getByRole('menuitem', { name: 'Create team' }));
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create team' }),
  );
  expect(app.calls.some((call) => call.path === 'teams/create')).toBe(false);
  await app.user.type(
    dialog.getByRole('textbox', { name: 'Team name' }),
    'New studio',
  );
  await app.user.click(dialog.getByRole('button', { name: 'Create team' }));
  await waitFor(() =>
    expect(app.fake.catalog.setCurrentTeam).toHaveBeenCalledWith(
      'actual-created-id',
    ),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Current route').textContent).toContain(
      'actual-created-id',
    ),
  );
});
it('canceling creation while its response is pending prevents selection and navigation', async () => {
  const app = fixture({ empty: true });
  const pending = deferred<TeamSummary>();
  app.handlers.set('teams/create', () => pending.promise);
  await openCreateTeam(app.user);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create team' }),
  );
  await app.user.type(
    dialog.getByRole('textbox', { name: 'Team name' }),
    'Canceled',
  );
  await app.user.click(dialog.getByRole('button', { name: 'Create team' }));
  await waitFor(() =>
    expect(app.calls.some((call) => call.path === 'teams/create')).toBe(true),
  );
  await app.user.click(dialog.getByRole('button', { name: 'Cancel' }));
  await act(async () => pending.resolve({ ...app.team(), id: 'late-created' }));
  expect(app.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Current route').textContent).not.toContain(
    'late-created',
  );
});
it('new explicit navigation wins over delayed creation even after its server write succeeds', async () => {
  const app = fixture({ empty: true });
  const pending = deferred<TeamSummary>();
  app.handlers.set('teams/create', () => pending.promise);
  await openCreateTeam(app.user);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create team' }),
  );
  await app.user.type(
    dialog.getByRole('textbox', { name: 'Team name' }),
    'Delayed',
  );
  await app.user.click(dialog.getByRole('button', { name: 'Create team' }));
  await waitFor(() =>
    expect(app.calls.some((call) => call.path === 'teams/create')).toBe(true),
  );
  // Router intent changes can occur outside this mounted dialog (browser Back/Forward).
  act(() => {
    window.history.pushState(null, '', '/drafts');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await act(async () => pending.resolve({ ...app.team(), id: 'late-created' }));
  await waitFor(() =>
    expect(app.fake.catalog.setCurrentTeam).toHaveBeenCalledWith(
      'late-created',
    ),
  );
  expect(screen.getByLabelText('Current route').textContent).toContain(
    'drafts',
  );
});
it('retired account cannot publish a delayed Team read or select a created Team', async () => {
  const app = fixture({ empty: true });
  const pending = deferred<TeamSummary>();
  app.handlers.set('teams/create', () => pending.promise);
  await openCreateTeam(app.user);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create team' }),
  );
  await app.user.type(
    dialog.getByRole('textbox', { name: 'Team name' }),
    'Old account',
  );
  await app.user.click(dialog.getByRole('button', { name: 'Create team' }));
  await waitFor(() =>
    expect(app.calls.some((call) => call.path === 'teams/create')).toBe(true),
  );
  act(() => app.switchAccount());
  await act(async () =>
    pending.resolve({ ...app.team(), id: 'old-account-team' }),
  );
  expect(app.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Current route').textContent).not.toContain(
    'old-account-team',
  );
});
it('absence of hosted runtime does not manufacture Team management capability', async () => {
  fixture({ local: true });
  await screen.findByText(/administration is available for hosted teams/);
  expect(
    screen.queryByRole('button', { name: 'Transfer ownership' }),
  ).toBeNull();
});

it('cancel during awaited invalidation prevents creation selection and route publication', async () => {
  const app = fixture({ empty: true });
  await openCreateTeam(app.user);
  const refresh =
    deferred<Awaited<ReturnType<typeof app.fake.catalog.listTeams>>>();
  vi.mocked(app.fake.catalog.listTeams).mockReturnValueOnce(refresh.promise);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create team' }),
  );
  await app.user.type(
    dialog.getByRole('textbox', { name: 'Team name' }),
    'Canceled refresh',
  );
  await app.user.click(dialog.getByRole('button', { name: 'Create team' }));
  await waitFor(() =>
    expect(app.fake.catalog.listTeams).toHaveBeenCalledTimes(2),
  );
  await app.user.click(dialog.getByRole('button', { name: 'Cancel' }));
  await act(async () => refresh.resolve([]));
  expect(app.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
});
it('retired account rejects delayed management data before it reaches query data', async () => {
  const app = fixture();
  const pending = deferred<TeamSummary>();
  app.handlers.set('teams/get', () => pending.promise);
  await waitFor(() =>
    expect(app.calls.some((call) => call.path === 'teams/get')).toBe(true),
  );
  act(() => app.switchAccount());
  await act(async () =>
    pending.resolve({ ...app.team(), name: 'Old account secret' }),
  );
  expect(screen.queryByText(/Old account secret/)).toBeNull();
  expect(
    app.client
      .getQueryCache()
      .getAll()
      .some((query) =>
        JSON.stringify(query.state.data)?.includes('Old account secret'),
      ),
  ).toBe(false);
});
it('uses authoritative owner count even when the current page contains no owners', async () => {
  const app = fixture();
  app.setOwnerCount(2);
  await app.user.type(
    await screen.findByRole('searchbox', { name: 'Search members' }),
    'Alice',
  );
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Leave team' })
        .hasAttribute('disabled'),
    ).toBe(false),
  );
  expect(screen.queryByText(/last active owner/)).toBeNull();
});
async function choosePhoto(app: ReturnType<typeof fixture>) {
  await app.user.click(
    await screen.findByRole('button', { name: 'Change team photo' }),
  );
  await app.user.click(
    await screen.findByRole('button', { name: 'Move photo' }),
  );
  return screen.getByRole('button', { name: 'Save photo' });
}
it('never shows the browser’s own text when the Team photo picker fails', async () => {
  const app = fixture({ section: 'general' });
  io.pick.mockRejectedValueOnce(
    new Error('NotReadableError: raw browser text'),
  );
  await app.user.click(
    await screen.findByRole('button', { name: 'Change team photo' }),
  );
  expect(
    await screen.findByText('Could not open this photo. Please try again.'),
  ).toBeTruthy();
  expect(screen.queryByText(/raw browser text/)).toBeNull();
});
it('uploads the crop through the captured Team API and scoped upload credentials', async () => {
  const app = fixture({ section: 'general' });
  const save = await choosePhoto(app);
  await app.user.click(save);
  await waitFor(() =>
    expect(
      app.calls.some((call) => call.path === 'teams/avatar/finalize'),
    ).toBe(true),
  );
  const finalize = app.calls.find(
    (call) => call.path === 'teams/avatar/finalize',
  );
  expect(finalize?.input).toMatchObject({
    teamId: 'test-team',
    crop: { x: 10, y: 20, width: 50, height: 50 },
  });
  expect(io.upload).toHaveBeenCalledWith(
    expect.objectContaining({
      url: 'https://api.example.test/rpc/uploads/staged-team',
      getAuthorization: expect.any(Function),
    }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Change team photo' }),
    ).toBeNull(),
  );
});
it('reconciles Team busy status then retries the same durable avatar operation', async () => {
  const app = fixture({ section: 'general' });
  const publish = app.handlers.get('teams/avatar/finalize')!;
  app.handlers.set('teams/avatar/finalize', () =>
    Response.json(
      {
        json: {
          defined: false,
          code: 'TEAM_AVATAR_BUSY',
          status: 429,
          message: 'Busy',
        },
      },
      { status: 429 },
    ),
  );
  await app.user.click(await choosePhoto(app));
  await screen.findByRole('button', { name: 'Retry save' });
  expect(app.calls.some((call) => call.path === 'teams/avatar/status')).toBe(
    true,
  );
  app.handlers.set('teams/avatar/finalize', publish);
  await app.user.click(screen.getByRole('button', { name: 'Retry save' }));
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Change team photo' }),
    ).toBeNull(),
  );
  expect(
    app.calls.filter((call) => call.path === 'teams/avatar/prepare'),
  ).toHaveLength(1);
  expect(
    app.calls.filter((call) => call.path === 'teams/avatar/finalize')[0]?.input,
  ).toEqual(
    app.calls.filter((call) => call.path === 'teams/avatar/finalize')[1]?.input,
  );
});
it('replays published avatar status after a lost finalize response without a second upload', async () => {
  const app = fixture({ section: 'general' });
  app.handlers.set(
    'teams/avatar/finalize',
    () => new Response('Lost response', { status: 503 }),
  );
  app.handlers.set('teams/avatar/status', () => ({
    state: 'published',
    team: app.team(),
  }));
  await app.user.click(await choosePhoto(app));
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Change team photo' }),
    ).toBeNull(),
  );
  expect(io.upload).toHaveBeenCalledTimes(1);
});
it('avatar refusal remains an error and never displays a successful photo change', async () => {
  const app = fixture({ section: 'general' });
  app.handlers.set('teams/avatar/finalize', () =>
    Response.json(
      {
        json: {
          defined: false,
          code: 'TEAM_ACCESS_DENIED',
          status: 403,
          message: 'Denied',
        },
      },
      { status: 403 },
    ),
  );
  await app.user.click(await choosePhoto(app));
  await screen.findAllByText(
    /This photo operation has ended\. Choose another photo\./,
  );
  expect(
    screen.getByRole('dialog', { name: 'Change team photo' }),
  ).toBeTruthy();
  expect(app.team().avatar).toBeNull();
  await app.user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
it('cancel stops late upload finalization and settles the server operation', async () => {
  const app = fixture({ section: 'general' });
  const upload = deferred<void>();
  io.upload.mockReturnValue(upload.promise);
  await app.user.click(await choosePhoto(app));
  await waitFor(() => expect(io.upload).toHaveBeenCalled());
  await app.user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await act(async () => upload.resolve());
  expect(app.calls.some((call) => call.path === 'teams/avatar/cancel')).toBe(
    true,
  );
  expect(app.calls.some((call) => call.path === 'teams/avatar/finalize')).toBe(
    false,
  );
});
it('account retirement during avatar upload prevents finalize and obsolete editor publication', async () => {
  const app = fixture({ section: 'general' });
  const upload = deferred<void>();
  io.upload.mockReturnValue(upload.promise);
  await app.user.click(await choosePhoto(app));
  await waitFor(() => expect(io.upload).toHaveBeenCalled());
  act(() => app.switchAccount());
  await act(async () => upload.resolve());
  expect(app.calls.some((call) => call.path === 'teams/avatar/finalize')).toBe(
    false,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('authenticated team images own and revoke scoped URLs while external avatars never send credentials', async () => {
  const app = fixture({ section: 'general' });
  const avatarUrl = '/rpc/teams/avatar/image/team/image';
  app.setAvatar(avatarUrl);
  app.handlers.set(
    'teams/avatar/image/team/image',
    () =>
      new Response(new Uint8Array([1]), {
        headers: { 'Content-Type': 'image/webp' },
      }),
  );
  const image = await screen.findByRole('img', { name: 'Team photo' });
  const src = image.getAttribute('src')!;
  expect(src).toMatch(/^blob:/);
  await act(async () => {
    await app.refetch();
  });
  await waitFor(() =>
    expect(
      screen.getByRole('img', { name: 'Team photo' }).getAttribute('src'),
    ).not.toBe(src),
  );
  const replacement = screen
    .getByRole('img', { name: 'Team photo' })
    .getAttribute('src')!;
  expect(replacement).toMatch(/^blob:/);
  expect(revokedUrls).toContain(src);
  expect(revokedUrls).not.toContain(replacement);
  const avatarQueryKey = workspaceCatalogQueryKeys.resource([
    ...teamQueryKeys.all(app.scope.key),
    'avatar',
    avatarUrl,
    '1',
  ]);
  expect(app.client.getQueryData(avatarQueryKey)).toBeDefined();
  app.view.unmount();
  expect(revokedUrls).toContain(replacement);
  await waitFor(() =>
    expect(app.client.getQueryData(avatarQueryKey)).toBeUndefined(),
  );
  const external = fixture({ section: 'general' });
  external.setAvatar('https://public.example.test/photo.webp');
  await screen.findByRole('img', { name: 'Team photo' });
  expect(
    external.calls.every((call) => !call.path.includes('photo.webp')),
  ).toBe(true);
});
it('refuses a Team photo response that is not a WebP avatar', async () => {
  const app = fixture({ section: 'general' });
  app.setAvatar('/rpc/teams/avatar/image/team/html');
  app.handlers.set(
    'teams/avatar/image/team/html',
    () =>
      new Response('<html></html>', {
        headers: { 'Content-Type': 'text/html' },
      }),
  );
  expect(await screen.findByText('Photo unavailable')).toBeTruthy();
  expect(screen.queryByRole('img', { name: 'Team photo' })).toBeNull();
});

it('catalog access-change events refresh management capabilities and retire revoked actions', async () => {
  const app = fixture();
  await screen.findByRole('button', { name: 'Transfer ownership' });
  app.team().role = 'member';
  app.team().capabilities.canTransfer = false;
  app.team().capabilities.canManageAccess = false;
  for (const row of app.rows)
    row.commands = {
      allowedRoles: [],
      canSetContentAccess: false,
      canRemove: false,
      canBlock: false,
      canTransferOwnership: false,
    };
  act(() => {
    vi.mocked(app.fake.catalog.subscribe).mock.calls[0]![0]();
  });
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Transfer ownership' }),
    ).toBeNull(),
  );
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
});

it.each(['admin', 'owner'] as const)(
  'discards a drafted %s promotion after owner-to-admin capability refresh',
  async (draftedRole) => {
    const app = fixture();
    const original = app.handlers.get('teams/members/updateRole')!;
    app.handlers.set('teams/members/updateRole', (value) => {
      const input = updateTeamMemberRoleSchema.parse(value);
      return input.role === 'member'
        ? original(value)
        : new Response('Denied', { status: 403 });
    });
    const before = within(
      await screen.findByRole('form', { name: 'Manage Alice' }),
    );
    await chooseOption(
      app.user,
      before.getByRole('combobox', { name: 'Role' }),
      draftedRole === 'admin' ? 'Admin' : 'Owner',
    );
    app.team().role = 'admin';
    app.team().capabilities.canTransfer = false;
    app.rows[1]!.commands = {
      ...app.rows[1]!.commands,
      allowedRoles: ['member'],
      canTransferOwnership: false,
    };
    act(() => vi.mocked(app.fake.catalog.subscribe).mock.calls[0]![0]());
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Transfer ownership' }),
      ).toBeNull(),
    );
    const alice = within(screen.getByRole('form', { name: 'Manage Alice' }));
    expect(alice.queryByRole('combobox', { name: 'Role' })).toBeNull();
    await chooseOption(
      app.user,
      alice.getByRole('combobox', { name: 'Default content access' }),
      'Can edit',
    );
    await app.user.click(alice.getByRole('button', { name: 'Save member' }));
    await waitFor(() =>
      expect(app.calls).toContainEqual({
        path: 'teams/members/updateRole',
        input: {
          teamId: 'test-team',
          memberId: 'alice',
          role: 'member',
          contentAccess: 'edit',
        },
      }),
    );
    await waitFor(() => expect(app.rows[1]!.member.contentAccess).toBe('edit'));
    expect(screen.queryByText(/team could not be updated/)).toBeNull();
  },
);

it.each(['remove', 'block'] as const)(
  'canceling deferred %s admits a new action and old completion cannot release its lock',
  async (operation) => {
    const app = fixture();
    const old = deferred<{ ok: true }>();
    const current = deferred<ManagedTeamMember['member']>();
    app.handlers.set(`teams/members/${operation}`, () => old.promise);
    app.handlers.set('teams/members/updateRole', () => current.promise);
    await app.user.click(
      await screen.findByRole('button', {
        name: operation === 'remove' ? 'Remove' : 'Block',
      }),
    );
    await app.user.click(
      screen.getByRole('button', { name: `Confirm ${operation}` }),
    );
    await waitFor(() =>
      expect(app.calls).toContainEqual({
        path: `teams/members/${operation}`,
        input: { teamId: 'test-team', memberId: 'alice' },
      }),
    );
    await app.user.click(screen.getByRole('button', { name: 'Cancel' }));
    const form = screen.getByRole('form', { name: 'Manage Alice' });
    const alice = within(form);
    await chooseOption(
      app.user,
      alice.getByRole('combobox', { name: 'Default content access' }),
      'Can edit',
    );
    await app.user.click(alice.getByRole('button', { name: 'Save member' }));
    await waitFor(() =>
      expect(
        app.calls.filter((call) => call.path === 'teams/members/updateRole'),
      ).toEqual([
        {
          path: 'teams/members/updateRole',
          input: {
            teamId: 'test-team',
            memberId: 'alice',
            role: 'member',
            contentAccess: 'edit',
          },
        },
      ]),
    );
    await act(async () => old.resolve({ ok: true }));
    await waitFor(() =>
      expect(app.client.getMutationCache().getAll()[0]!.state.status).toBe(
        'error',
      ),
    );
    expect(
      alice
        .getByRole('button', { name: 'Save member' })
        .hasAttribute('disabled'),
    ).toBe(true);
    // Submit directly to exercise the command lock independently of disabled controls.
    await act(async () => fireEvent.submit(form));
    expect(
      app.calls.filter((call) => call.path === 'teams/members/updateRole'),
    ).toHaveLength(1);
    expect(screen.queryByText(/team could not be updated/)).toBeNull();
    await act(async () => current.resolve(app.rows[1]!.member));
    await waitFor(() =>
      expect(
        alice
          .getByRole('button', { name: 'Save member' })
          .hasAttribute('disabled'),
      ).toBe(false),
    );
    await app.user.click(alice.getByRole('button', { name: 'Save member' }));
    await waitFor(() =>
      expect(
        app.calls.filter((call) => call.path === 'teams/members/updateRole'),
      ).toHaveLength(2),
    );
  },
);

it('an aborted avatar refetch releases its late blob and cannot replace a departed image', async () => {
  const app = fixture({ section: 'general' });
  app.setAvatar('/rpc/teams/avatar/image/team/late');
  const held = deferred<Response>();
  let loading = false;
  const webp = (bytes: number[]) =>
    new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'image/webp' },
    });
  app.handlers.set('teams/avatar/image/team/late', () =>
    loading ? held.promise : webp([1]),
  );
  const first = (
    await screen.findByRole('img', { name: 'Team photo' })
  ).getAttribute('src')!;
  const creates = vi.spyOn(URL, 'createObjectURL');
  loading = true;
  let refetch!: Promise<unknown>;
  act(() => {
    refetch = app.refetch();
  });
  await waitFor(() =>
    expect(
      app.calls.filter((call) => call.path === 'teams/avatar/image/team/late'),
    ).toHaveLength(2),
  );
  app.view.unmount();
  await act(async () => {
    held.resolve(webp([2]));
    await refetch;
  });
  expect(screen.queryByRole('img', { name: 'Team photo' })).toBeNull();
  expect(revokedUrls).toContain(first);
  for (const result of creates.mock.results)
    if (result.type === 'return') expect(revokedUrls).toContain(result.value);
});

it('team UX: unavailable sharing explains the connection without offering a broken creation form', async () => {
  const app = fixture({ empty: true, local: true });
  await app.user.click(
    await screen.findByRole('button', { name: /^Switch team:/ }),
  );
  await app.user.click(screen.getByRole('menuitem', { name: 'Create team' }));
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Team sharing unavailable' }),
  );
  expect(
    dialog.getByRole('heading', { name: /team sharing.*not.*enabled/i }),
  ).toBeTruthy();
  expect(dialog.queryByRole('textbox', { name: 'Team name' })).toBeNull();
  expect(app.calls.some((call) => call.path === 'teams/create')).toBe(false);
  await app.user.click(dialog.getByRole('button', { name: 'Got it' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('team UX: empty team offers a project in its route team even from personal space', async () => {
  const app = fixture({ overview: true });
  vi.mocked(app.fake.catalog.createProject).mockImplementation(
    async (input) => ({
      id: 'created-project' as ProjectId,
      teamId: input.teamId,
      name: input.name,
      sortKey: '1',
      createdBy: input.actorId,
      updatedBy: input.actorId,
      createdAt: input.at,
      updatedAt: input.at,
      trashedAt: null,
    }),
  );
  await screen.findByRole('heading', { name: 'Studio' });
  await app.user.click(
    await screen.findByRole('button', { name: 'New project' }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Create project' }),
  );
  await app.user.type(
    dialog.getByRole('textbox', { name: 'Project name' }),
    'Website',
  );
  await app.user.click(dialog.getByRole('button', { name: 'Create project' }));
  await waitFor(() =>
    expect(screen.getByLabelText('Current route').textContent).toContain(
      'created-project',
    ),
  );
  expect(app.fake.catalog.createProject).toHaveBeenCalledWith(
    expect.objectContaining({ teamId: 'test-team', name: 'Website' }),
  );
  expect(app.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
});

it('team UX: invitation entry on the team home uses the explicit team route', async () => {
  const app = fixture({ overview: true });
  await screen.findByRole('heading', { name: 'Studio' });
  await app.user.click(
    await screen.findByRole('button', { name: 'Invite people' }),
  );
  expect(screen.getByLabelText('Current route').textContent).toContain(
    'invitations',
  );
  expect(screen.getByLabelText('Current route').textContent).toContain(
    'test-team',
  );
});

it('team UX: view-only membership does not offer project creation or invitation commands', async () => {
  const app = fixture({ overview: true, role: 'member' });
  await screen.findByRole('heading', { name: 'Studio' });
  await waitFor(() =>
    expect(app.calls.some((call) => call.path === 'teams/get')).toBe(true),
  );
  expect(screen.queryByRole('button', { name: 'New project' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull();
  expect(await screen.findByText(/ask a team admin.*project/i)).toBeTruthy();
});

it('team UX: disabled server enrollment explains unavailability even for a readable shared catalog', async () => {
  const app = fixture({ empty: true, teamsEnabled: false });
  await openCreateTeam(app.user);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Team sharing unavailable' }),
  );
  expect(dialog.queryByRole('textbox', { name: 'Team name' })).toBeNull();
  expect(app.calls.some((call) => call.path === 'teams/create')).toBe(false);
});
