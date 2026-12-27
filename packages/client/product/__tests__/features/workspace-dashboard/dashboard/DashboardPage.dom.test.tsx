import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../../onboarding/_existingAccountRpc';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  ProjectId,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const location: WorkspaceLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
};

function project(id: string, name: string): Project {
  return {
    id: id as ProjectId,
    teamId: fakeTeamId,
    name,
    sortKey: id,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
  };
}

function workspace(id: string, name: string): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name,
    location,
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
    lastOpenedAt: 10,
  };
}

function renderDashboard(catalog: WorkspaceCatalog) {
  window.history.replaceState(null, '', '/');
  const localServices = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent: localServices.agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      })}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Dashboard page', () => {
  it('leaves Settings back to where they were opened, or by any row of the sidebar', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project(fakeProjectId, 'Launch'),
    ]);
    renderDashboard(fake.catalog);
    const sidebar = within(
      await screen.findByRole('navigation', { name: 'Dashboard navigation' }),
    );
    const row = (name: string | RegExp) =>
      sidebar.findByRole('button', { name });
    const current = async (name: string | RegExp) =>
      waitFor(async () =>
        expect((await row(name)).getAttribute('aria-current')).toBe('page'),
      );
    const openSettings = async () => {
      await user.click(await row('Account menu'));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Settings' }),
      );
      await screen.findByRole('heading', { level: 1, name: 'Settings' });
    };

    await user.click(await row('Recents'));
    await current('Recents');
    await openSettings();
    await user.click(screen.getByRole('button', { name: 'Close Settings' }));
    await current('Recents');
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Settings' }),
    ).toBeNull();

    for (const name of ['Home', 'Recents', /^Drafts/, 'Launch']) {
      await openSettings();
      // Settings is a page of its own: no row of the sidebar is the open one.
      expect(sidebar.queryByRole('button', { current: 'page' })).toBeNull();
      await user.click(await row(name));
      await current(name);
    }
  });

  it('has its places first, then Search and New file, then the projects', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project(fakeProjectId, 'Launch'),
    ]);
    renderDashboard(fake.catalog);
    const sidebar = within(
      await screen.findByRole('navigation', { name: 'Dashboard navigation' }),
    );

    const projects = within(
      await sidebar.findByRole('group', { name: 'Projects' }),
    );
    expect(
      await projects.findByRole('button', { name: 'Launch' }),
    ).toBeTruthy();
    expect(projects.queryByRole('button', { name: 'Home' })).toBeNull();
    expect(
      sidebar
        .getAllByRole('button')
        .slice(0, 6)
        .map((row) => row.querySelector('span')?.textContent),
    ).toEqual([
      'Home',
      'Recents',
      'Drafts',
      'Shared with me',
      'Search',
      'New file',
    ]);
    expect(
      sidebar.queryByRole('button', { name: /(collapse|expand) sidebar/i }),
    ).toBeNull();
  });

  it('shows projects beside Recents and pages an updated recent collection', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    let recentFiles = [workspace('atlas', 'Atlas')];
    fake.catalog.listProjects = vi.fn(async () => [
      project(fakeProjectId, 'Launch'),
    ]);
    fake.catalog.listWorkspaces = vi.fn(async (query) =>
      query.kind === 'recent' ? recentFiles : [],
    );

    renderDashboard(fake.catalog);

    // Recents fill the screen; projects live in the SIDEBAR, which is on
    // every dashboard screen: a project is one click from anywhere, not
    // only from a band on this one.
    const recents = await screen.findByRole('region', { name: 'Recents' });
    expect(await within(recents).findByText('Atlas')).toBeTruthy();
    const sidebar = screen.getByRole('navigation', {
      name: 'Dashboard navigation',
    });

    const home = within(sidebar).getByRole('button', { name: 'Home' });
    expect(home.getAttribute('aria-current')).toBe('page');
    const recentsButton = within(sidebar).getByRole('button', {
      name: 'Recents',
    });
    expect(recentsButton.getAttribute('aria-current')).toBeNull();
    expect(
      within(sidebar).queryByRole('button', { name: 'Favorites' }),
    ).toBeNull();
    const launch = within(sidebar).getByRole('button', { name: 'Launch' });
    expect(launch.getAttribute('aria-current')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull();
    // The account stands at the sidebar's foot; Settings are in its menu, not a row of their own.
    const account = within(sidebar).getByRole('button', {
      name: 'Account menu',
    });
    expect(within(account).getByText('test@crystal.local')).toBeTruthy();
    expect(
      launch.compareDocumentPosition(account) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(sidebar).queryByRole('button', { name: /^Settings/ }),
    ).toBeNull();
    // No route title in the bar: the prompt's question titles the page, and
    // the dashboard's bands are sections under it.
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /^hi\b.*what are we designing today\?/i,
      }),
    ).toBeTruthy();
    // The ways to start something come first, then what was opened lately.
    expect(
      screen
        .getByRole('list', { name: 'Quick actions' })
        .compareDocumentPosition(recents) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Dashboard' })).toBeNull();

    for (const name of ['Previous recent files', 'Next recent files'])
      expect(
        (within(recents).getByRole('button', { name }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);

    const notify = vi.mocked(fake.catalog.subscribe).mock.calls[0]?.[0];
    if (!notify) throw new Error('Expected the product catalog subscription');
    recentFiles = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) =>
      workspace(name.toLowerCase(), `File ${name}`),
    );
    act(() => notify());
    await within(recents).findByText('File A');
    const back = within(recents).getByRole('button', {
      name: 'Previous recent files',
    }) as HTMLButtonElement;
    const forward = within(recents).getByRole('button', {
      name: 'Next recent files',
    }) as HTMLButtonElement;
    expect(back.disabled).toBe(true);
    expect(forward.disabled).toBe(false);
    expect(within(recents).queryByText('File E')).toBeNull();
    await user.click(forward);
    expect(within(recents).getByText('File E')).toBeTruthy();
    expect(within(recents).queryByText('File A')).toBeNull();
    expect(forward.disabled).toBe(true);
    expect(back.disabled).toBe(false);
  });

  it('lists every opened file in Recents, drafts included, while a team is selected', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listTeams = vi.fn(async () => [
      {
        ...fake.team,
        description: null,
        avatar: null,
        authority: 'local' as const,
        role: null,
        contentAccess: null,
        capabilities: null,
      },
    ]);
    fake.catalog.listWorkspaces = vi.fn(async (query) =>
      query.kind !== 'recent'
        ? []
        : query.teamId === fake.team.id
          ? [workspace('team-file', 'Team file')]
          : [workspace('opened-draft', 'Opened draft')],
    );

    renderDashboard(fake.catalog);

    const recents = await screen.findByRole('region', { name: 'Recents' });
    expect(await within(recents).findByText('Opened draft')).toBeTruthy();
    expect(within(recents).getByText('Team file')).toBeTruthy();
  });

  it('keeps an empty collection visible with quick actions and project creation', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => []);
    fake.catalog.listWorkspaces = vi.fn(async () => []);

    renderDashboard(fake.catalog);

    expect(
      await screen.findByText('Files you open will appear here.'),
    ).toBeTruthy();
    const actions = await screen.findByRole('list', { name: 'Quick actions' });
    expect(
      within(actions).getByRole('button', { name: /New file/ }),
    ).toBeTruthy();
    expect(
      await within(actions).findByRole('button', { name: /New project/ }),
    ).toBeTruthy();
    expect(
      within(actions).getByRole('button', { name: /Import a file/ }),
    ).toBeTruthy();
    expect(
      within(actions).getByRole('button', { name: /Import from web/ }),
    ).toBeTruthy();

    // The corner keeps Import and the page's one filled button.
    expect(
      within(screen.getByRole('toolbar', { name: 'Workspace actions' }))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Import', 'New file']);

    const sidebar = await screen.findByRole('navigation', {
      name: 'Dashboard navigation',
    });
    await user.click(
      await within(sidebar).findByRole('button', { name: 'New project' }),
    );

    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
