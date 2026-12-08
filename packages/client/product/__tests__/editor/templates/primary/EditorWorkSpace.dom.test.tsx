import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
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
import {
  setPendingEditorPrompt,
  takePendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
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
const sceneHasRootNodes = vi.hoisted(() => ({ current: false }));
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
    useWorkspaceDoc: () => ({ id: 'workspace-1' }),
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
  useSceneHasRootNodes: () => sceneHasRootNodes.current,
  useSelectedIds: () => [],
  useSelectionActions: () => ({ setSelection: vi.fn() }),
  useSceneGraph: () => null,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('@/navigation/RouterProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/navigation/RouterProvider')>()),
  useNavigation: () => ({
    route: { screen: 'editor', workspaceId: 'workspace-1' },
    ...navigation,
  }),
}));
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
vi.mock('@/features/editor/ui/empty-canvas/EmptyCanvasIntro', () => ({
  EmptyCanvasIntro: () => <div role='img' aria-label='Empty page mark' />,
}));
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
    forceAiOpen,
    onSubmitAiPrompt,
  }: {
    forceAiOpen: boolean;
    onSubmitAiPrompt(content: string): boolean;
  }) => (
    <>
      {forceAiOpen && <input aria-label='Toolbar AI prompt' />}
      <button
        type='button'
        style={{ pointerEvents: 'auto' }}
        onClick={() => onSubmitAiPrompt('Build a pricing page')}
      >
        Send canvas prompt
      </button>
    </>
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
  setup?: NonNullable<Parameters<typeof renderWithProductData>[1]>['setup'],
) {
  return renderWithProductData(<TestEditor />, {
    agentService: fake.service,
    workspaceId: 'workspace-1',
    setup,
  }).then((result) => ({ ...result, fake }));
}

afterEach(() => {
  cleanup();
  takePendingEditorPrompt('workspace-1');
  localStorage.clear();
  vi.clearAllMocks();
  useViewportStore.getState().resetViewport();
  pageView.current = {
    pages: [{ id: 'page-1', name: 'Page 1', emptyCanvasIntroPending: false }],
    activePageId: 'page-1',
  };
  sceneHasRootNodes.current = false;
  spaceView.current = null;
});

describe('editor work space', () => {
  it('shows the empty page mark once the document has painted, not under the loading bar', async () => {
    pageView.current.pages[0]!.emptyCanvasIntroPending = true;
    act(() =>
      useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' }),
    );
    await renderEditor();
    const mark = () => screen.queryByRole('img', { name: 'Empty page mark' });
    expect(mark()).toBeNull();

    act(() => {
      useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' });
      useRendererStatusStore.getState().markFirstFramePainted();
    });
    expect(mark()).toBeTruthy();
  });

  it('auto-opens the toolbar prompt on an empty canvas opened directly', async () => {
    pageView.current.pages[0]!.emptyCanvasIntroPending = true;
    await renderEditor();

    expect(
      screen.getByRole('textbox', { name: 'Toolbar AI prompt' }),
    ).toBeTruthy();
  });

  it('hands off the dashboard prompt without auto-opening the toolbar prompt on its page', async () => {
    pageView.current.pages[0]!.emptyCanvasIntroPending = true;
    const fake = createFakeAgentSessionService();
    const { rerender } = await renderEditor(fake, (doc) => {
      setPendingEditorPrompt(doc.id, 'Build a landing page');
    });
    const toolbarPrompt = () =>
      screen.queryByRole('textbox', { name: 'Toolbar AI prompt' });
    expect(toolbarPrompt()).toBeNull();

    await waitFor(() =>
      expect(fake.service.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Build a landing page' }),
      ),
    );
    expect(screen.getByRole('region', { name: 'Chat' })).toBeTruthy();
    expect(toolbarPrompt()).toBeNull();

    pageView.current.pages.push({
      id: 'page-2',
      name: 'Page 2',
      emptyCanvasIntroPending: true,
    });
    pageView.current.activePageId = 'page-2';
    rerender(<TestEditor />);
    expect(toolbarPrompt()).toBeTruthy();

    pageView.current.activePageId = 'page-1';
    rerender(<TestEditor />);
    expect(toolbarPrompt()).toBeNull();
  });

  it('opens the Agents list outside the canvas and supports toggle, focus return and lifetime reset', async () => {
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

    await user.click(agents);
    await user.click(screen.getByRole('button', { name: 'Hide chats' }));
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    expect(document.activeElement).toBe(agents);
    expect(screen.queryByRole('button', { name: 'Show chats' })).toBeNull();

    await user.click(agents);
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();
    await act(async () => resetE2EEditorTransientState());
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

  it('opens Tokens below the titlebar and keeps its panel and trigger across Space changes', async () => {
    const { user, rerender } = await renderEditor();
    const tokens = screen.getByRole('button', { name: 'Tokens' });
    await user.click(tokens);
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

    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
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
});
