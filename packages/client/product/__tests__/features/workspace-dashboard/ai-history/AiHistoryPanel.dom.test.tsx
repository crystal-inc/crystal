import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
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
    await user.click(screen.getByRole('button', { name: 'Hide AI history' }));

    const history = container.querySelector<HTMLElement>(
      'aside[aria-label="AI history"]',
    );
    const main = screen.getByRole('main');
    const agent = screen.getByRole('heading', {
      name: 'What can I design for you?',
    }).parentElement;

    expect(history?.style.width).toBe('0px');
    expect(
      screen.getByRole('button', { name: 'Show AI history' }),
    ).toBeTruthy();
    expect(main.getAttribute('data-layout')).toBe('available-main');
    expect(agent?.getAttribute('data-alignment')).toBe('center');
  });
});
