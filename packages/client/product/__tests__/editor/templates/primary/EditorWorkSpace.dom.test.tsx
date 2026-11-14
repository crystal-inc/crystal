import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { nodeSceneTarget } from '@repo/engine/scene';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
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
import { useEditorTabsBinding } from '@/features/editor/core/hooks/useEditorTabsBinding';
import type { CanvasResourceDescriptor } from '@/features/editor/core/editor-space/editorSpace';
import type { EditorPane } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useRolloutFeature } from '@/features/rollouts/useRolloutFeature';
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

vi.mock('@/features/rollouts/useRolloutFeature', async (load) => ({
  ...(await load<typeof import('@/features/rollouts/useRolloutFeature')>()),
  useRolloutFeature: vi.fn(() => true),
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
      document: workspace.document ?? { id: 'workspace-1' },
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

function BoundTestEditor() {
  useEditorTabsBinding();
  return <PrimaryLayout workspaceId='workspace-1' />;
}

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
    userEventOptions: { delay: null },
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
  mainCanvasViewState.page.getState().setActivePageId(null);
  canvasSpace.current = null;
  spaceView.current = null;
});

async function openNewChat(
  user: Awaited<ReturnType<typeof renderEditor>>['user'],
) {
  const chat = screen.queryByRole('region', { name: 'Chat' });
  if (chat && !screen.queryByRole('navigation', { name: 'Chats' }))
    await user.click(screen.getByRole('button', { name: 'Show chats' }));
  if (!screen.queryByRole('navigation', { name: 'Chats' }))
    await user.click(screen.getByRole('button', { name: 'Agents' }));
  await user.click(
    within(screen.getByRole('navigation', { name: 'Chats' })).getByRole(
      'button',
      { name: 'New chat' },
    ),
  );
}

describe('editor work space', () => {
  it('remembers separate Design and Code chat widths and collapsed states across switches and remounts', async () => {
    const mounted = await renderEditor();
    const { user } = mounted;
    await openNewChat(user);
    const width = () =>
      within(screen.getByRole('region', { name: 'Chat' }))
        .getByRole('separator')
        .getAttribute('aria-valuenow');
    const resize = async (keys: string) => {
      const handle = within(
        screen.getByRole('region', { name: 'Chat' }),
      ).getByRole('separator');
      handle.focus();
      await user.keyboard(keys);
    };
    await resize('[ArrowLeft]');
    expect(width()).toBe('428');
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(width()).toBe('560');
    await resize('[ArrowLeft][ArrowLeft]');
    expect(width()).toBe('576');
    await user.click(screen.getByRole('button', { name: 'Hide chat' }));
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(width()).toBe('428');
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    await user.keyboard('{Meta>}e{/Meta}');
    expect(width()).toBe('576');
    await user.click(screen.getByRole('button', { name: 'Design' }));
    await user.click(screen.getByRole('button', { name: 'Hide chat' }));
    mounted.unmount();
    const next = await renderEditor();
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    await next.user.click(screen.getByRole('button', { name: 'Code' }));
    expect(width()).toBe('576');
    await next.user.click(screen.getByRole('button', { name: 'Design' }));
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    await openNewChat(next.user);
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
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.getByRole('region', { name: 'Chat' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show chats' }));
    const newChat = within(
      screen.getByRole('navigation', { name: 'Chats' }),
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
    const send = vi.mocked(fake.service.sendMessage);
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    const [{ sessionId, text }] = send.mock.lastCall!;
    const { turnId } = await send.mock.results[0]!.value;
    await user.click(screen.getByRole('button', { name: 'Hide chat' }));
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Code' }));
    const chat = screen.getByRole('region', { name: 'Chat' });
    act(() =>
      fake.emit(
        sessionId,
        turnId,
        { kind: 'turn.queued', ordinal: 1, text, attachmentIds: [] },
        {
          kind: 'message.completed',
          step: 0,
          text: 'The original task is complete.',
        },
        { kind: 'turn.completed' },
      ),
    );
    await waitFor(() =>
      expect(within(chat).getByRole('log').textContent).toContain(
        'The original task is complete.',
      ),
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
        within(screen.getByRole('region', { name: 'Chat' })).getByText(
          `Open ${to} mode`,
        ),
      ).toBeTruthy();
      expect(fake.service.createSession).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
    },
  );

  it('keeps Design available and hides Code when the rollout is disabled', async () => {
    vi.mocked(useRolloutFeature).mockReturnValue(false);
    try {
      const { user, fake } = await renderEditor();
      expect(screen.queryByRole('button', { name: 'Code' })).toBeNull();
      expect(screen.getByTestId('editor-canvas')).toBeTruthy();
      expect(
        screen.queryByRole('tablist', { name: 'Code preview tabs' }),
      ).toBeNull();
      await user.click(
        screen.getByRole('button', { name: 'Send canvas prompt' }),
      );
      const send = vi.mocked(fake.service.sendMessage);
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      const [{ sessionId, text, editorContext }] = send.mock.lastCall!;
      expect(editorContext).not.toHaveProperty('mode');
      const { turnId } = await send.mock.results[0]!.value;
      act(() =>
        fake.emit(
          sessionId,
          turnId,
          { kind: 'turn.queued', ordinal: 1, text, attachmentIds: [] },
          {
            kind: 'artifact.available',
            toolCallId: 'old-code-card',
            artifact: {
              kind: 'ui',
              component: 'action-card',
              id: 'ui:old-code-card',
              title: 'Open Code mode',
              action: { type: 'open-code-mode' },
              references: [],
            },
          },
          { kind: 'turn.completed' },
        ),
      );
      await screen.findByText(text);
      expect(screen.queryByText('Open Code mode')).toBeNull();
    } finally {
      vi.mocked(useRolloutFeature).mockReturnValue(true);
    }
  });

  it('opens a chat browser card in the Code preview without creating a Space', async () => {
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
            <BoundTestEditor />
          </EditorSpaceProvider>
        </EditorTabsProvider>,
        {
          agentService: fake.service,
          workspaceId: 'workspace-1',
          setup: (doc) => {
            workspace.document = doc;
            mainCanvasViewState.page
              .getState()
              .setActivePageId(doc.getPages()[0]!.id);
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

      await waitFor(() => {
        const editor = canvasSpace.current!;
        expect(
          editor.selectedCodeBrowser?.adapter.captureViewState?.(),
        ).toMatchObject({
          url,
          workspaceId: 'workspace-1',
        });
        expect(editor.codeBrowserTabs).toHaveLength(1);
        expect(editor.panelSpace).toBeNull();
      });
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
    let catalogue: import('@repo/api-contracts').CodeProject[] = [];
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
          const existing = catalogue.find(({ id }) => id === selected.id);
          if (existing) return { project: existing };
          const { connected: _connected, ...secondary } = selected;
          const entry = catalogue.some(({ connected }) => connected)
            ? secondary
            : selected;
          catalogue = [...catalogue, entry];
          return { project: entry };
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
              <BoundTestEditor />
            </EditorSpaceProvider>
          </EditorTabsProvider>
        </AuthServicesProvider>,
        {
          agentService: fake.service,
          workspaceId: 'workspace-1',
          setup: (doc) => {
            workspace.document = doc;
            mainCanvasViewState.page
              .getState()
              .setActivePageId(doc.getPages()[0]!.id);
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
      expect(
        within(sources).queryByRole('button', { name: 'Add repository' }),
      ).toBeNull();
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
      await user.click(await screen.findByRole('button', { name: 'Connect' }));
      await waitFor(() =>
        expect(codeProject).toHaveBeenCalledWith(
          'workspace-1',
          {
            action: 'connect_folder',
            directory: '/projects/from-agent',
            add: true,
          },
          expect.any(String),
        ),
      );
      await screen.findByRole('button', { name: 'Connected' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(pickFiles).toHaveBeenCalledOnce();
      expect(screen.getByText('Preview for Site')).toBeTruthy();
      expect(screen.queryByText('Preview for Agent folder')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Use in chat' }));
      expect(
        screen.getByText(
          'Connect this repository: https://github.com/Acme/website.git',
        ),
      ).toBeTruthy();

      const selector = await screen.findByRole('button', {
        name: 'Main project: Site',
      });
      expect(selector.textContent).toBe('Site, Agent folder');
      await user.click(selector);
      expect(screen.getByRole('menuitem', { name: 'Site' }).textContent).toBe(
        'SiteMain',
      );
      await user.click(screen.getByRole('menuitem', { name: 'Agent folder' }));
      await screen.findByText('Preview for Agent folder');
      expect(screen.queryByText('Preview for Site')).toBeNull();
      expect(codeProject).toHaveBeenCalledWith(
        'workspace-1',
        { action: 'set_main', projectId: folderFromCard.id },
        expect.any(String),
      );

      await user.click(
        screen.getByRole('button', { name: 'Main project: Agent folder' }),
      );
      await user.click(
        screen.getByRole('menuitem', { name: 'Add another project' }),
      );
      const connected = within(
        screen.getByRole('list', { name: 'Connected projects' }),
      );
      expect(connected.getByText('Site')).toBeTruthy();
      expect(connected.getByText('Agent folder')).toBeTruthy();
      expect(connected.getByText('Main')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Add folder' })).toBeTruthy();
    } finally {
      clearAllToasts();
      cleanup();
      getHost.mockRestore();
    }
  }, 60_000);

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

  it('opens the chat list alone from the titlebar, right of the canvas', async () => {
    const { user } = await renderEditor();
    const titlebar = screen.getByRole('banner', { name: 'Editor titlebar' });
    expect(
      screen.queryByRole('group', { name: 'Workspace actions' }) &&
        within(
          screen.getByRole('group', { name: 'Workspace actions' }),
        ).queryByRole('button', { name: 'New chat' }),
    ).toBeFalsy();
    const agents = within(titlebar).getByRole('button', { name: 'Agents' });
    expect(agents.getAttribute('aria-pressed')).toBe('false');
    await user.click(agents);
    expect(agents.getAttribute('aria-pressed')).toBe('true');
    const list = screen.getByRole('navigation', { name: 'Chats' });
    const canvasFrame = document.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    // The list sits outside the canvas's container, after it.
    expect(list.parentElement).toBe(canvasFrame?.parentElement);
    expect(
      canvasFrame!.compareDocumentPosition(list) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    await user.click(agents);
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
  });

  it('opens a picked chat beside the list, and keeps either one alone', async () => {
    const fake = createFakeAgentSessionService();
    fake.setSessions([
      {
        sessionId: 's1',
        documentId: 'workspace-1',
        model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
        title: '[Account — Emails](crystal-node:a1) Review checkout',
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      },
    ]);
    const { user, rerender } = await renderEditor(fake);
    await user.click(screen.getByRole('button', { name: 'Agents' }));
    const list = screen.getByRole('navigation', { name: 'Chats' });
    const row = await within(list).findByRole('button', {
      name: /Account — Emails Review checkout/,
    });
    await user.click(row);
    const chat = screen.getByRole('region', { name: 'Chat' });
    // The chat shares the canvas's container.
    expect(
      document.querySelector('[data-work-surface-frame]')?.contains(chat),
    ).toBe(true);
    expect(
      within(chat).getByRole('log', { name: 'Agent conversation' }),
    ).toBeTruthy();
    expect(row.getAttribute('aria-current')).toBe('page');

    const toggleHistory = screen.getByRole('button', { name: 'Hide chats' });
    const controlRail = toggleHistory.parentElement;
    const composer = within(chat).getByRole('textbox', { name: 'Ask AI' });
    expect(chat.contains(toggleHistory)).toBe(false);
    expect(controlRail?.parentElement).toBe(list.parentElement);
    expect(toggleHistory.getAttribute('aria-expanded')).toBe('true');
    expect(toggleHistory.getAttribute('aria-controls')).toBe(list.id);

    await user.click(toggleHistory);
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Chat' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show chats' })).toBe(
      toggleHistory,
    );
    expect(toggleHistory.parentElement).toBe(controlRail);
    expect(document.activeElement).toBe(toggleHistory);
    expect(toggleHistory.getAttribute('aria-expanded')).toBe('false');
    expect(within(chat).getByRole('textbox', { name: 'Ask AI' })).toBe(
      composer,
    );

    spaceView.current = { anchor: 'space-1', panes: [] };
    rerender(<TestEditor />);
    expect(screen.getByRole('region', { name: 'Chat' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show chats' }));
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBe(list);
    expect(screen.getByRole('button', { name: 'Hide chats' })).toBe(
      toggleHistory,
    );
    expect(toggleHistory.parentElement).toBe(controlRail);
    expect(document.activeElement).toBe(toggleHistory);
    await user.click(screen.getByRole('button', { name: 'Hide chat' }));
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();

    const newChat = within(
      screen.getByRole('navigation', { name: 'Chats' }),
    ).getByRole<HTMLButtonElement>('button', { name: 'New chat' });
    await waitFor(() => expect(newChat.disabled).toBe(false));
    await user.click(newChat);
    expect(
      within(screen.getByRole('region', { name: 'Chat' })).getByRole('log', {
        name: 'Agent conversation',
      }),
    ).toBeTruthy();
  });

  it('closes the list without opening a chat and returns focus to Agents', async () => {
    const { user } = await renderEditor();
    const agents = screen.getByRole('button', { name: 'Agents' });
    await user.click(agents);
    await user.click(screen.getByRole('button', { name: 'Hide chats' }));
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    expect(document.activeElement).toBe(agents);
    expect(screen.queryByRole('button', { name: 'Show chats' })).toBeNull();
  });

  it('toggles the chat on Cmd+E with its draft focused, leaving canvas text editing alone', async () => {
    const { fake, user } = await renderEditor();
    act(() => {
      fake.service.drafts.get('workspace-1', null).setText('Unsent draft');
    });
    const canvas = screen.getByTestId('editor-canvas');
    const editing = document.createElement('div');
    editing.contentEditable = 'true';
    editing.setAttribute('contenteditable', 'true');
    canvas.append(editing);
    expect(fireEvent.keyDown(editing, { key: 'e', metaKey: true })).toBe(true);
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();

    await waitFor(() => expect(fake.service.listModels).toHaveBeenCalled());
    await waitFor(() =>
      expect(fireEvent.keyDown(canvas, { key: 'e', metaKey: true })).toBe(
        false,
      ),
    );
    const input = await screen.findByRole('textbox', { name: 'Ask AI' });
    expect(input.textContent).toBe('Unsent draft');
    await waitFor(() => expect(document.activeElement).toBe(input));

    await user.hover(
      screen.getByRole('button', { name: 'Hide chat', description: '⌘E' }),
    );
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Hide chat ⌘E');
    expect(tooltip.querySelector('kbd')?.textContent).toBe('⌘E');

    // ⌘E is a toggle: from inside the chat's own prompt it closes the chat.
    expect(fireEvent.keyDown(input, { key: 'e', metaKey: true })).toBe(false);
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    expect(document.activeElement).not.toBe(input);
    // …and opens the same draft again, focused.
    expect(fireEvent.keyDown(canvas, { key: 'e', metaKey: true })).toBe(false);
    const reopened = await screen.findByRole('textbox', { name: 'Ask AI' });
    expect(reopened.textContent).toBe('Unsent draft');
    await waitFor(() => expect(document.activeElement).toBe(reopened));
  });

  it('keeps the workspace Tokens panel and its trigger mounted across Space changes', async () => {
    const { user, rerender } = await renderEditor();
    const tokens = screen.getByRole('button', { name: 'Tokens' });
    await user.click(tokens);
    const panel = screen.getByText('Tokens panel');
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
    expect(screen.getByRole('button', { name: 'Tokens' })).toBe(tokens);
    expect(screen.getByText('Tokens panel')).toBe(panel);

    spaceView.current = {
      anchor: 'space-1',
      panes: [canvasPane('another-file')],
    };
    rerender(<TestEditor />);
    expect(screen.getByRole('button', { name: 'Tokens' })).toBe(tokens);
    expect(screen.getByText('Tokens panel')).toBe(panel);

    await user.click(tokens);
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    await user.click(tokens);
    expect(screen.getByText('Tokens panel')).toBeTruthy();
    const reopened = screen.getByText('Tokens panel');
    spaceView.current = {
      anchor: 'space-1',
      panes: [canvasPane('workspace-1')],
    };
    rerender(<TestEditor />);
    expect(screen.getByText('Tokens panel')).toBe(reopened);

    await user.click(screen.getByRole('button', { name: 'Agents' }));
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    spaceView.current = null;
    rerender(<TestEditor />);
    expect(screen.getByRole('button', { name: 'Tokens' })).toBe(tokens);
    expect(screen.getByText('Tokens panel')).toBe(reopened);
  });

  it('starts the canvas prompt on an offered model when an excluded family is listed first', async () => {
    const argon = {
      ...SCRIPTED_MODEL,
      id: 'crystal:google-vertex:gemini-4-argon',
      displayName: 'Gemini 4 Argon',
    };
    const fake = createFakeAgentSessionService({
      models: [
        {
          ...argon,
          id: 'crystal:google-vertex:gemini-3.5-flash-lite',
          displayName: 'Gemini 3.5 Flash-Lite',
        },
        argon,
      ],
    });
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
    expect(screen.getByRole('region', { name: 'Chat' })).toBeTruthy();
    expect(fake.service.createSession).toHaveBeenCalledOnce();
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ model: argon }),
    );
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

  it('resets an open Agents panel through the editor lifetime port', async () => {
    const { user } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Agents' }));
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();
    await act(async () => resetE2EEditorTransientState());
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
  });
});
