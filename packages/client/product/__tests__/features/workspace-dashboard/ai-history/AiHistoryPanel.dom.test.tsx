import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { testProductRuntimeServices } from '../../auth/_testProductRuntime';
import { createLocalProductServices } from '@/createLocalProductServices';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

function renderDashboard(path: string) {
  window.history.replaceState(null, '', path);
  const { catalog } = createFakeWorkspaceCatalog();
  const localServices = createLocalProductServices();

  return render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          ...testProductRuntimeServices,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  vi.clearAllMocks();
});

describe('AiHistoryPanel', () => {
  it.each(['/', '/recent'])(
    'renders the same shared history in workspace navigation on %s',
    async (path) => {
      renderDashboard(path);

      const sidebar = await screen.findByRole('complementary', {
        name: 'Workspace navigation',
      });
      // The sidebar landmark mounts immediately; its team-scoped history only
      // after `useCurrentTeam` settles. Await inside the landmark so this pins
      // "history renders in the sidebar", not "it happened to be there yet".
      const history = await within(sidebar).findByRole('navigation', {
        name: 'AI history navigation',
      });

      expect(
        within(sidebar).queryByRole('heading', {
          level: 2,
          name: 'AI history',
        }),
      ).toBeNull();
      expect(
        screen.queryByRole('complementary', { name: 'Side panel' }),
      ).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Show side panel' }),
      ).toBeTruthy();
      expect(
        within(history).getByRole('heading', {
          name: 'Projects',
        }),
      ).toBeTruthy();
      expect(
        within(history).queryByRole('heading', { name: 'Chats' }),
      ).toBeNull();
      expect(history.textContent).toContain('Refactor button tokens');
      expect(history.textContent).not.toContain('Continue canvas testing');
    },
  );

  it('keeps sidebar history available while the empty right panel starts collapsed', async () => {
    renderDashboard('/');

    await screen.findByRole('region', { name: 'Start a chat' });
    const history = await screen.findByRole('navigation', {
      name: 'AI history navigation',
    });

    expect(
      screen.getByRole('button', { name: 'Show side panel' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('complementary', { name: 'Side panel' }),
    ).toBeNull();
    expect(within(history).getByText('Refactor button tokens')).toBeTruthy();
  });

  it('renders the exact static 1+2 project chats and nothing outside a project', async () => {
    renderDashboard('/');

    const history = await screen.findByRole('navigation', {
      name: 'AI history navigation',
    });

    const projectHeadings = await within(history).findAllByRole('heading', {
      level: 4,
    });
    const traceChats = within(history).getByRole('list', {
      name: 'Trace Core chats',
    });
    const mobileChats = within(history).getByRole('list', {
      name: 'Mobile Kit chats',
    });

    expect(projectHeadings.map((heading) => heading.textContent?.trim())).toEqual(
      ['Trace Core', 'Mobile Kit'],
    );
    expect(within(traceChats).getAllByRole('listitem')).toHaveLength(1);
    expect(within(mobileChats).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(history).queryByRole('list', { name: 'Standalone chats' }),
    ).toBeNull();
    expect(within(history).getAllByRole('list')).toHaveLength(2);
  });

  it('collapses and restores chats for each concrete project', async () => {
    const user = userEvent.setup();
    renderDashboard('/');

    const history = await screen.findByRole('navigation', {
      name: 'AI history navigation',
    });
    const projectToggle = within(history).getByRole('button', {
      name: 'Trace Core',
    });

    // Every section in this menu is a disclosure (Projects, and each project
    // under it), so the group header is a heading wrapping its own toggle — the
    // WAI-ARIA accordion shape. Collapsing "Projects" must not be confused with
    // collapsing one project, so both toggles are asserted independently.
    const groupToggle = within(history).getByRole('button', {
      name: 'Projects',
    });
    expect(groupToggle).not.toBe(projectToggle);
    expect(projectToggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      within(history).getByRole('list', { name: 'Trace Core chats' }),
    ).toBeTruthy();

    await user.click(projectToggle);

    expect(projectToggle.getAttribute('aria-expanded')).toBe('false');
    expect(
      within(history).queryByRole('list', { name: 'Trace Core chats' }),
    ).toBeNull();
    expect(
      within(history).getByRole('list', { name: 'Mobile Kit chats' }),
    ).toBeTruthy();

    await user.click(projectToggle);

    expect(
      within(history).getByRole('list', { name: 'Trace Core chats' }),
    ).toBeTruthy();
  });

});
