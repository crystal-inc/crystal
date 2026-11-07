import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { nodeSceneTarget } from '@repo/engine/scene';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    useOptionalWorkspaceDoc: () => null,
    WorkspaceDocProvider: ({ children }: { children: React.ReactNode }) =>
      children,
    useWorkspaceDoc: () => workspace,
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

function renderEditor(fake = createFakeAgentSessionService()) {
  return renderWithProductData(<TestEditor />, {
    agentService: fake.service,
    workspaceId: 'workspace-1',
  }).then((result) => ({ ...result, fake }));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  useViewportStore.getState().resetViewport();
  pageView.current.pages[0]!.emptyCanvasIntroPending = false;
  sceneRootIds.current = [];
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
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(width()).toBe('428');
    await user.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open chat' }));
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

  it('keeps history in the chat header on Page and in Space', async () => {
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
    expect(screen.queryByText('Review checkout')).toBeNull();
    const newTask = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(newTask.disabled).toBe(false));
    await user.click(newTask);
    await user.click(screen.getByRole('button', { name: 'Task history' }));
    await user.click(
      await screen.findByRole('button', { name: 'Review checkout' }),
    );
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
    const spaceNewTask = within(
      screen.getByRole('banner', { name: 'Editor titlebar' }),
    ).getByRole<HTMLButtonElement>('button', { name: 'New chat' });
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
        expect.objectContaining({ duration: 700 }),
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
