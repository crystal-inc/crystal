import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useTabPalette } from '@/features/editor/core/hooks/useTabPalette';
import type { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';

const data = vi.hoisted(() => {
  const projects: { id: string; name: string; workspaceId?: string }[] = [];
  return { projects };
});
vi.mock('@/features/editor/core/queries/useCodeProjectOptions', () => ({
  useCodeProjectOptions: () => ({
    data: data.projects,
    isFetching: false,
    isError: false,
  }),
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useEditorTabs: () => ({ tabs: [] }),
}));
vi.mock('@/features/editor/core/hooks/useOpenEditorPages', () => ({
  useOpenEditorPages: () => [],
}));
vi.mock('@/features/workspace-catalog', () => ({
  useTabWorkspaceOptions: () => ({
    data: [
      {
        id: 'current',
        name: 'Current canvas',
        location: { kind: 'draft', userId: 'user' },
        sortKey: 'a',
        createdBy: 'user',
        updatedBy: 'user',
        createdAt: 0,
        updatedAt: 0,
        trashedAt: null,
        lastOpenedAt: null,
        thumbnail: null,
      },
      {
        id: 'remote',
        name: 'Another canvas',
        location: { kind: 'draft', userId: 'user' },
        sortKey: 'b',
        createdBy: 'user',
        updatedBy: 'user',
        createdAt: 0,
        updatedAt: 0,
        trashedAt: null,
        lastOpenedAt: null,
        thumbnail: null,
      },
    ],
    isPending: false,
    isError: false,
  }),
}));
vi.mock('@/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform')>();
  return {
    ...actual,
    getClientHost: () => ({
      ...actual.getClientHost(),
      browser: {
        async openExternal() {},
        create() {
          throw new Error('Palette must not create a browser guest');
        },
      },
    }),
  };
});

type TabActions = ReturnType<typeof useEditorTabActions>;
const openCodeProject = vi.fn<TabActions['openCodeProject']>(() => true);
const onClose = vi.fn();
const actions: TabActions = {
  activate: vi.fn(),
  openSpace: vi.fn(),
  openSpacePage: vi.fn(),
  openRecentView: vi.fn(),
  openPage: vi.fn(),
  createPage: vi.fn(async () => {}),
  openBrowser: vi.fn(() => true),
  openBrowserPreview: vi.fn(async () => true),
  openCodeProject,
  openCodeProjectExternally: vi.fn(() => null),
  close: vi.fn(),
  closeSpaceTab: vi.fn(),
  placeBeside: vi.fn(),
  splitHasSecondView: vi.fn(() => true),
  replaceSplitView: vi.fn(),
  closeSplitView: vi.fn(),
  showInSplitHalf: vi.fn(),
  browserAvailable: true,
  dockTab: vi.fn(),
  rename: vi.fn(),
  renameSpace: vi.fn(),
  duplicate: vi.fn(async () => 'copy'),
};

/** Exercise the real palette model through ordinary text entry and selection. */
function ProjectPalette() {
  const palette = useTabPalette({
    mode: { kind: 'start' },
    onMode() {},
    onClose,
    actions,
    currentWorkspaceId: 'current',
  });
  return (
    <>
      <label>
        Search local projects
        <input
          value={palette.query}
          onChange={(event) => palette.changeQuery(event.target.value)}
        />
      </label>
      <ul aria-label='Local code projects'>
        {palette.items
          .filter(
            (item) =>
              item.kind === 'code-project' ||
              item.kind === 'more-code-projects',
          )
          .map((item) => (
            <li key={item.id}>
              <button
                type='button'
                disabled={item.disabled}
                onClick={() => palette.select(item)}
              >
                {item.title}
              </button>
              <span>{item.detail}</span>
            </li>
          ))}
      </ul>
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  openCodeProject.mockReturnValue(true);
  data.projects = [
    { id: 'remote-alpha', name: 'Alpha app', workspaceId: 'remote' },
    { id: 'current-zeta', name: 'Zeta app', workspaceId: 'current' },
    { id: 'current-beta', name: 'Beta app', workspaceId: 'current' },
  ];
});
afterEach(() => cleanup());
const projectNames = () =>
  within(screen.getByRole('list', { name: 'Local code projects' }))
    .getAllByRole('button')
    .map((button) => button.textContent);

describe('local projects in the tab palette', () => {
  it('shows no project entries when no local projects are registered', async () => {
    data.projects = [];
    await renderWithDoc(<ProjectPalette />, { workspaceId: 'current' });
    expect(
      within(
        screen.getByRole('list', { name: 'Local code projects' }),
      ).queryAllByRole('button'),
    ).toEqual([]);
    expect(openCodeProject).not.toHaveBeenCalled();
  });

  it.skipIf(!SPACES_ENABLED)(
    'ranks this canvas’s projects before alphabetically earlier projects on other canvases',
    async () => {
      await renderWithDoc(<ProjectPalette />, { workspaceId: 'current' });
      expect(projectNames()).toEqual(['Beta app', 'Zeta app', 'Alpha app']);
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'filters project names without regard to case',
    async () => {
      const { user } = await renderWithDoc(<ProjectPalette />, {
        workspaceId: 'current',
      });
      await user.type(
        screen.getByRole('textbox', { name: 'Search local projects' }),
        'ALPHA',
      );
      expect(projectNames()).toEqual(['Alpha app']);
      expect(screen.queryByRole('button', { name: 'Beta app' })).toBeNull();
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'opens a project with its original workspace reference',
    async () => {
      const { user } = await renderWithDoc(<ProjectPalette />, {
        workspaceId: 'current',
      });
      await user.click(screen.getByRole('button', { name: 'Alpha app' }));
      expect(openCodeProject).toHaveBeenCalledExactlyOnceWith({
        id: 'remote-alpha',
        name: 'Alpha app',
        workspaceId: 'remote',
      });
      expect(onClose).toHaveBeenCalledOnce();
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'keeps the palette open when the project could not be opened',
    async () => {
      openCodeProject.mockReturnValue(false);
      const { user } = await renderWithDoc(<ProjectPalette />, {
        workspaceId: 'current',
      });
      await user.click(screen.getByRole('button', { name: 'Beta app' }));
      expect(openCodeProject).toHaveBeenCalledExactlyOnceWith({
        id: 'current-beta',
        name: 'Beta app',
        workspaceId: 'current',
      });
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'expands the remaining projects without opening one or closing the palette',
    async () => {
      data.projects.push(
        { id: 'remote-delta', name: 'Delta app', workspaceId: 'remote' },
        { id: 'remote-epsilon', name: 'Epsilon app', workspaceId: 'remote' },
      );
      const { user } = await renderWithDoc(<ProjectPalette />, {
        workspaceId: 'current',
      });
      expect(projectNames()).toEqual([
        'Beta app',
        'Zeta app',
        'More code projects…',
      ]);
      expect(screen.getByText('Show 3 more')).toBeTruthy();
      await user.click(
        screen.getByRole('button', { name: 'More code projects…' }),
      );
      expect(projectNames()).toEqual([
        'Beta app',
        'Zeta app',
        'Alpha app',
        'Delta app',
        'Epsilon app',
      ]);
      expect(openCodeProject).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'shows every matching project during a search, including those beyond the initial preview',
    async () => {
      data.projects.push(
        { id: 'remote-delta', name: 'Delta app', workspaceId: 'remote' },
        { id: 'remote-epsilon', name: 'Epsilon app', workspaceId: 'remote' },
      );
      const { user } = await renderWithDoc(<ProjectPalette />, {
        workspaceId: 'current',
      });
      await user.type(
        screen.getByRole('textbox', { name: 'Search local projects' }),
        'app',
      );
      expect(projectNames()).toEqual([
        'Beta app',
        'Zeta app',
        'Alpha app',
        'Delta app',
        'Epsilon app',
      ]);
      expect(
        screen.queryByRole('button', { name: 'More code projects…' }),
      ).toBeNull();
    },
  );
});
