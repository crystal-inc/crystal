import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import type { WorkspaceDoc } from '@repo/workspace';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import * as platform from '@/platform';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import type { CanvasResourceDescriptor } from '@/features/editor/core/editor-space/editorSpace';
import type { EditorPane } from '@/features/editor/core/workspace/EditorSpaceContext';
import { PrimaryLayout } from '@/features/editor/templates/primary/Layout';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { resetE2EEditorTransientState } from '@/features/e2e-fixtures/editorTransientStateReset';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';

// Account authentication is covered by ProductApp; these fixtures exercise editor chrome.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));

vi.mock('@/shared/utils/keyboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/utils/keyboard')>()),
  isApplePlatform: true,
}));

const pageView = vi.hoisted(() => ({
  current: {
    pages: [{ id: 'page-1', name: 'Page 1', emptyCanvasIntroPending: false }],
    activePageId: 'page-1',
  },
}));
const sceneRootIds = vi.hoisted(() => ({ current: [] as string[] }));
const workspace = vi.hoisted(() => ({
  id: 'workspace-1',
  getPages: () => pageView.current.pages,
  subscribePages: () => () => undefined,
  document: null as WorkspaceDoc | null,
}));
const canvasSpace = vi.hoisted(() => ({
  current: null as ReturnType<
    typeof import('@/features/editor/core/workspace/EditorSpaceContext').useEditorSpace
  >,
}));
const spaceView = vi.hoisted(() => ({
  current: null as { anchor: string; panes: readonly EditorPane[] } | null,
}));

vi.mock('@/features/editor/core/workspace/EditorSpaceContext', async (load) => {
  const actual =
    await load<
      typeof import('@/features/editor/core/workspace/EditorSpaceContext')
    >();
  const { createEditorSpace } =
    await import('@/features/editor/core/editor-space/editorSpace');
  const space = createEditorSpace();
  return {
    ...actual,
    useEditorSpace: () => {
      const editor = actual.useEditorSpace();
      if (editor) canvasSpace.current = editor;
      const stage = spaceView.current;
      if (!stage) return editor;
      return {
        present() {},
        getVisiblePaneContents: () => [],
        getMainAnchor: () => 'page:workspace-1:page-1',
        bindCodeProjectPreview: () => () => undefined,
        ...editor,
        anchor: stage.anchor,
        panelSpace: stage.panes,
        layout: { maximizedPaneId: null, shares: {} },
        workArea: { width: 900, height: 620, x: 0, y: 42 },
        getWorkspaceKey: () => 'workspace-1',
        space,
      };
    },
  };
});
vi.mock('@/features/editor/ui/editor/components/PanelSpaceSurface', () => ({
  PanelSpaceSurface: () => <section aria-label='Space views' />,
}));

const navigation = vi.hoisted(() => ({
  navigate: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
}));

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', () => ({
  useBootstrapWorkspace: () => ({ state: 'ready', doc: {}, surface: {} }),
}));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceDocContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceDocContext')
    >()),
    useOptionalWorkspaceDoc: () => workspace.document,
    WorkspaceDocProvider: ({ children }: { children: React.ReactNode }) =>
      children,
    useWorkspaceDoc: () => workspace.document ?? workspace,
  }),
);
vi.mock('@/features/editor/core/workspace/WorkspaceSurfaceProvider', () => ({
  WorkspaceSurfaceProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock('@/features/canvas-autocomplete/CanvasAutocomplete', () => ({
  CanvasAutocomplete: () => null,
}));
vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
  useInspectorContent: () => 'selection',
  usePages: () => pageView.current,
  // The canvas shows the reader's default background in these tests.
  usePageCanvasBackground: () => ({
    background: { pattern: 'plain', color: '#ffffff' },
    own: false,
    setBackground: vi.fn(),
  }),
  useSceneRootIds: () => sceneRootIds.current,
  useSelectedIds: () => [],
  useSelectionActions: () => ({ setSelection: vi.fn() }),
  useSceneGraph: () => null,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
  useWorkspaceSyncStatus: () => null,
}));
vi.mock('@/navigation/RouterProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/navigation/RouterProvider')>()),
  useNavigation: () => ({
    route: { screen: 'editor', workspaceId: 'workspace-1' },
    ...navigation,
  }),
}));
// The canvas renderer is replaced below; keep its real state ports available to the mode switch.
vi.mock(
  '@/features/editor/core/workspace/CanvasSessionContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/CanvasSessionContext')
    >()),
    useCanvasSession: () => ({
      document: { id: 'workspace-1' },
      binding: { state: mainCanvasViewState, isCurrent: () => true },
    }),
  }),
);
vi.mock('@/features/editor/ui/editor', async () => {
  const { EditorContent } =
    await import('@/features/editor/ui/editor/components/Content');
  return {
    Editor: {
      Provider: ({ children }: { children: React.ReactNode }) => children,
      Content: EditorContent,
      Canvas: () => <div data-testid='editor-canvas' />,
    },
  };
});
vi.mock('@/features/editor/ui/layers', () => ({
  Layers: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
    Tree: () => null,
  },
}));
vi.mock('@/features/tokens/canvas/components/CanvasTokensModule', () => ({
  CanvasTokensModule: () => null,
}));
vi.mock('@/features/tokens/shared/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/tokens/shared/hooks')>()),
  useActiveSetApplicableTokens: () => ({
    setName: null,
    tokens: [],
    applicable: false,
    emptyReason: 'no-sets' as const,
  }),
}));
vi.mock('@/features/tokens/panel', () => ({
  TokensView: () => <div>Tokens panel</div>,
  TokensTitlebarActions: () => null,
}));
vi.mock('@/features/editor/templates/primary/Toolbar', () => ({
  PrimaryToolbar: ({
    onSubmitAiPrompt,
  }: {
    onSubmitAiPrompt(content: string): boolean;
  }) => (
    <button
      type='button'
      style={{ pointerEvents: 'auto' }}
      onClick={() => onSubmitAiPrompt('Build a pricing page')}
    >
      Send canvas prompt
    </button>
  ),
}));
vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => <div>Inspector content</div>,
}));
vi.mock('@/features/editor/templates/primary/TopBarPages', () => ({
  TopBarPages: () => <div data-testid='topbar-pages'>Pages</div>,
}));
vi.mock('@/features/editor/templates/primary/TopBarResources', () => ({
  TopBarResources: () => null,
}));
vi.mock('@/features/editor/templates/primary/TopBarWorkspace', () => ({
  TopBarWorkspace: () => <div data-testid='topbar-workspace'>Workspace</div>,
}));

function TestEditor() {
  return (
    <EditorTabsProvider
      ownerId='test'
      createBrowser={() => null}
      createCanvas={() => null}
    >
      <PrimaryLayout workspaceId='workspace-1' />
    </EditorTabsProvider>
  );
}

function renderEditor(
  fake = createFakeAgentSessionService(),
  setup?: (doc: WorkspaceDoc) => void,
) {
  return renderWithProductData(<TestEditor />, {
    agentService: fake.service,
    workspaceId: 'workspace-1',
    setup,
  }).then((result) => ({ ...result, fake }));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  useViewportStore.getState().resetViewport();
  pageView.current.pages[0]!.emptyCanvasIntroPending = false;
  sceneRootIds.current = [];
  workspace.document = null;
  mainCanvasViewState.selection.getState().clearSelection();
  canvasSpace.current = null;
  spaceView.current = null;
});

describe('editor work space', () => {
  it('remembers separate Design and Code chat widths and collapsed states across switches and remounts', async () => {
    const mounted = await renderEditor();
    const { user } = mounted;
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    const width = () =>
      within(screen.getByRole('region', { name: 'AI chat' }))
        .getByRole('separator')
        .getAttribute('aria-valuenow');
    const resize = async (keys: string) => {
      const handle = within(
        screen.getByRole('region', { name: 'AI chat' }),
      ).getByRole('separator');
      handle.focus();
      await user.keyboard(keys);
    };
    await resize('[ArrowRight]');
    expect(width()).toBe('428');
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(width()).toBe('560');
    await resize('[ArrowRight][ArrowRight]');
    expect(width()).toBe('576');
    await user.click(screen.getByRole('button', { name: 'Close AI chat' }));
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(width()).toBe('428');
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open AI chat' }));
    expect(width()).toBe('576');
    await user.click(screen.getByRole('button', { name: 'Design' }));
    await user.click(screen.getByRole('button', { name: 'Close AI chat' }));
    mounted.unmount();
    const next = await renderEditor();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    await next.user.click(screen.getByRole('button', { name: 'Code' }));
    expect(width()).toBe('576');
    await next.user.click(screen.getByRole('button', { name: 'Design' }));
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    await next.user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(width()).toBe('428');
  });

  it('preserves Design selection and saved maximize state when the mode switch enters and exits Code', async () => {
    const { user } = await renderWithProductData(
      <EditorTabsProvider
        ownerId='test'
        createBrowser={() => null}
        createCanvas={() => null}
      >
        <EditorSpaceProvider>
          <PrimaryLayout workspaceId='workspace-1' />
        </EditorSpaceProvider>
      </EditorTabsProvider>,
      {
        workspaceId: 'workspace-1',
        agentService: createFakeAgentSessionService().service,
      },
    );
    const selection = mainCanvasViewState.selection;
    act(() => {
      selection.getState().select(nodeSceneTarget('selected-design-node'));
      canvasSpace.current!.layoutOwner.maximize('main');
    });
    const designSelection = selection.getState().selection;
    const designLayout = canvasSpace.current!.layoutOwner.getSnapshot();
    expect(designSelection.targets.size).toBe(1);
    expect(designLayout.maximizedPaneId).toBe('main');
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(selection.getState().selection).toBe(designSelection);
    expect(canvasSpace.current!.layoutOwner.getSnapshot()).toBe(designLayout);
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(selection.getState().selection).toBe(designSelection);
    expect(canvasSpace.current!.layoutOwner.getSnapshot()).toBe(designLayout);
  });

  it('opens a new task on entering Code with no conversation selected, without closing its panel again', async () => {
    const { user, fake } = await renderEditor();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    const newChat = within(
      screen.getByRole('banner', { name: 'Editor titlebar' }),
    ).getByRole<HTMLButtonElement>('button', { name: 'New chat' });
    await waitFor(() => expect(newChat.disabled).toBe(false));
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(
      screen.getByText('Project previews are available in the desktop app.'),
    ).toBeTruthy();
  });

  it('reopens the selected chat when entering Code instead of replacing it with a new task', async () => {
    const { user, fake } = await renderEditor();
    await user.click(
      screen.getByRole('button', { name: 'Send canvas prompt' }),
    );
    await waitFor(() =>
      expect(fake.service.createSession).toHaveBeenCalledOnce(),
    );
    await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalled());
    const submittedSession = vi.mocked(fake.service.sendMessage).mock
      .calls[0]![0].sessionId;
    const subscriptions = vi.spyOn(fake.service.timelines, 'subscribe');
    await user.click(screen.getByRole('button', { name: 'Close AI chat' }));
    subscriptions.mockClear();
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    expect(subscriptions).toHaveBeenCalledWith(
      submittedSession,
      expect.any(Function),
    );
    expect(fake.service.createSession).toHaveBeenCalledOnce();
  });

  it.each([
    { from: 'Design', to: 'Code', action: 'open-code-mode' as const },
    { from: 'Code', to: 'Design', action: 'open-design-mode' as const },
  ])(
    'enters $to from a chat action only when clicked and keeps the same conversation',
    async ({ from, to, action }) => {
      const { user, fake } = await renderEditor(undefined, (doc) => {
        workspace.document = doc;
      });
      await user.click(
        screen.getByRole('button', { name: 'Send canvas prompt' }),
      );
      const send = vi.mocked(fake.service.sendMessage);
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      const [{ sessionId, text }] = send.mock.lastCall!;
      const { turnId } = await send.mock.results[0]!.value;
      if (from === 'Code')
        await user.click(screen.getByRole('button', { name: 'Code' }));
      act(() =>
        fake.emit(
          sessionId,
          turnId,
          { kind: 'turn.queued', ordinal: 1, text, attachmentIds: [] },
          {
            kind: 'artifact.available',
            toolCallId: 'show-code-mode',
            artifact: {
              kind: 'ui',
              component: 'action-card',
              id: 'ui:code-mode',
              title: `Open ${to} mode`,
              action: { type: action },
              references: [],
            },
          },
          { kind: 'turn.completed' },
        ),
      );
      const mode = screen.getByRole('button', { name: to });
      const open = await screen.findByRole('button', { name: 'Open' });
      expect(mode.getAttribute('aria-pressed')).toBe('false');

      await user.click(open);

      expect(mode.getAttribute('aria-pressed')).toBe('true');
      expect(
        within(screen.getByRole('region', { name: 'AI chat' })).getByText(
          `Open ${to} mode`,
        ),
      ).toBeTruthy();
      expect(fake.service.createSession).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
    },
  );

  it('opens a chat browser card in Code preview without changing the Design surface', async () => {
    const url = 'https://example.com/preview';
    const host = platform.getClientHost();
    const browser: platform.BrowserHost = {
      create() {
        throw new Error(
          'This test exercises tab ownership without a native guest.',
        );
      },
      openExternal: async () => {},
    };
    const getHost = vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      browser,
    });
    const fake = createFakeAgentSessionService();
    try {
      const { user } = await renderWithProductData(
        <EditorTabsProvider
          ownerId='test'
          createBrowser={(paneId, address, workspaceId) =>
            createBrowserContent(
              browser,
              () => <div>Card preview</div>,
              address,
              {
                paneId,
                workspaceId,
              },
            )
          }
          createCanvas={() => null}
        >
          <EditorSpaceProvider>
            <PrimaryLayout workspaceId='workspace-1' />
          </EditorSpaceProvider>
        </EditorTabsProvider>,
        {
          agentService: fake.service,
          workspaceId: 'workspace-1',
          setup: (doc) => {
            workspace.document = doc;
          },
        },
      );
      await user.click(
        screen.getByRole('button', { name: 'Send canvas prompt' }),
      );
      const send = vi.mocked(fake.service.sendMessage);
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      const [{ sessionId, text }] = send.mock.lastCall!;
      const { turnId } = await send.mock.results[0]!.value;
      await user.click(screen.getByRole('button', { name: 'Code' }));
      const originalAnchor = canvasSpace.current!.getMainAnchor();
      act(() =>
        fake.emit(
          sessionId,
          turnId,
          { kind: 'turn.queued', ordinal: 1, text, attachmentIds: [] },
          {
            kind: 'artifact.available',
            toolCallId: 'show-browser',
            artifact: {
              kind: 'ui',
              component: 'action-card',
              id: 'ui:preview',
              title: 'View preview',
              action: { type: 'open-browser', url },
              references: [],
            },
          },
          { kind: 'turn.completed' },
        ),
      );

      await user.click(await screen.findByRole('button', { name: 'Open' }));

      expect(canvasSpace.current!.codeBrowserTabs).toHaveLength(1);
      expect(canvasSpace.current!.getMainAnchor()).toBe(originalAnchor);
      expect(
        canvasSpace.current!.codeBrowserTabs[0]!.adapter.captureViewState?.(),
      ).toMatchObject({
        url,
        workspaceId: 'workspace-1',
      });
      expect(screen.getByText('Card preview')).toBeTruthy();
    } finally {
      getHost.mockRestore();
    }
  });

  it('opens the project dialog manually and connects exact chat card targets in one click', async () => {
    const project = {
      id: 'site',
      name: 'Site',
      directory: '/projects/site',
      workspaceId: 'workspace-1',
      status: 'ready' as const,
      connected: true as const,
    };
    const folderFromCard = {
      ...project,
      id: 'agent-folder',
      name: 'Agent folder',
      directory: '/projects/canonical',
    };
    const repositoryProject = {
      ...project,
      id: 'website',
      name: 'Website',
      directory: '/projects/website',
      repositoryUrl: 'https://github.com/acme/website',
    };
    const secondaryProject = {
      id: 'sandbox',
      name: 'Sandbox',
      directory: '/projects/sandbox',
      workspaceId: 'workspace-1',
      status: 'ready' as const,
    };
    let catalogue: import('@repo/api-contracts').CodeProject[] = [];
    const account = { id: 1, login: 'alex' };
    const repository = {
      id: 7,
      name: 'website',
      owner: 'acme',
      fullName: 'acme/website',
      private: true,
      defaultBranch: 'main',
      htmlUrl: 'https://github.com/acme/website',
    };
    const componentsRepository = {
      ...repository,
      id: 8,
      name: 'components',
      fullName: 'acme/components',
      htmlUrl: 'https://github.com/acme/components',
    };
    const docsRepository = {
      ...repository,
      id: 9,
      name: 'docs',
      fullName: 'acme/docs',
      htmlUrl: 'https://github.com/acme/docs',
    };
    const pickFiles = vi.fn<platform.FileHost['pickFiles']>(async () => ({
      status: 'selected',
      files: [
        {
          kind: 'directory',
          name: 'Site',
          localReference: { name: 'Site', path: project.directory },
          toFile: async () => {
            throw new Error('Unexpected file read');
          },
        },
        {
          kind: 'directory',
          name: 'Unused folder',
          localReference: { name: 'Unused folder', path: '/projects/unused' },
          toFile: async () => {
            throw new Error('Unexpected file read');
          },
        },
      ],
    }));
    const codeProject = vi.fn<NonNullable<platform.LocalAiHost['codeProject']>>(
      async (_workspaceId, input) => {
        if (input.action === 'connect_folder') {
          const selected =
            input.directory === project.directory ? project : folderFromCard;
          catalogue = [selected];
          return { project: selected };
        }
        if (input.action === 'set_main') {
          catalogue = catalogue.map(({ connected: _connected, ...entry }) =>
            entry.id === input.projectId
              ? { ...entry, connected: true }
              : entry,
          );
        }
        if (input.action === 'get' || input.action === 'set_main') {
          const selected = catalogue.find(({ id }) => id === input.projectId);
          if (!selected) throw new Error('Unknown project');
          return { project: selected };
        }
        if (input.action === 'detach')
          catalogue = catalogue.filter(({ id }) => id !== input.projectId);
        return {
          projects: catalogue.map(({ status, ...entry }) =>
            status === 'preparing' ? { ...entry, status } : entry,
          ),
        };
      },
    );
    let finishRepositoryRead!: () => void;
    const pendingRepositories = new Promise<void>((resolve) => {
      finishRepositoryRead = resolve;
    });
    const readRepositories = vi.fn<platform.RepositoryHost['repositories']>(
      async () => {
        await pendingRepositories;
        return {
          account,
          repositories: [repository, componentsRepository, docsRepository],
        };
      },
    );
    let failDocs = true;
    let finishClone!: () => void;
    const pendingClone = new Promise<void>((resolve) => {
      finishClone = resolve;
    });
    const clone = vi.fn<platform.RepositoryHost['clone']>(
      async (_workspaceId, source, _progress, _signal, add) => {
        if (add && source.kind === 'github') {
          if (source.name === 'components') await pendingClone;
          if (source.name === 'docs' && failDocs) {
            failDocs = false;
            throw new Error('REPOSITORY_CLONE_FAILED');
          }
          const added = {
            ...secondaryProject,
            id: source.name,
            name: source.name,
            directory: `/projects/${source.name}`,
            repositoryUrl: `https://github.com/${source.owner}/${source.name}.git`,
          };
          catalogue = [...catalogue, added];
          return added;
        }
        catalogue = [repositoryProject, secondaryProject];
        return repositoryProject;
      },
    );
    const host = platform.getClientHost();
    const getHost = vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      files: { ...host.files, pickFiles },
      localAi: {
        bindPrincipal: async () => {},
        deviceId: async () => 'device',
        publicKey: async () => 'key',
        signDeviceChallenge: async () => 'signature',
        discover: async () => ({ models: [], diagnostics: [] }),
        async *execute() {},
        acknowledge: async () => {},
        status: async () => null,
        dispose: async () => {},
        codeProject,
        repositories: {
          status: async () => ({
            tools: {
              git: { available: true, source: 'system' },
              github: { available: true, source: 'system' },
            },
            account,
          }),
          connect: async () => account,
          repositories: readRepositories,
          clone,
        },
      },
    });
    const previewHost: platform.BrowserHost = {
      create() {
        throw new Error('The test renders only the project presentation.');
      },
      openExternal: async () => {},
    };
    const fake = createFakeAgentSessionService();
    try {
      const { user } = await renderWithProductData(
        <AuthServicesProvider {...signedInProductAuth()}>
          <EditorTabsProvider
            ownerId='test'
            createBrowser={(paneId, url, workspaceId, codeProject) =>
              createBrowserContent(
                previewHost,
                (request) => <div>Preview for {request.codeProject?.name}</div>,
                url,
                { paneId, workspaceId, codeProject },
              )
            }
            createCanvas={() => null}
          >
            <EditorSpaceProvider>
              <PrimaryLayout workspaceId='workspace-1' />
            </EditorSpaceProvider>
          </EditorTabsProvider>
        </AuthServicesProvider>,
        {
          agentService: fake.service,
          workspaceId: 'workspace-1',
          setup: (doc) => {
            workspace.document = doc;
          },
        },
      );
      await user.click(
        screen.getByRole('button', { name: 'Send canvas prompt' }),
      );
      const send = vi.mocked(fake.service.sendMessage);
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      const [{ sessionId, text }] = send.mock.lastCall!;
      const { turnId } = await send.mock.results[0]!.value;
      await user.click(screen.getByRole('button', { name: 'Add' }));
      await user.click(
        screen.getByRole('menuitem', { name: 'Connect project' }),
      );
      const sources = screen.getByRole('dialog', { name: 'Connect project' });
      expect(
        within(sources).getByRole('button', { name: 'Close' }),
      ).toBeTruthy();
      expect(
        within(sources).queryByRole('button', { name: 'Cancel' }),
      ).toBeNull();
      expect(pickFiles).not.toHaveBeenCalled();
      await waitFor(() => expect(readRepositories).toHaveBeenCalledOnce());
      await user.click(
        within(sources).getByRole('button', { name: 'Add repository' }),
      );
      await act(async () => finishRepositoryRead());
      await screen.findByRole('checkbox', { name: /website/ });
      expect(readRepositories).toHaveBeenCalledOnce();
      expect(clone).not.toHaveBeenCalled();
      const repositoryDialog = screen.getByRole('dialog', {
        name: 'Add repositories',
      });
      const closeRepositoryDialog = within(repositoryDialog).getByRole(
        'button',
        { name: 'Close' },
      );
      const back = within(repositoryDialog).getByRole('button', {
        name: 'Back',
      });
      expect(closeRepositoryDialog.parentElement).toBe(back.parentElement);
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(
        within(sources).getByRole('button', { name: 'Add folder' }),
      );
      await user.click(
        await within(sources).findByRole('button', {
          name: 'Remove Unused folder',
        }),
      );
      expect(pickFiles).toHaveBeenCalledWith({
        kind: 'directory',
        selection: 'multiple',
      });
      expect(
        codeProject.mock.calls.some(
          ([, input]) => input.action === 'connect_folder',
        ),
      ).toBe(false);
      await user.click(
        within(sources).getByRole('button', { name: 'Connect project' }),
      );
      await waitFor(() =>
        expect(codeProject).toHaveBeenCalledWith(
          'workspace-1',
          { action: 'connect_folder', directory: project.directory, add: true },
          expect.any(String),
          expect.any(AbortSignal),
        ),
      );
      expect(screen.queryByText('Preview for Site')).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Code' }));
      await screen.findByText('Preview for Site');

      act(() =>
        fake.emit(
          sessionId,
          turnId,
          { kind: 'turn.queued', ordinal: 1, text, attachmentIds: [] },
          {
            kind: 'artifact.available',
            toolCallId: 'connect-project',
            artifact: {
              kind: 'ui',
              component: 'action-card',
              id: 'ui:connect-project',
              title: 'Connect this folder',
              action: {
                type: 'connect-project',
                directory: '/projects/from-agent',
              },
              references: [],
            },
          },
          {
            kind: 'artifact.available',
            toolCallId: 'connect-repository',
            artifact: {
              kind: 'ui',
              component: 'action-card',
              id: 'ui:connect-repository',
              title: 'Connect this repository',
              action: {
                type: 'connect-project',
                repositoryUrl: 'https://github.com/Acme/website.git',
              },
              references: [],
            },
          },
          { kind: 'turn.completed' },
        ),
      );
      await waitFor(() =>
        expect(screen.getAllByRole('button', { name: 'Connect' })).toHaveLength(
          2,
        ),
      );
      const [connectFolder, connectRepository] = screen.getAllByRole('button', {
        name: 'Connect',
      });
      expect(clone).not.toHaveBeenCalled();
      await user.click(connectFolder!);
      await waitFor(() =>
        expect(codeProject).toHaveBeenCalledWith(
          'workspace-1',
          { action: 'connect_folder', directory: '/projects/from-agent' },
          expect.any(String),
        ),
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(pickFiles).toHaveBeenCalledOnce();
      await screen.findByRole('button', { name: 'Connected' });
      await screen.findByText('Preview for Agent folder');
      expect(screen.queryByText('Preview for Site')).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Main project: Agent folder' })
          .textContent,
      ).toBe('Agent folder');

      await user.click(connectRepository!);
      await waitFor(() => expect(clone).toHaveBeenCalledOnce());
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(clone).toHaveBeenCalledWith(
        'workspace-1',
        {
          kind: 'github',
          accountId: 1,
          repositoryId: 7,
          owner: 'acme',
          name: 'website',
        },
        expect.any(Function),
        expect.any(AbortSignal),
      );
      expect(
        codeProject.mock.calls.filter(
          ([, input]) => input.action === 'connect_folder',
        ),
      ).toHaveLength(2);
      const selector = await screen.findByRole('button', {
        name: 'Main project: Website',
      });
      expect(selector.textContent).toBe('Website, Sandbox');
      expect(screen.getAllByRole('button', { name: 'Connected' })).toHaveLength(
        1,
      );
      await screen.findByText('Preview for Website');
      expect(screen.queryByText('Preview for Agent folder')).toBeNull();
      await user.click(selector);
      const sandbox = screen.getByRole('menuitem', { name: 'Sandbox' });
      expect(
        screen.getByRole('menuitem', { name: 'Website' }).textContent,
      ).toBe('WebsiteMain');
      await user.click(sandbox);
      await screen.findByText('Preview for Sandbox');
      expect(screen.queryByText('Preview for Website')).toBeNull();
      expect(codeProject).toHaveBeenCalledWith(
        'workspace-1',
        { action: 'set_main', projectId: secondaryProject.id },
        expect.any(String),
      );
      const switched = screen.getByRole('button', {
        name: 'Main project: Sandbox',
      });
      expect(switched.textContent).toBe('Sandbox, Website');
      await user.click(switched);
      await user.click(screen.getByRole('menuitem', { name: 'Website' }));
      await screen.findByText('Preview for Website');

      await user.click(screen.getByRole('button', { name: 'Add' }));
      expect(
        screen.getByRole('menuitem', { name: 'Connect project' }),
      ).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Add files' })).toBeTruthy();
      expect(
        screen.queryByRole('menuitem', { name: /Remove project/ }),
      ).toBeNull();
      await user.keyboard('{Escape}');
      await user.click(
        screen.getByRole('button', { name: 'Main project: Website' }),
      );
      await user.click(
        screen.getByRole('menuitem', { name: 'Add another project' }),
      );
      const connected = within(
        screen.getByRole('list', { name: 'Connected projects' }),
      );
      expect(connected.getByText('Website')).toBeTruthy();
      expect(connected.getByText('Main')).toBeTruthy();
      expect(connected.getByText('Sandbox')).toBeTruthy();
      expect(
        connected.queryByRole('button', { name: 'Remove Website' }),
      ).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Add repository' }));
      expect(
        (await screen.findByRole('checkbox', { name: /website/ })).hasAttribute(
          'disabled',
        ),
      ).toBe(true);
      await user.click(screen.getByRole('checkbox', { name: /components/ }));
      await user.type(
        screen.getByRole('searchbox', { name: 'Search repositories' }),
        'docs',
      );
      await user.click(screen.getByRole('checkbox', { name: /docs/ }));
      await user.click(
        screen.getByRole('button', { name: 'Add 2 repositories' }),
      );
      expect(clone).toHaveBeenCalledOnce();
      await user.click(
        screen.getByRole('button', { name: 'Connect 2 projects' }),
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      const importing = screen.getByRole('button', {
        name: 'Main project: Website',
      });
      await waitFor(() =>
        expect(importing.textContent).toBe(
          'Website, Sandbox, components, docs',
        ),
      );
      expect(clone).toHaveBeenCalledTimes(2);
      await user.click(importing);
      expect(
        screen
          .getByRole('menuitem', { name: 'components' })
          .hasAttribute('disabled'),
      ).toBe(true);
      await user.keyboard('{Escape}');
      await act(async () => finishClone());
      const toast = await waitFor(() => {
        const failure = getToastsSnapshot().find(
          ({ message }) => message === 'Couldn’t connect docs.',
        );
        expect(failure?.button?.text).toBe('Retry');
        return failure;
      });
      await waitFor(() =>
        expect(importing.textContent).toBe('Website, Sandbox, components'),
      );
      act(() => {
        toast?.button?.action();
      });
      await waitFor(() => expect(clone).toHaveBeenCalledTimes(4));
      expect(clone.mock.lastCall?.[4]).toBe(true);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.click(
        screen.getByRole('button', { name: 'Main project: Website' }),
      );
      expect(
        screen.getByRole('menuitem', { name: 'Remove project (Sandbox)' }),
      ).toBeTruthy();
      await user.click(
        screen.getByRole('menuitem', { name: 'Remove project (Website)' }),
      );
      const remaining = await screen.findByRole('button', {
        name: 'Choose project',
      });
      expect(remaining.textContent).toBe('Sandbox, components, docs');
      await user.click(remaining);
      expect(screen.getByRole('menuitem', { name: 'Sandbox' })).toBeTruthy();
      await user.keyboard('{Escape}');
      await screen.findByRole('heading', { name: 'Start a project' });
      expect(screen.queryByText('Preview for Website')).toBeNull();
      const [reconnectFolder] = screen.getAllByRole('button', {
        name: 'Connect',
      });
      await user.click(reconnectFolder!);
      await screen.findByRole('button', { name: 'Connected' });
      expect(
        screen.getByRole('button', { name: 'Main project: Agent folder' })
          .textContent,
      ).toBe('Agent folder');
      expect(
        screen
          .getByRole('button', { name: 'Code' })
          .getAttribute('aria-pressed'),
      ).toBe('true');
    } finally {
      finishClone();
      clearAllToasts();
      cleanup();
      getHost.mockRestore();
    }
  });

  it('opens Tokens in the work row under its titlebar and closes it', async () => {
    const { user } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    const space = screen.getByRole('region', { name: 'Tokens' });
    const titlebar = screen.getByRole('banner', { name: 'Editor titlebar' });
    const canvasFrame = document.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    expect(space.parentElement).toBe(canvasFrame?.parentElement);
    expect(
      titlebar.compareDocumentPosition(space) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it('opens a draft chat in the same slot', async () => {
    const { user } = await renderEditor();
    const add = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(add.disabled).toBe(false));
    await user.click(add);
    const chat = screen.getByRole('region', { name: 'AI chat' });
    expect(
      within(chat).getByRole('log', { name: 'Agent conversation' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close AI chat' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it('reopens the active chat with its draft focused and leaves canvas text editing alone', async () => {
    const { user, fake } = await renderEditor();
    const add = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(add.disabled).toBe(false));
    await user.click(add);
    act(() => {
      fake.service.drafts.get('workspace-1', null).setText('Unsent draft');
    });
    expect(screen.getByRole('textbox', { name: 'Ask AI' }).textContent).toBe(
      'Unsent draft',
    );
    await user.click(screen.getByRole('button', { name: 'Close AI chat' }));
    const canvas = screen.getByTestId('editor-canvas');
    const editing = document.createElement('div');
    editing.contentEditable = 'true';
    editing.setAttribute('contenteditable', 'true');
    canvas.append(editing);
    expect(fireEvent.keyDown(editing, { key: 'e', metaKey: true })).toBe(true);
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();

    expect(fireEvent.keyDown(canvas, { key: 'e', metaKey: true })).toBe(false);
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(input.textContent).toBe('Unsent draft');
    expect(document.activeElement).toBe(input);
  });

  it('keeps history in the chat header on Page and Space', async () => {
    const fake = createFakeAgentSessionService();
    fake.setSessions([
      {
        sessionId: 's1',
        documentId: 'workspace-1',
        model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
        title: 'Review checkout',
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      },
    ]);
    const { user, rerender } = await renderEditor(fake);
    expect(screen.queryByRole('button', { name: 'Open AI chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review checkout' })).toBeNull();
    const newTask = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(newTask.disabled).toBe(false));
    await user.click(newTask);
    const pageHistory = screen.getByRole('button', { name: 'Task history' });
    expect(screen.queryByRole('button', { name: 'Review checkout' })).toBeNull();
    await user.click(pageHistory);
    await user.click(
      await screen.findByRole('button', { name: 'Review checkout' }),
    );
    expect(screen.queryByRole('dialog', { name: 'Task history' })).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Review checkout' }),
    ).toBeTruthy();

    spaceView.current = { anchor: 'space-1', panes: [] };
    rerender(<TestEditor />);
    expect(
      screen.queryByRole('button', { name: 'Review checkout' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const history = screen.getByRole('button', { name: 'Task history' });
    expect(history.getAttribute('aria-expanded')).toBe('false');
    await user.click(history);
    const row = await screen.findByRole('button', { name: 'Review checkout' });
    await user.click(row);
    expect(screen.queryByRole('dialog', { name: 'Task history' })).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Review checkout' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close AI chat' }));
    await user.click(screen.getByRole('button', { name: 'Open AI chat' }));
    expect(
      screen.getByRole('heading', { name: 'Review checkout' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Code' }));
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(
      screen.getByRole('heading', { name: 'Review checkout' }),
    ).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Chat controls' })).toBeNull();
    const spaceNewTask = within(
      screen.getByRole('banner', { name: 'Editor titlebar' }),
    ).getByRole<HTMLButtonElement>('button', { name: 'New chat' });
    expect(spaceNewTask.querySelector('svg')).not.toBeNull();
    expect(spaceNewTask.querySelector('span')).toBeNull();
    await waitFor(() => expect(spaceNewTask.disabled).toBe(false));
    await user.click(spaceNewTask);
    expect(
      screen.queryByRole('heading', { name: 'Review checkout' }),
    ).toBeNull();
  });

  it('closes chat on entering another Space and reopens the same task', async () => {
    const fake = createFakeAgentSessionService();
    fake.setSessions([
      {
        sessionId: 'space-task',
        documentId: 'workspace-1',
        model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
        title: 'Compare the browser views',
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      },
    ]);
    const { user, rerender } = await renderEditor(fake);
    const newTask = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(newTask.disabled).toBe(false));
    await user.click(newTask);
    await user.click(screen.getByRole('button', { name: 'Task history' }));
    await user.click(
      await screen.findByRole('button', { name: 'Compare the browser views' }),
    );

    const animate = vi.fn(() => ({
      cancel: vi.fn(),
      finished: Promise.resolve(),
    }));
    const animationProperty = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'animate',
    );
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value: animate,
    });
    const getRect = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.workspacePanel === 'chat')
          return new DOMRect(0, 42, 420, 600);
        if (this.getAttribute('aria-label') === 'Open AI chat')
          return new DOMRect(180, 6, 30, 30);
        return getRect.call(this);
      });
    spaceView.current = { anchor: 'space-1', panes: [] };
    try {
      rerender(<TestEditor />);
      expect(animate).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            transform:
              'translate(180px, -36px) scale(0.07142857142857142, 0.05)',
          }),
        ]),
        expect.objectContaining({ duration: 400 }),
      );
    } finally {
      bounds.mockRestore();
      if (animationProperty)
        Object.defineProperty(
          HTMLElement.prototype,
          'animate',
          animationProperty,
        );
      else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    }
    expect(screen.getByRole('region', { name: 'Space views' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Open AI chat' }));
    expect(
      screen.getByRole('heading', { name: 'Compare the browser views' }),
    ).toBeTruthy();
    const chat = screen.getByRole('region', { name: 'AI chat' });
    spaceView.current = { anchor: 'space-1', panes: [] };
    rerender(<TestEditor />);
    expect(screen.getByRole('region', { name: 'AI chat' })).toBe(chat);

    spaceView.current = { anchor: 'space-2', panes: [] };
    rerender(<TestEditor />);
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
  });

  it('closes Tokens on entering a Space and offers them only for a visible canvas from this file', async () => {
    const { user, rerender } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();
    const canvasPane = (workspaceId: string): EditorPane => {
      const resource: CanvasResourceDescriptor = {
        kind: 'canvas',
        key: workspaceId,
        workspaceId,
      };
      return {
        id: 'space-1',
        anchor: 'space-1',
        hidden: false,
        activeViewId: 'canvas',
        tabs: [
          {
            adapter: {
              descriptor: { viewId: 'canvas', paneId: 'space-1', resource },
              commands: {},
              signal: new AbortController().signal,
              release() {},
            },
            close() {},
            render: null,
          },
        ],
      };
    };
    spaceView.current = {
      anchor: 'space-1',
      panes: [canvasPane('workspace-1')],
    };
    rerender(<TestEditor />);
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    const tokens = screen.getByRole('button', { name: 'Tokens' });
    expect(
      within(
        screen.getByRole('banner', { name: 'Editor titlebar' }),
      ).queryByRole('button', { name: 'Tokens' }),
    ).toBeNull();
    await user.click(tokens);
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    spaceView.current = {
      anchor: 'space-1',
      panes: [canvasPane('another-file')],
    };
    rerender(<TestEditor />);
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tokens' })).toBeNull();

    spaceView.current = {
      anchor: 'space-1',
      panes: [canvasPane('workspace-1')],
    };
    rerender(<TestEditor />);
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    const canvasActions = within(
      screen.getByRole('group', { name: 'Workspace actions' }),
    );
    const newTask = canvasActions.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(newTask.disabled).toBe(false));
    await user.click(newTask);
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
  });

  it('sends the canvas prompt into a new server session', async () => {
    const fake = createFakeAgentSessionService();
    const { user } = await renderEditor(fake);
    await waitFor(() => expect(fake.service.listModels).toHaveBeenCalled());
    await user.click(
      screen.getByRole('button', { name: 'Send canvas prompt' }),
    );
    await waitFor(() =>
      expect(fake.service.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Build a pricing page' }),
      ),
    );
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    expect(fake.service.createSession).toHaveBeenCalledOnce();
  });

  it.each([
    ['', 'Build a pricing page'],
    ['Keep my unsent text', 'Build a pricing page\nKeep my unsent text'],
  ])(
    'recovers a refused canvas prompt with existing draft %j',
    async (initial, expected) => {
      const fake = createFakeAgentSessionService();
      fake.service.createSession = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      if (initial)
        fake.service.drafts.get('workspace-1', null).setText(initial);
      const { user } = await renderEditor(fake);
      await waitFor(() => expect(fake.service.listModels).toHaveBeenCalled());
      await user.click(
        screen.getByRole('button', { name: 'Send canvas prompt' }),
      );
      await waitFor(() =>
        expect(fake.service.createSession).toHaveBeenCalled(),
      );
      await waitFor(() =>
        expect(
          [
            ...screen
              .getByRole('textbox', { name: 'Ask AI' })
              .querySelectorAll('p'),
          ]
            .map((paragraph) => paragraph.textContent)
            .join('\n'),
        ).toBe(expected),
      );
    },
  );

  it('resets an open AI panel through the editor lifetime port', async () => {
    const { user } = await renderEditor();
    const add = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(add.disabled).toBe(false));
    await user.click(add);
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    await act(async () => resetE2EEditorTransientState());
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
  });
});
