import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  ProjectId,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

function project(id: string, name: string): Project {
  return {
    id: id as ProjectId,
    teamId: fakeTeamId,
    name,
    sortKey: id,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
  };
}

function renderDashboard(
  path: string,
  projects: readonly Project[] = [],
) {
  window.history.replaceState(null, '', path);
  const { catalog } = createFakeWorkspaceCatalog();
  catalog.listProjects = vi.fn(async () => projects);
  catalog.destroy = vi.fn(async () => undefined);
  const localServices = createLocalProductServices();

  return render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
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
    'renders the same shared history content on %s',
    async (path) => {
      renderDashboard(path);

      const history = await screen.findByRole('complementary', {
        name: 'AI history',
      });
      const heading = screen.getByRole('heading', {
        level: 2,
        name: 'AI history',
      });
      const floatingPanel =
        within(history).getByRole('separator').parentElement;
      const pageHeader = screen
        .getByRole('heading', { level: 1 })
        .closest('header');
      const rightControls = screen.getByRole('button', {
        name: 'Hide AI history',
      }).parentElement;

      expect(floatingPanel?.contains(heading)).toBe(true);
      expect(pageHeader?.contains(heading)).toBe(false);
      expect(rightControls?.contains(heading)).toBe(false);
      expect(rightControls?.children).toHaveLength(1);
      const historyContent = within(history).getByRole('region', {
        name: 'AI history content',
      });
      expect(
        await within(historyContent).findByRole('heading', {
          name: 'Projects',
        }),
      ).toBeTruthy();
      expect(
        within(historyContent).getByRole('heading', { name: 'Chats' }),
      ).toBeTruthy();
      expect(historyContent.textContent).toContain('Continue canvas testing');
    },
  );

  it('preserves the page and resized history state across collapse', async () => {
    const user = userEvent.setup();
    renderDashboard('/');

    await screen.findByRole('heading', { name: 'What can I help you with?' });
    await screen.findByRole('heading', { name: 'Trace Core' });

    const history = screen.getByRole('complementary', { name: 'AI history' });
    const pageTitle = screen.getByRole('heading', {
      level: 1,
      name: 'Agent',
    });
    const pageHeader = pageTitle.closest('header');
    const resizeHandle = within(history).getByRole('separator', {
      name: 'Resize panel',
    });
    const initialWidth = Number(resizeHandle.getAttribute('aria-valuenow'));
    resizeHandle.focus();
    await user.keyboard('{ArrowLeft}');

    const resizedWidth = Number(resizeHandle.getAttribute('aria-valuenow'));
    expect(resizedWidth).toBeGreaterThan(initialWidth);

    await user.click(screen.getByRole('button', { name: 'Hide AI history' }));

    expect(
      screen.getByRole('button', { name: 'Show AI history' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Agent' })).toBe(
      pageTitle,
    );
    expect(pageTitle.closest('header')).toBe(pageHeader);
    expect(
      screen.queryByRole('complementary', { name: 'AI history' }),
    ).toBeNull();
    expect(screen.queryByRole('heading', { name: 'AI history' })).toBeNull();
    expect(screen.queryByText('Landing page exploration')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show AI history' }));

    const reopenedHistory = screen.getByRole('complementary', {
      name: 'AI history',
    });
    const reopenedResizeHandle = within(reopenedHistory).getByRole(
      'separator',
      {
        name: 'Resize panel',
      },
    );
    expect(reopenedResizeHandle.getAttribute('aria-valuenow')).toBe(
      String(resizedWidth),
    );
    expect(
      await within(reopenedHistory).findByText('Landing page exploration'),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Agent' })).toBe(
      pageTitle,
    );
  });

  it('renders the exact static 1+2 project chats and two standalone chats', async () => {
    renderDashboard('/', [project('catalog-project', 'Catalog project')]);

    const history = await screen.findByRole('complementary', {
      name: 'AI history',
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
    const standaloneChats = within(history).getByRole('list', {
      name: 'Standalone chats',
    });

    expect(projectHeadings.map((heading) => heading.textContent?.trim())).toEqual(
      ['Trace Core', 'Mobile Kit'],
    );
    expect(within(traceChats).getAllByRole('listitem')).toHaveLength(1);
    expect(within(mobileChats).getAllByRole('listitem')).toHaveLength(2);
    expect(within(standaloneChats).getAllByRole('listitem')).toHaveLength(2);
    expect(history.textContent).not.toContain('Catalog project');
    expect(within(history).queryByLabelText(/pull request|branch/i)).toBeNull();
  });

});
