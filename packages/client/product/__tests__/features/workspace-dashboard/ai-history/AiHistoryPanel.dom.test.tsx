import { cleanup, render, screen, within } from '@testing-library/react';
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
    'does not invent prior runs on %s',
    async (path) => {
      renderDashboard(path);
      const history = await screen.findByRole('navigation', {
        name: 'AI history navigation',
      });
      expect(history.textContent).not.toContain('Trace Core');
      expect(history.textContent).not.toContain('Mobile Kit');
      expect(history.textContent).not.toContain('Refactor button tokens');
      expect(
        within(history).getByText('Open a workspace to view its AI activity.'),
      ).toBeTruthy();
      expect(within(history).queryAllByRole('listitem')).toHaveLength(0);
    },
  );
});
