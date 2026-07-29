import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import { RIGHT_PANEL_OFFSET, RIGHT_PANEL_WIDTH } from '@/shared/app-shell';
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

      expect(screen.getByRole('heading', { name: 'AI history' })).toBeTruthy();
      expect(history.textContent).toContain('Landing page exploration');
      expect(history.textContent).toContain('Portfolio layout');
    },
  );

  it('keeps its toggle available and Agent centered in the expanded Main after collapse', async () => {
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

    expect(history?.style.width).toBe(
      `${RIGHT_PANEL_WIDTH + RIGHT_PANEL_OFFSET}px`,
    );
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
    expect(main.style.gridColumn).toBe('2');
    expect(main.style.width).toBe('100%');
    expect(centeredContent.classList.contains('flex-1')).toBe(true);
    expect(centeredContent.classList.contains('flex-col')).toBe(true);
    expect(centeredContent.classList.contains('overflow-y-auto')).toBe(true);
    expect(promptSection?.classList.contains('my-auto')).toBe(true);
  });
});
