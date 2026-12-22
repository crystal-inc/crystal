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
import { HOVER_INTENT_MS } from '@repo/shared/react';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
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
vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
  useInspectorContent: () => 'selection',
  usePages: () => pageView.current,
  // The canvas shows the reader's default background in these tests.
  usePageCanvasBackground: () => ({
    background: { pattern: 'plain', color: '#ffffff' },
    setColor: vi.fn(),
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
    <EditorTabsProvider ownerId='test'>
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

  it('dismisses the empty page prompt when opening Agents, only for that page', async () => {
    pageView.current.pages[0]!.emptyCanvasIntroPending = true;
    const { user, rerender } = await renderEditor();
    const prompt = () =>
      screen.queryByRole('textbox', { name: 'Toolbar AI prompt' });
    const agents = screen.getByRole('button', { name: 'Agents' });
    expect(prompt()).toBeTruthy();

    await user.click(agents);
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();
    expect(prompt()).toBeNull();
    await user.click(agents);
    expect(prompt()).toBeNull();

    pageView.current.pages.push({
      id: 'page-2',
      name: 'Page 2',
      emptyCanvasIntroPending: true,
    });
    pageView.current.activePageId = 'page-2';
    rerender(<TestEditor />);
    expect(prompt()).toBeTruthy();
    pageView.current.activePageId = 'page-1';
    rerender(<TestEditor />);
    expect(prompt()).toBeNull();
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
    expect(canvasFrame?.contains(list)).toBe(false);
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

  it('replaces the Agents list with the picked chat and previews history until the pointer leaves', async () => {
    const fake = createFakeAgentSessionService();
    fake.setSessions([
      {
        sessionId: 's1',
        documentId: 'workspace-1',
        model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
        title: '[Account: Emails](crystal-node:a1) Review checkout',
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      },
    ]);
    const { user } = await renderEditor(fake);
    await user.click(screen.getByRole('button', { name: 'Agents' }));
    const list = screen.getByRole('navigation', { name: 'Chats' });
    const row = await within(list).findByRole('button', {
      name: /Account: Emails Review checkout/,
    });
    await user.click(row);
    const chat = screen.getByRole('region', { name: 'Chat' });
    // Only the chat shares the canvas frame.
    const canvasFrame = document.querySelector('[data-work-surface-frame]');
    expect(canvasFrame?.contains(chat)).toBe(true);
    expect(
      within(chat).getByRole('log', { name: 'Agent conversation' }),
    ).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();

    const toggleHistory = screen.getByRole('button', { name: 'Show chats' });
    const composer = within(chat).getByRole('textbox', { name: 'Ask AI' });
    expect(chat.contains(toggleHistory)).toBe(false);
    expect(toggleHistory.getAttribute('aria-expanded')).toBe('false');
    expect(toggleHistory.getAttribute('aria-controls')).toBe(list.id);

    await user.hover(toggleHistory);
    await waitFor(() =>
      expect(toggleHistory.getAttribute('aria-expanded')).toBe('true'),
    );
    expect(canvasFrame?.contains(chat)).toBe(true);
    // The hovered list is laid over the chat, outside the canvas frame, so nothing moves.
    const preview = screen.getByRole('navigation', { name: 'Chats' });
    expect(canvasFrame?.contains(preview)).toBe(false);
    expect(toggleHistory.getAttribute('aria-controls')).toBe(preview.id);
    const current = within(preview).getByRole('button', {
      name: /Account: Emails Review checkout/,
    });
    expect(current.getAttribute('aria-current')).toBe('page');
    await user.unhover(toggleHistory);
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(toggleHistory.getAttribute('aria-expanded')).toBe('false');
    expect(within(chat).getByRole('textbox', { name: 'Ask AI' })).toBe(
      composer,
    );

    await user.hover(toggleHistory);
    fireEvent.click(
      within(
        await screen.findByRole('navigation', { name: 'Chats' }),
      ).getByRole('button', { name: 'New chat' }),
    );
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(
      within(chat).getByRole('heading', { name: 'New chat' }),
    ).toBeTruthy();
  });

  it('pins the list on click, keeps it across chat changes and hides it on the next click', async () => {
    const { user } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Agents' }));
    const list = screen.getByRole('navigation', { name: 'Chats' });
    const newChat = within(list).getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(newChat.disabled).toBe(false));
    await user.click(newChat);
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    const chat = screen.getByRole('region', { name: 'Chat' });
    const composer = within(chat).getByRole('textbox', { name: 'Ask AI' });
    const toggleHistory = screen.getByRole('button', { name: 'Show chats' });
    await user.hover(toggleHistory);
    await user.click(toggleHistory);
    expect(screen.getByRole('button', { name: 'Hide chats' })).toBe(
      toggleHistory,
    );
    expect(document.activeElement).toBe(toggleHistory);
    await user.hover(composer);
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBe(list);
    const canvasFrame = document.querySelector('[data-work-surface-frame]');
    expect(canvasFrame?.contains(chat)).toBe(true);
    expect(canvasFrame?.contains(list)).toBe(false);
    await user.click(within(list).getByRole('button', { name: 'New chat' }));
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBe(list);
    await user.click(toggleHistory);
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show chats' })).toBe(
      toggleHistory,
    );
    // Swapping the icon under a stationary pointer can fire another pointerover.
    fireEvent.pointerOver(toggleHistory.querySelector('svg')!, {
      pointerType: 'mouse',
    });
    expect(toggleHistory.getAttribute('aria-expanded')).toBe('false');
    await user.unhover(toggleHistory);
    await user.hover(toggleHistory);
    expect((await screen.findByRole('navigation', { name: 'Chats' })).id).toBe(
      toggleHistory.getAttribute('aria-controls'),
    );
    await user.unhover(toggleHistory);
    expect(toggleHistory.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggleHistory);
    expect(within(chat).getByRole('textbox', { name: 'Ask AI' })).toBe(
      composer,
    );

    await user.keyboard('{Enter}');
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBe(list);
    await user.click(screen.getByRole('button', { name: 'Hide chat' }));
    expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();
  });

  it('ignores touch and dragging for previews and lets a tap toggle the list directly', async () => {
    const { user } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Agents' }));
    const newChat = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(newChat.disabled).toBe(false));
    await user.click(newChat);
    const toggle = screen.getByRole('button', { name: 'Show chats' });
    const settle = () =>
      act(
        () =>
          new Promise((resolve) => setTimeout(resolve, HOVER_INTENT_MS * 2)),
      );
    fireEvent.pointerOver(toggle, { pointerType: 'mouse', buttons: 1 });
    await settle();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.pointerOut(toggle);
    fireEvent.pointerOver(toggle, { pointerType: 'touch' });
    await settle();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.pointer({ target: toggle, keys: '[TouchA]' });
    expect(screen.getByRole('button', { name: 'Hide chats' })).toBe(toggle);
    await user.pointer({ target: toggle, keys: '[TouchA]' });
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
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

  it('opens Tokens below the titlebar and keeps its panel beside the Agents list', async () => {
    const { user } = await renderEditor();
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

    await user.click(screen.getByRole('button', { name: 'Agents' }));
    expect(screen.getByRole('navigation', { name: 'Chats' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    expect(screen.getByRole('button', { name: 'Tokens' })).toBe(tokens);
    expect(screen.getByText('Tokens panel')).toBe(panel);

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
