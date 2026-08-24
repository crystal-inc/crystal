import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrimaryLayout } from '@/features/editor/templates/primary/Layout';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

const bootstrap = vi.hoisted(() => ({
  current: {
    state: 'ready',
    doc: {},
    surface: {},
  } as
    | { state: 'ready'; doc: object; surface: object }
    | { state: 'error'; error: string },
}));
const navigation = vi.hoisted(() => ({
  navigate: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
}));
const useNavigation = vi.hoisted(() =>
  vi.fn(() => ({
    route: { screen: 'editor', workspaceId: 'workspace-1' },
    ...navigation,
  })),
);
const pageView = vi.hoisted(() => ({
  current: {
    pages: [
      {
        id: 'page-1',
        name: 'Page 1',
        emptyCanvasIntroPending: false,
      },
    ],
    activePageId: 'page-1',
  },
}));
const sceneRootIds = vi.hoisted(() => ({ current: [] as string[] }));

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', () => ({
  useBootstrapWorkspace: () => bootstrap.current,
}));

vi.mock('@/features/tokens/canvas/components/CanvasTokensModule', () => ({
  // This file is about where the shell puts its chrome. The Tokens module reads
  // the Token store, which these tests deliberately do not stand up.
  CanvasTokensModule: () => null,
}));
vi.mock('@/features/tokens/shared/hooks', async (importOriginal) => ({
  // The canvas column reads the same store for itself now: a module with
  // nothing to scale offers no rule, and only the Token store knows whether
  // there is anything in it. An empty answer is the honest one for a shell
  // with no document — everything else in the barrel stays real.
  ...(await importOriginal<typeof import('@/features/tokens/shared/hooks')>()),
  useActiveSetApplicableTokens: () => ({
    setName: null,
    tokens: [],
    applicable: false,
    emptyReason: 'no-sets' as const,
  }),
}));
vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  WorkspaceDocProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  // The shell holds no document here, but chrome inside it reads the open
  // workspace's identity to scope per-document preferences (the canvas
  // column's module heights). Canvas sync also reads this context; its
  // reachability test never starts a bridge, so the id is all either path needs.
  useWorkspaceDoc: () => ({ id: 'workspace-1' }),
}));

vi.mock('@/features/editor/core/workspace/WorkspaceSurfaceProvider', () => ({
  WorkspaceSurfaceProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const inspectorVisibility = vi.hoisted(() => ({ current: true }));

vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
  useInspectorVisible: () => inspectorVisibility.current,
  useInspectorContent: () => 'selection',
  usePages: () => pageView.current,
  useSceneRootIds: () => sceneRootIds.current,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation,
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

// The real `SidebarHomeView` renders on purpose: it owns the work-space
// controls this suite clicks. Its layer tree is the one piece that cannot come
// along — it reads a real `WorkspaceDoc` off a provider this file stubs out —
// so the tree is mocked instead of the whole view, which would take the
// controls with it.
vi.mock('@/features/editor/ui/layers', () => ({
  Layers: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
    Tree: () => null,
  },
}));

vi.mock('@/features/editor/templates/primary/Toolbar', () => ({
  PrimaryToolbar: ({ forceAiOpen = false }: { forceAiOpen?: boolean }) => (
    <div data-force-ai-open={String(forceAiOpen)}>Editor toolbar</div>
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

// This suite tests the work row's structure and switching behavior. The Tokens
// panel reads a `WorkspaceDoc` off the provider this file stubs out, so only
// that content is mocked; the real chat surface stays integrated.
vi.mock('@/features/tokens/panel', () => ({
  TokensView: () => <div>Tokens panel</div>,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  useViewportStore.getState().resetViewport();
  inspectorVisibility.current = true;
  bootstrap.current = {
    state: 'ready',
    doc: {},
    surface: {},
  };
  pageView.current = {
    pages: [
      {
        id: 'page-1',
        name: 'Page 1',
        emptyCanvasIntroPending: false,
      },
    ],
    activePageId: 'page-1',
  };
  sceneRootIds.current = [];
});

describe('editor work space', () => {
  it('shows only a contextual close control while Tokens or AI is open', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close AI chat' })).toBeTruthy();
  });

  it('layers the first-use mark over a pristine page and forces its AI input open', () => {
    pageView.current = {
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          emptyCanvasIntroPending: true,
        },
      ],
      activePageId: 'page-1',
    };

    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(document.querySelector('[data-empty-canvas-intro]')).toBeTruthy();
    expect(
      screen.getByText('Editor toolbar').getAttribute('data-force-ai-open'),
    ).toBe('true');

    pageView.current = {
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          emptyCanvasIntroPending: false,
        },
      ],
      activePageId: 'page-1',
    };
    sceneRootIds.current = ['first-node'];
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(document.querySelector('[data-empty-canvas-intro]')).toBeNull();
    expect(
      screen.getByText('Editor toolbar').getAttribute('data-force-ai-open'),
    ).toBe('false');
  });

  it('opens tokens beside the canvas and below the shared top bar', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    const space = screen.getByRole('region', { name: 'Tokens' });
    const titlebar = screen.getByRole('banner', { name: 'Editor titlebar' });
    const canvasFrame = document.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    const workRow = canvasFrame?.parentElement;
    const contentColumn = workRow?.parentElement;

    expect(canvasFrame).toBeTruthy();
    expect(workRow).not.toBeNull();
    expect(space.parentElement).toBe(workRow);
    expect(titlebar.parentElement).toBe(contentColumn);
    expect(
      titlebar.compareDocumentPosition(space) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  /**
   * The work-space titlebar slot names whichever surface the space holds. AI
   * chat puts its task title there; Tokens now puts its own name in the same
   * place, at the same level, so the two surfaces read as siblings rather than
   * one having a name and the other a header of its own.
   */
  it('names the Tokens surface in the work-space titlebar, beside the close control', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    // Closed: the titlebar slot is not rendered at all, so no name is claimed.
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    const heading = screen.getByRole('heading', { level: 2, name: 'Tokens' });
    const workSpaceTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-work-space-titlebar]',
    );
    const closeButton = screen.getByRole('button', { name: 'Close Tokens' });

    expect(workSpaceTitlebar?.contains(heading)).toBe(true);
    expect(workSpaceTitlebar?.lastElementChild).toBe(closeButton);
    // The name belongs to the shell, not to the panel below it.
    expect(
      screen.getByRole('region', { name: 'Tokens' }).contains(heading),
    ).toBe(false);
  });

  /** The slot is shared, so the Tokens name must not survive the switch. */
  it('replaces the Tokens name with the task title when the slot switches to chat', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tokens' }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Untitled task' }),
    ).toBeTruthy();
  });

  it('closes the space again from the same control', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it('opens a new task as AI chat in the existing work-space slot', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    const chat = screen.getByRole('region', { name: 'AI chat' });
    const canvasFrame = document.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    expect(chat.parentElement).toBe(canvasFrame?.parentElement);
    expect(chat.querySelector('[data-app-shell-work-space-border]')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    const workSpaceTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-work-space-titlebar]',
    );
    const canvasTitlebar = document.querySelector<HTMLElement>(
      '[data-editor-canvas-titlebar]',
    );
    const taskHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Untitled task',
    });
    const closeButton = screen.getByRole('button', { name: 'Close AI chat' });

    expect(workSpaceTitlebar).toBeTruthy();
    expect(workSpaceTitlebar?.style.width).toBe(chat.style.width);
    expect(workSpaceTitlebar?.contains(taskHeading)).toBe(true);
    expect(workSpaceTitlebar?.lastElementChild).toBe(closeButton);
    expect(chat.contains(taskHeading)).toBe(false);
    expect(
      canvasTitlebar?.contains(screen.getByTestId('topbar-workspace')),
    ).toBe(true);
    expect(canvasTitlebar?.contains(screen.getByTestId('topbar-pages'))).toBe(
      true,
    );

    fireEvent.keyDown(
      within(chat).getByRole('separator', { name: 'Resize panel' }),
      { key: 'ArrowRight' },
    );

    expect(chat.style.width).toBe('428px');
    expect(workSpaceTitlebar?.style.width).toBe(chat.style.width);
  });

  /**
   * The reachability guard for canvas sync.
   *
   * `CanvasSyncPanel` was once registered only into `SIDEBAR_VIEWS`, whose sole
   * renderer is `Sidebar.tsx` — a component this layout does not mount and no
   * production file imports. The feature therefore worked, was tested, and
   * could not be opened by anybody. This test mounts the SHIPPED layout and
   * walks the route a designer walks, so putting the panel back somewhere
   * unreachable fails here rather than after release.
   *
   * It deliberately asserts on copy the panel itself owns (the shell without a
   * local bridge explains that the desktop app is needed), not on the region
   * label — a placeholder with the right `aria-label` would otherwise pass.
   */
  it('opens the real canvas-sync panel from the editor chrome', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Canvas sync' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Canvas sync' }));

    const space = screen.getByRole('region', { name: 'Canvas sync' });
    expect(within(space).getByText(/desktop app/i)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Close Canvas sync' }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Canvas sync' }));
    expect(screen.queryByRole('region', { name: 'Canvas sync' })).toBeNull();
  });

  it('switches the same slot to Tokens and preserves the task transcript', async () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Keep this message{Enter}',
    );

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    const tokens = screen.getByRole('region', { name: 'Tokens' });
    // The Tokens surface is flush like the chat: no framing border, no corner
    // radius. Both spaces fill their slot, so switching between them cannot
    // change the shape of the slot itself.
    expect(
      tokens.querySelector('[data-app-shell-work-space-border]'),
    ).toBeNull();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Untitled task' }));
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    expect(screen.getByText('Keep this message')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });
});
