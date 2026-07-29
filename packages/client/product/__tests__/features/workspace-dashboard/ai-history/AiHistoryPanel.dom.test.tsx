import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  APP_SHELL_BAR_HEIGHT,
  RIGHT_CONTROLS_TOP,
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_WIDTH,
} from '@/shared/app-shell';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/fakeCatalog';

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
      expect(history.textContent).toContain('Landing page exploration');
      expect(history.textContent).toContain('Portfolio layout');
    },
  );

  it('preserves the page header, toggle, panel geometry, and width across collapse', async () => {
    const user = userEvent.setup();
    const { container } = renderDashboard('/');

    await screen.findByRole('heading', { name: 'What can I design for you?' });

    const history = container.querySelector<HTMLElement>(
      'aside[aria-label="AI history"]',
    );
    const main = screen.getByRole('main');
    const agentPage = screen.getByRole('region', { name: 'Agent' });
    const pageTitle = within(agentPage).getByRole('heading', {
      level: 1,
      name: 'Agent',
    });
    const centeredContent = pageTitle.closest('header')
      ?.nextElementSibling as HTMLElement;
    const promptSection = within(agentPage)
      .getByRole('heading', {
        level: 2,
        name: 'What can I design for you?',
      })
      .closest('section');
    const pageHeader = pageTitle.closest('header');
    const resizeHandle = within(history as HTMLElement).getByRole('separator', {
      name: 'Resize panel',
    });
    resizeHandle.focus();
    await user.keyboard('{ArrowLeft}');
    const panel = resizeHandle.parentElement as HTMLElement;

    expect(history?.style.width).toBe(
      `${RIGHT_PANEL_WIDTH + 8 + RIGHT_PANEL_OFFSET}px`,
    );
    expect(panel.style.width).toBe(`${RIGHT_PANEL_WIDTH + 8}px`);
    expect(panel.style.top).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(main.style.gridColumn).toBe('2');
    expect(main.style.width).toBe('100%');
    expect(centeredContent.classList.contains('flex-1')).toBe(true);
    expect(centeredContent.classList.contains('flex-col')).toBe(true);
    expect(centeredContent.classList.contains('overflow-y-auto')).toBe(true);
    expect(promptSection?.classList.contains('my-auto')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Hide AI history' }));

    expect(history?.style.width).toBe('0px');
    expect(
      screen.getByRole('button', { name: 'Show AI history' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Show AI history' }).parentElement
        ?.style.top,
    ).toBe(`${RIGHT_CONTROLS_TOP}px`);
    expect(screen.getByRole('heading', { level: 1, name: 'Agent' })).toBe(
      pageTitle,
    );
    expect(pageTitle.closest('header')).toBe(pageHeader);
    expect(
      screen.queryByRole('complementary', { name: 'AI history' }),
    ).toBeNull();
    expect(screen.queryByRole('heading', { name: 'AI history' })).toBeNull();
    expect(screen.queryByText('Landing page exploration')).toBeNull();
    expect(main.style.gridColumn).toBe('2');
    expect(main.style.width).toBe('100%');
    expect(centeredContent.classList.contains('flex-1')).toBe(true);
    expect(centeredContent.classList.contains('flex-col')).toBe(true);
    expect(centeredContent.classList.contains('overflow-y-auto')).toBe(true);
    expect(promptSection?.classList.contains('my-auto')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Show AI history' }));

    const reopenedHistory = screen.getByRole('complementary', {
      name: 'AI history',
    });
    const reopenedPanel = within(reopenedHistory).getByRole('separator', {
      name: 'Resize panel',
    }).parentElement as HTMLElement;
    expect(reopenedPanel.style.width).toBe(`${RIGHT_PANEL_WIDTH + 8}px`);
    expect(reopenedPanel.style.top).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(reopenedPanel.style.right).toBe(`${RIGHT_PANEL_OFFSET}px`);
    expect(reopenedHistory.style.width).toBe(
      `${RIGHT_PANEL_WIDTH + 8 + RIGHT_PANEL_OFFSET}px`,
    );
  });
});
