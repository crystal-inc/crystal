import { createFakeAgentSessionService } from './features/agent/_fakeAgentSessionService';
import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { hostedCreatedWorkspaceFixture } from './features/workspace-catalog/_hostedCreatedWorkspace';
import {
  fakeTeamId,
  fakeProjectId,
} from './features/workspace-catalog/_fakeCatalog';
import './features/onboarding/_existingAccountRpc';
import {
  act,
  within,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { getClientHost, type LocalAiHost } from '@/platform';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from './features/auth/_testProductRuntime';
import { openBenchWorkspace } from '@/features/editor/bench/workspaces/openBenchWorkspace';
vi.mock('@/features/editor/bench/workspaces/openBenchWorkspace', () => ({
  openBenchWorkspace: vi.fn(),
}));

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

vi.mock('@/features/editor/bench/BenchScreen', () => ({
  BenchScreen: ({ sceneId }: { sceneId: string }) => (
    <h1>Benchmark {sceneId}</h1>
  ),
}));

vi.mock('@repo/ui-kit/feedback/Toaster', () => ({
  Toaster: () => <div data-testid='product-toaster' />,
}));

const hostedFixtures: ReturnType<typeof hostedCreatedWorkspaceFixture>[] = [];
async function prepareEditor(id = 'workspace-1') {
  const fixture = hostedCreatedWorkspaceFixture(signedInProductAuth().session, {
    kind: 'project',
    teamId: fakeTeamId,
    projectId: fakeProjectId,
  });
  hostedFixtures.push(fixture);
  await fixture.create(id, createFakeWorkspaceCatalog().catalog);
}

const previousLocalAi = getClientHost().localAi;
const discoveryServices: AgentSessionService[] = [];

function renderProduct(
  path: string,
  discover?: AgentSessionService['listModels'],
  createPreviewRenderer?: ReturnType<
    typeof createTestProductServices
  >['workspacePreview']['createRenderer'],
) {
  window.history.replaceState(null, '', path);
  const { catalog } = createFakeWorkspaceCatalog();
  const localServices = createTestProductServices();
  const agent = discover
    ? createFakeAgentSessionService().service
    : localServices.agent;
  if (discover) {
    agent.listModels = discover;
    discoveryServices.push(agent);
  }

  const view = render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: {
            ...localServices.workspacePreview,
            ...(createPreviewRenderer && {
              createRenderer: createPreviewRenderer,
            }),
          },
        },
      })}
    />,
  );
  return { ...view, catalog };
}

afterEach(() => {
  cleanup();
  discoveryServices.splice(0).forEach((service) => service.dispose());
  hostedFixtures.splice(0).forEach((fixture) => fixture.destroy());
  vi.unstubAllGlobals();
  getClientHost().localAi = previousLocalAi;
  window.history.replaceState(null, '', '/');
  // `restoreAllMocks` restores only spies: reset the module mocks too, so an
  // answer such as `openBenchWorkspace`'s cannot reach the next test.
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('ProductApp dashboard routing', () => {
  it.each([true, false])(
    'starts account/model discovery on hidden desktop=%s before opening Agents settings',
    async (desktop) => {
      const unsupported = async () => {
        throw new Error('Unexpected native operation');
      };
      let prepared: (() => void) | undefined;
      const stop = vi.fn();
      const host: LocalAiHost = {
        onProviderToolsReady: async (listener) => {
          prepared = listener;
          return stop;
        },
        bindPrincipal: unsupported,
        deviceId: unsupported,
        publicKey: unsupported,
        signDeviceChallenge: unsupported,
        discover: unsupported,
        execute: () => {
          throw new Error('Unexpected inference');
        },
        acknowledge: unsupported,
        status: unsupported,
        dispose: async () => undefined,
      };
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      getClientHost().localAi = desktop ? host : undefined;
      let first = true;
      let finish!: () => void;
      const initial = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const discover = vi.fn(async () => {
        if (first) {
          first = false;
          await initial;
        }
        return { models: [], diagnostics: [] };
      });
      const view = renderProduct('/', discover);
      // Discovery starts before the catalog and preview storage finish opening.
      await waitFor(() => expect(discover).toHaveBeenCalledOnce());
      if (desktop) {
        act(() => prepared?.());
        expect(discover).toHaveBeenCalledOnce();
        await act(async () => {
          finish();
        });
        await waitFor(() => expect(discover).toHaveBeenCalledTimes(2));
        view.unmount();
        expect(stop).toHaveBeenCalledOnce();
      } else {
        // The dashboard's model picker loads the catalog on web as well.
        expect(discover).toHaveBeenCalledOnce();
        expect(prepared).toBeUndefined();
        finish();
      }
    },
  );

  it('keeps the dashboard window mounted while moving between its pages', async () => {
    const { catalog } = renderProduct('/');
    const dashboard = await screen.findByRole('region', {
      name: 'Workspace dashboard',
    });
    const sidebar = await within(dashboard).findByRole('navigation', {
      name: 'Dashboard navigation',
    });
    const homeHeading = {
      level: 1,
      name: /^hi\b.*what are we designing today\?/i,
    };
    await screen.findByRole('heading', homeHeading);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.queryByRole('complementary', {
        name: /side panel|workspace navigation/i,
      }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: /side panel|zoom|view options/i,
      }),
    ).toBeNull();
    expect(
      screen.queryByRole('banner', { name: 'Editor titlebar' }),
    ).toBeNull();
    expect(screen.queryByTestId('product-toaster')).toBeNull();
    await waitFor(() =>
      expect(catalog.previews.subscribe).toHaveBeenCalledOnce(),
    );

    const surface = document.querySelector('[data-work-surface]');
    expect(document.querySelectorAll('[data-work-surface]')).toHaveLength(1);
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Workspace actions',
    });
    // The bar is the top of the window, so it moves it.
    expect(toolbar.hasAttribute('data-tauri-drag-region')).toBe(true);
    const recents = await screen.findByRole('region', { name: 'Recents' });
    // Like the editor's titlebar, it stands over the container, not in it.
    expect(surface?.contains(toolbar)).toBe(false);
    expect(surface?.contains(recents)).toBe(true);
    expect(
      toolbar.compareDocumentPosition(recents) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const destinations = [
      ['Recents', '/recents', 'Recent files'],
      ['Drafts', '/drafts', 'Drafts file collection'],
      ['Home', '/', null],
      ['Recents', '/recents', 'Recent files'],
    ] as const;
    for (const [name, pathname, collection] of destinations) {
      fireEvent.click(
        within(sidebar).getByRole('button', { name: new RegExp(`^${name}`) }),
      );
      if (collection) {
        await screen.findByRole('region', { name: collection });
        expect(screen.queryByRole('heading', homeHeading)).toBeNull();
      } else {
        await screen.findByRole('heading', homeHeading);
      }
      expect(window.location.pathname).toBe(pathname);
      expect(
        screen.getByRole('navigation', { name: 'Dashboard navigation' }),
      ).toBe(sidebar);
      expect(sidebar.isConnected).toBe(true);
      // New file never leaves the sidebar, nor Import and New file the bar's corner.
      expect(
        within(sidebar).getByRole('button', { name: /^New file/ }),
      ).toBeTruthy();
      const bar = screen.getByRole('toolbar', { name: 'Workspace actions' });
      expect(
        within(bar).getByRole('button', { name: 'New file' }),
      ).toBeTruthy();
      expect(within(bar).getByRole('button', { name: /^Import/ })).toBeTruthy();
    }
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('keeps dashboard navigation available when thumbnail preparation fails', async () => {
    const createPreviewRenderer = vi.fn(() => {
      throw new Error('Thumbnail renderer unavailable');
    });
    renderProduct('/', undefined, createPreviewRenderer);

    await waitFor(() => expect(createPreviewRenderer).toHaveBeenCalled());
    const navigation = screen.getByRole('navigation', {
      name: 'Dashboard navigation',
    });
    expect(screen.queryByText('File previews could not load')).toBeNull();
    fireEvent.click(
      within(navigation).getByRole('button', { name: /^Drafts/ }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/drafts'));
    expect(
      screen.getByRole('navigation', { name: 'Dashboard navigation' }),
    ).toBe(navigation);
  });

  it('opens the profiler and opens a benchmark workspace through the product router', async () => {
    const { catalog } = renderProduct('/');
    await screen.findByRole('region', { name: 'Workspace dashboard' });

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          metaKey: true,
          shiftKey: true,
        }),
      );
    });

    expect(
      screen.getByRole('dialog', { name: 'Editor devtools' }),
    ).toBeTruthy();
    expect(screen.getByText(/canvas inactive/)).toBeTruthy();
    await prepareEditor('prepared-bench-workspace');
    vi.mocked(openBenchWorkspace).mockResolvedValue({
      workspaceId: 'prepared-bench-workspace',
      dispose: vi.fn(),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Modern · 1k' }));
    await waitFor(() =>
      expect(window.location.pathname).toBe('/editor/prepared-bench-workspace'),
    );
    expect(openBenchWorkspace).toHaveBeenCalledWith(
      'modern-1k',
      expect.objectContaining({ catalog }),
    );
    expect(
      screen.getByRole('dialog', { name: 'Editor devtools' }),
    ).toBeTruthy();
  });

  it('preserves the injected editor screen outside dashboard routes', async () => {
    await prepareEditor();
    renderProduct('/editor/workspace-1');

    expect(
      await screen.findByRole('heading', { name: 'Editor workspace-1' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Workspace dashboard' }),
    ).toBeNull();
    expect(screen.queryByTestId('product-toaster')).toBeNull();
    expect(editorScreen).toHaveBeenCalledWith(
      { workspaceId: 'workspace-1' },
      undefined,
    );
  });
});
