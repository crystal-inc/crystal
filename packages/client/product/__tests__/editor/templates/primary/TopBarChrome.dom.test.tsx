import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { renderWithDoc } from '../../../_test-utils';
import { save } from '../../../_setup/clientHost';
import { TopBarResources } from '@/features/editor/templates/primary/TopBarResources';
import { TopBarWorkspace } from '@/features/editor/templates/primary/TopBarWorkspace';
import { renderTopBar } from './_topBarPagesHarness';

const primaryNav = vi.hoisted(() => ({
  view: 'file',
  setView: vi.fn(),
}));

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => primaryNav,
}));

const navigation = vi.hoisted(() => ({
  route: { screen: 'editor', workspaceId: 'w1' } as const,
  navigate: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  RouterProvider: ({ children }: { children: React.ReactNode }) => children,
  useNavigation: () => navigation,
  useOptionalNavigation: () => navigation,
}));

const nameAvailability = vi.hoisted(() => ({
  value: 'ready' as 'loading' | 'unavailable' | 'ready',
}));

const workspaceName = vi.hoisted(() => ({
  name: 'Landing redesign',
  pending: false,
  rename: vi.fn(),
  project: { id: 'project-1', name: "Default's project", teamId: 'team-1' },
}));

const workspaceCollection = vi.hoisted(() => ({
  data: [
    { id: 'w-current', name: 'Landing redesign', trashedAt: null },
    { id: 'w-other', name: 'Mobile app', trashedAt: null },
  ],
  isPending: false,
  isError: false,
}));

const teamProjects = vi.hoisted(() => ({
  data: [
    {
      id: 'project-1',
      name: "Default's project",
      teamId: 'team-1',
      trashedAt: null,
    },
  ],
  isPending: false,
  isError: false,
}));

const catalog = vi.hoisted(() => ({
  createFile: vi.fn(),
  createdLocation: undefined as unknown,
  teams: [{ id: 'team-1', authority: 'hosted' }],
  selectProject: vi.fn(),
}));

vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useOptionalWorkspaceCatalog: () => ({ identity: { userId: 'user-1' } }),
  useProjects: () => teamProjects,
  useWorkspaceCollection: () => workspaceCollection,
  useCurrentTeam: () => ({ data: catalog.teams[0] }),
  useCreateWorkspaceMutation: (location: unknown) => {
    catalog.createdLocation = location;
    return { isPending: false, mutate: catalog.createFile };
  },
  useCatalogNavigation: () => ({
    navigate: navigation.navigate,
    captureNavigation: () => navigation.navigate,
  }),
}));

vi.mock('@/features/teams/queries/useTeams', () => ({
  useTeams: () => ({ data: catalog.teams }),
}));

vi.mock('@/features/teams/queries/useTeamSelection', () => ({
  useTeamSelection: () => ({ selectProject: catalog.selectProject }),
}));

vi.mock(
  '@/features/workspace-dashboard/projects/queries/useProjectSummary',
  () => ({
    useProjectSummary: (projectId: string) => ({
      canCreate: true,
      location: { kind: 'project', teamId: 'team-1', projectId },
    }),
  }),
);

// A spy over the REAL export, so the crumbs' call is observable while the
// document still goes all the way to the host's save dialog.
const mocks = vi.hoisted(() => ({
  exportCrystalDocument: undefined as unknown as Mock<
    typeof import('@/features/crystal-file/exportCrystal').exportCrystalDocument
  >,
}));

vi.mock('@/features/crystal-file/exportCrystal', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/crystal-file/exportCrystal')
    >();
  mocks.exportCrystalDocument = vi.fn(actual.exportCrystalDocument);
  return { ...actual, exportCrystalDocument: mocks.exportCrystalDocument };
});

vi.mock('@/features/editor/core/hooks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWorkspaceNameAvailability: () => nameAvailability.value,
  useWorkspaceName: () => workspaceName,
}));

afterEach(() => {
  nameAvailability.value = 'ready';
  workspaceName.pending = false;
  workspaceName.project = {
    id: 'project-1',
    name: "Default's project",
    teamId: 'team-1',
  };
  workspaceCollection.data = [
    { id: 'w-current', name: 'Landing redesign', trashedAt: null },
    { id: 'w-other', name: 'Mobile app', trashedAt: null },
  ];
  teamProjects.data = [
    {
      id: 'project-1',
      name: "Default's project",
      teamId: 'team-1',
      trashedAt: null,
    },
  ];
  catalog.teams = [{ id: 'team-1', authority: 'hosted' }];
  cleanup();
  clearAllToasts();
  primaryNav.view = 'file';
  vi.clearAllMocks();
});

describe('primary editor top-bar chrome', () => {
  it('renders active and editing pages as the same quiet layered segment', async () => {
    const { user } = await renderTopBar();

    await user.click(screen.getByRole('tab', { name: 'Page 1' }));

    const activePage = screen.getByRole('tab', { selected: true });

    // The active tab is exactly as tall as the others: the strip's height.
    const slot = activePage.parentElement?.parentElement;
    expect(slot?.classList.contains('h-full')).toBe(true);
    expect(slot?.classList.contains('h-[32px]')).toBe(false);
    expect(activePage.classList.contains('h-full')).toBe(true);
    expect(activePage.nextElementSibling?.classList.contains('px-3.5')).toBe(
      true,
    );
    expect(activePage.classList.contains('rounded-[12px]')).toBe(true);
    expect(activePage.classList.contains('text-label')).toBe(true);
    expect(activePage.classList.contains('text-title')).toBe(false);
    expect(activePage.classList.contains('font-[420]')).toBe(true);
    expect(activePage.classList.contains('font-[375]')).toBe(false);
    expect(activePage.classList.contains('font-medium')).toBe(false);
    expect(
      activePage.classList.contains('bg-[var(--page-tab-active-bg)]'),
    ).toBe(true);
    expect(
      activePage.classList.contains(
        'shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]',
      ),
    ).toBe(true);
    expect(activePage.classList.contains('active:scale-95')).toBe(false);
    expect(
      activePage.classList.contains(
        'focus-visible:ring-[var(--page-strip-feedback)]',
      ),
    ).toBe(true);

    await user.dblClick(activePage);

    const pageName = screen.getByRole('textbox', { name: 'Page name' });
    const editingSurface = pageName.parentElement;

    expect(editingSurface?.classList.contains('h-full')).toBe(true);
    expect(pageName.classList.contains('px-3.5')).toBe(true);
    expect(pageName.classList.contains('rounded-[12px]')).toBe(true);
    expect(pageName.classList.contains('text-label')).toBe(true);
    expect(pageName.classList.contains('text-title')).toBe(false);
    expect(pageName.classList.contains('font-[420]')).toBe(true);
    expect(pageName.classList.contains('font-[375]')).toBe(false);
    expect(pageName.classList.contains('font-medium')).toBe(false);
    expect(
      editingSurface?.classList.contains('bg-[var(--page-tab-active-bg)]'),
    ).toBe(true);
    expect(
      editingSurface?.classList.contains(
        'shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]',
      ),
    ).toBe(true);
  });

  it('keeps the tab bounded from 94 to 118 pixels throughout inline rename', async () => {
    const { user, doc } = await renderTopBar();
    const pageTab = screen.getByRole('tab', { name: 'Page 1' });
    const tabSlot = pageTab.parentElement?.parentElement;
    if (!(tabSlot instanceof HTMLElement))
      throw new Error('Tab slot is missing');
    const expectBoundedTab = () => {
      expect(tabSlot.classList.contains('w-[118px]')).toBe(true);
      expect(tabSlot.classList.contains('min-w-[94px]')).toBe(true);
      expect(tabSlot.classList.contains('max-w-[118px]')).toBe(true);
      expect(tabSlot.classList.contains('flex-[1_1_118px]')).toBe(true);
      expect(tabSlot.style.width).toBe('');
      expect(tabSlot.style.flexBasis).toBe('');
    };
    expectBoundedTab();

    await user.dblClick(pageTab);

    const pageName = screen.getByRole('textbox', { name: 'Page name' });
    expectBoundedTab();
    expect(pageName.classList.contains('min-w-0')).toBe(true);
    expect(pageName.parentElement?.classList.contains('overflow-hidden')).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Close Page 1' })).toBeNull();

    const longName =
      'A page name long enough to overflow the original tab width';
    await user.clear(pageName);
    await user.type(pageName, longName);
    expectBoundedTab();

    await user.keyboard('{Enter}');

    await waitFor(() => expect(doc.getPages()[0]?.name).toBe(longName));
    expect(screen.getByRole('tab', { name: longName })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Page name' })).toBeNull();
    expectBoundedTab();
  });

  it('names the workspace beside Home and renames it in place', async () => {
    const { user } = await renderWithDoc(
      <TopBarWorkspace panelCloseVisible={false} />,
    );

    expect(
      screen.getByRole('button', { name: 'Go to dashboard' }),
    ).toBeTruthy();
    // ONE select: the whole crumb — project, slash, name — is a single
    // trigger, reading "context / subject" with only one thing to click.
    const display = screen.getByRole('button', {
      name: "Default's project / Landing redesign",
    });
    expect(display.classList.contains('text-label')).toBe(true);
    expect(display.classList.contains('font-medium')).toBe(true);
    // The crumb SHOWS the shortened name — the trailing "project" word is
    // the slash's job — while the accessible label keeps the full one.
    expect(display.textContent).toContain("Default's");
    expect(display.textContent).not.toContain("Default's project");

    // It opens the workspace SELECT, not a rename: workspaces grouped by
    // project, so changing project and changing workspace are one menu.
    await user.click(display);
    const menu = screen.getByRole('menu', { name: 'Switch file' });
    expect(menu.getAttribute('data-tone')).toBe('inverted');
    // Group headings have room, so they keep the FULL project name.
    expect(within(menu).getByText("Default's project")).toBeTruthy();
    await user.click(screen.getByRole('menuitemradio', { name: 'Mobile app' }));
    expect(navigation.navigate).toHaveBeenCalledWith({
      screen: 'editor',
      workspaceId: 'w-other',
    });
    expect(screen.queryByRole('menu')).toBeNull();

    // Renaming moved INTO the menu, mounting the field straight into its
    // input — the flow `WorkspaceNameField.initiallyEditing` exists for.
    await user.click(
      screen.getByRole('button', {
        name: "Default's project / Landing redesign",
      }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Rename file' }));
    const input = screen.getByRole('textbox', { name: 'File name' });
    await user.clear(input);
    await user.type(input, 'Q3 site{Enter}');

    expect(workspaceName.rename).toHaveBeenCalledWith('Q3 site');
  });

  it("offers New file where the file lives and the team's other projects", async () => {
    teamProjects.data = [
      ...teamProjects.data,
      { id: 'project-2', name: 'Brand', teamId: 'team-1', trashedAt: null },
    ];
    const { user } = await renderWithDoc(
      <TopBarWorkspace panelCloseVisible={false} />,
    );
    await user.click(
      screen.getByRole('button', {
        name: "Default's project / Landing redesign",
      }),
    );
    const menu = screen.getByRole('menu', { name: 'Switch file' });

    // The current project is not offered as a place to switch to.
    expect(within(menu).getByText('Other projects')).toBeTruthy();
    expect(
      within(menu).queryByRole('menuitem', { name: "Default's project" }),
    ).toBeNull();
    await user.click(within(menu).getByRole('menuitem', { name: 'Brand' }));
    expect(navigation.navigate).toHaveBeenCalledWith({
      screen: 'project',
      projectId: 'project-2',
    });

    await user.click(
      screen.getByRole('button', {
        name: "Default's project / Landing redesign",
      }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'New file' }));
    expect(catalog.createdLocation).toEqual({
      kind: 'project',
      teamId: 'team-1',
      projectId: 'project-1',
    });
    expect(catalog.createFile).toHaveBeenCalledTimes(1);
  });

  it('shows only New file for a lone draft in a team with one project', async () => {
    workspaceName.project = null as unknown as typeof workspaceName.project;
    workspaceCollection.data = [
      { id: 'w-current', name: 'Landing redesign', trashedAt: null },
    ];
    const { user } = await renderWithDoc(
      <TopBarWorkspace panelCloseVisible={false} />,
    );
    await user.click(screen.getByRole('button', { name: 'Landing redesign' }));
    const menu = screen.getByRole('menu', { name: 'Switch file' });

    // No list of one file, and Projects lists the team's one project.
    expect(within(menu).queryByRole('menuitemradio')).toBeNull();
    expect(within(menu).queryByText('Drafts')).toBeNull();
    await user.click(within(menu).getByRole('menuitem', { name: 'New file' }));
    expect(catalog.createdLocation).toEqual({
      kind: 'draft',
      userId: 'user-1',
    });
  });

  it('lists the other drafts beside a draft and opens a local project through the team selection', async () => {
    workspaceName.project = null as unknown as typeof workspaceName.project;
    catalog.teams = [{ id: 'team-1', authority: 'local' }];
    const { user } = await renderWithDoc(
      <TopBarWorkspace panelCloseVisible={false} />,
    );
    await user.click(screen.getByRole('button', { name: 'Landing redesign' }));
    const menu = screen.getByRole('menu', { name: 'Switch file' });

    expect(within(menu).getByText('Drafts')).toBeTruthy();
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map((row) => row.textContent),
    ).toEqual(['Landing redesign', 'Mobile app']);
    await user.click(
      within(menu).getByRole('menuitem', { name: "Default's project" }),
    );
    expect(catalog.selectProject).toHaveBeenCalledWith('team-1', 'project-1');
  });

  it('exports the open document from the crumbs menu and stays quiet when the save is cancelled', async () => {
    save.mockResolvedValueOnce('cancelled');
    const { user } = await renderWithDoc(
      <>
        <TopBarWorkspace panelCloseVisible={false} />
        <Toaster />
      </>,
      { workspaceId: 'w-1' },
    );

    await user.click(
      screen.getByRole('button', {
        name: "Default's project / Landing redesign",
      }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Export .crystal' }));

    await waitFor(() =>
      expect(mocks.exportCrystalDocument).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'w-1' }),
        'Landing redesign',
      ),
    );
    await expect(
      mocks.exportCrystalDocument.mock.results[0]?.value,
    ).resolves.toBe('cancelled');
    expect(save).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'Landing redesign.crystal',
      'application/zip',
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps the top bar resource cluster empty for both File and Plugins views', () => {
    primaryNav.view = 'file';
    const { container, rerender } = render(<TopBarResources />);
    expect(container.childElementCount).toBe(0);
    expect(screen.queryByRole('button', { name: 'Plugins' })).toBeNull();

    primaryNav.view = 'plugins';
    rerender(<TopBarResources />);

    expect(container.childElementCount).toBe(0);
    expect(screen.queryByRole('button', { name: 'Plugins' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assets' })).toBeNull();
    expect(primaryNav.setView).not.toHaveBeenCalled();
  });
});
