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
  createPreviewRenderer?: ReturnType<typeof createTestProductServices>['workspacePreview']['createRenderer'],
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
            ...(createPreviewRenderer && { createRenderer: createPreviewRenderer }),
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
  vi.restoreAllMocks();
  vi.clearAllMocks();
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

  it('mounts the preview runtime for the ready catalog', async () => {
    const { catalog } = renderProduct('/');

    await waitFor(() =>
      expect(catalog.previews.subscribe).toHaveBeenCalledOnce(),
    );
  });

  it('keeps dashboard navigation available when thumbnail preparation fails', async () => {
    const createPreviewRenderer = vi.fn(() => {
      throw new Error('Thumbnail renderer unavailable');
    });
    renderProduct('/', undefined, createPreviewRenderer);

    await waitFor(() => expect(createPreviewRenderer).toHaveBeenCalled());
    const navigation = screen.getByRole('navigation', { name: 'Dashboard navigation' });
    expect(screen.queryByText('File previews could not load')).toBeNull();
    fireEvent.click(within(navigation).getByRole('button', { name: /^Drafts/ }));
    await waitFor(() => expect(window.location.pathname).toBe('/drafts'));
    expect(screen.getByRole('navigation', { name: 'Dashboard navigation' })).toBe(navigation);
  });

  it.each([
    // The titlebar carries no route title any more — the sidebar's brand says
    // whose window this is, and each page names itself in its own content: the
    // dashboard by its prompt's question.
    ['/', /^hi\b.*what are we designing today\?/i],
    ['/projects/project-1', 'Project not found'],
  ])(
    'renders %s through the workspace dashboard shell',
    async (path, title) => {
      renderProduct(path);

      expect(
        await screen.findByRole('region', { name: 'Workspace dashboard' }),
      ).toBeTruthy();
      expect(
        await screen.findByRole('heading', { level: 1, name: title }),
      ).toBeTruthy();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      // No side panel is reserved on the dashboard — the slot returns
      // together with its first real occupant, so no toggle floats over the
      // sheet pointing at nothing.
      expect(
        screen.queryByRole('complementary', { name: 'Side panel' }),
      ).toBeNull();
      expect(screen.queryByRole('button', { name: /side panel/i })).toBeNull();
      expect(
        screen.queryByRole('button', { name: /zoom|view options/i }),
      ).toBeNull();
      expect(editorScreen).not.toHaveBeenCalled();
    },
  );

  it('keeps the dashboard window mounted while moving between its pages', async () => {
    renderProduct('/');
    const sidebar = await screen.findByRole('navigation', {
      name: 'Dashboard navigation',
    });
    for (const name of ['Recents', 'Drafts', 'Home', 'Recents']) {
      fireEvent.click(
        within(sidebar).getByRole('button', { name: new RegExp(`^${name}`) }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole('navigation', { name: 'Dashboard navigation' }),
        ).toBe(sidebar),
      );
      expect(sidebar.isConnected).toBe(true);
      // The same controls on every page: nothing appears or vanishes, so
      // nothing around them moves when the page changes.
      expect(
        within(sidebar).getByRole('button', { name: /^New file/ }),
      ).toBeTruthy();
      const bar = screen.getByRole('toolbar', { name: 'Workspace actions' });
      expect(
        within(bar).getByRole('button', { name: 'New file' }),
      ).toBeTruthy();
      expect(within(bar).getByRole('button', { name: /^Import/ })).toBeTruthy();
    }
  });

  it('uses the dashboard as the default route', async () => {
    renderProduct('/');

    expect(await screen.findByRole('region', { name: 'Recents' })).toBeTruthy();
    expect(
      await screen.findByRole('navigation', { name: 'Dashboard navigation' }),
    ).toBeTruthy();
    expect(editorScreen).not.toHaveBeenCalled();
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
    expect(editorScreen).toHaveBeenCalledWith(
      { workspaceId: 'workspace-1' },
      undefined,
    );
  });

  it.each(['/', '/editor/workspace-1'])(
    'leaves toast hosting to the application for %s',
    async (path) => {
      const editorId = `workspace-toast-${crypto.randomUUID()}`;
      if (path === '/editor/workspace-1') await prepareEditor(editorId);
      renderProduct(path === '/' ? path : `/editor/${editorId}`);

      await screen.findByRole('heading', {
        name: path === '/' ? 'Recents' : `Editor ${editorId}`,
      });
      expect(screen.queryByTestId('product-toaster')).toBeNull();
    },
  );

  it('has no title row and claims no drag region inside the work surface', async () => {
    // The window's top strip is dragged by the native shell (its 42px drag
    // band skips interactive controls); the dashboard draws no titlebar.
    renderProduct('/');

    await screen.findByRole('toolbar', { name: 'Workspace actions' });
    const surface = document.querySelector('[data-work-surface]');

    expect(screen.queryByRole('banner')).toBeNull();
    expect(surface?.querySelector('[data-tauri-drag-region]')).toBeNull();
  });
});
