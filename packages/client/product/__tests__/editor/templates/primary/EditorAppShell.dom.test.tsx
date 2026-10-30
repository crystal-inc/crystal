import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
vi.mock('@/features/ai-agent/queries/useAvailableAgentModels', () => ({
  useAvailableAgentModels: () => ({ data: { models: [], diagnostics: [] } }),
}));

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrimaryLayout as PrimaryLayoutView } from '@/features/editor/templates/primary/Layout';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { APP_SHELL_STORAGE_KEYS } from '@/shared/app-shell';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';

// Account authentication is covered by ProductApp; these fixtures exercise editor chrome.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));

const bootstrap = vi.hoisted(() => ({
  current: {
    state: 'ready',
    doc: {},
    surface: {},
  } as
    | { state: 'ready'; doc: object; surface: object }
    | { state: 'loading' }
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

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', () => ({
  useBootstrapWorkspace: () => bootstrap.current,
}));

// Shell tests use a minimal document fixture and do not exercise suggestions.
vi.mock('@/features/canvas-autocomplete/CanvasAutocomplete', () => ({
  CanvasAutocomplete: () => null,
}));

vi.mock('@/features/tokens/canvas/components/CanvasTokensModule', () => ({
  // This file is about where the shell puts its chrome. The Tokens module reads
  // the Token store, which these tests deliberately do not stand up.
  CanvasTokensModule: () => null,
}));
vi.mock('@/features/canvas-autocomplete/CanvasAutocomplete', () => ({
  CanvasAutocomplete: () => null,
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
vi.mock(
  '@/features/editor/core/workspace/WorkspaceDocContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceDocContext')
    >()),
    WorkspaceDocProvider: ({ children }: { children: React.ReactNode }) =>
      children,
    // The shell holds no document here, but chrome inside it reads the open
    // workspace's identity to scope per-document preferences and session state.
    useWorkspaceDoc: () => ({ id: 'workspace-1', ydoc: { clientID: 1 } }),
    useOptionalWorkspaceDoc: () => null,
  }),
);

vi.mock('@/features/editor/core/workspace/WorkspaceSurfaceProvider', () => ({
  WorkspaceSurfaceProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const inspectorVisibility = vi.hoisted(() => ({ current: true }));
const inspectorContent = vi.hoisted(() => ({
  current: 'selection' as 'path' | 'frame-presets' | 'selection' | 'default',
}));

vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
  useInspectorVisible: () => inspectorVisibility.current,
  useInspectorContent: () => inspectorContent.current,
  usePages: () => ({ pages: [], activePageId: null }),
  // No page is open, so the canvas shows the reader's default background.
  usePageCanvasBackground: () => ({
    background: { pattern: 'plain', color: '#ffffff' },
    own: false,
    setBackground: vi.fn(),
  }),
  useSceneRootIds: () => [],
  useSelectedIds: () => [],
  useSelectionActions: () => ({ setSelection: vi.fn() }),
  useSceneGraph: () => null,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
  useWorkspaceSyncStatus: () => null,
  // The loading surface draws the editor's own tools row.
  useActiveTool: () => ({
    activeTool: 'move',
    activeSubTools: {},
    setTool: vi.fn(),
    setSubTool: vi.fn(),
  }),
}));

vi.mock('@/navigation/RouterProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/navigation/RouterProvider')>()),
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

vi.mock('@/features/editor/templates/primary/Toolbar', () => ({
  PrimaryToolbar: () => <div>Editor toolbar</div>,
}));

vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => <div>Inspector content</div>,
}));

vi.mock('@/features/tokens/panel', () => ({
  TokensView: () => <div>Tokens panel</div>,
  TokensTitlebarActions: () => null,
}));

vi.mock('@/features/editor/templates/primary/TopBarPages', () => ({
  TopBarPages: () => null,
}));

vi.mock('@/features/editor/templates/primary/TopBarResources', () => ({
  TopBarResources: () => null,
}));

vi.mock('@/features/editor/templates/primary/TopBarWorkspace', () => ({
  TopBarWorkspace: () => null,
}));

function PrimaryLayout({ workspaceId }: { workspaceId: string }) {
  const [{ queryClient, agentService }] = useState(() => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return {
      queryClient,
      agentService: createFakeAgentSessionService().service,
    };
  });

  return (
    <FullProductAccess>
      <QueryClientProvider client={queryClient}>
        <AgentSessionProvider service={agentService}>
          <PrimaryLayoutView workspaceId={workspaceId} />
        </AgentSessionProvider>
      </QueryClientProvider>
    </FullProductAccess>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  useViewportStore.getState().resetViewport();
  inspectorVisibility.current = true;
  inspectorContent.current = 'selection';
  bootstrap.current = {
    state: 'ready',
    doc: {},
    surface: {},
  };
});

describe('primary editor AppShell composition', () => {
  it('shows the editor loading surface while the workspace is loading', () => {
    bootstrap.current = { state: 'loading' };

    render(<PrimaryLayout workspaceId='workspace-1' />);

    const loadingStatus = screen.getByRole('status', {
      name: 'Opening file',
    });
    expect(loadingStatus.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Loading...')).toBeNull();
  });

  it('replaces the loading surface as soon as a warm workspace is ready', () => {
    bootstrap.current = { state: 'loading' };

    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.getByRole('status', { name: 'Opening file' })).toBeTruthy();

    bootstrap.current = { state: 'ready', doc: {}, surface: {} };
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.getByRole('region', { name: 'Editor shell' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Opening file' })).toBeNull();
  });

  it('keeps the editor shell transparent for the renderer', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const shell = screen.getByRole('region', { name: 'Editor shell' });

    expect(shell.style.backgroundColor).toBe('');
    expect(shell.style.getPropertyValue('--app-shell-bg')).toBe('');
  });

  it('paints the pages titlebar and keeps workspace actions inside the canvas surface', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const pagesTitlebar = screen.getByRole('banner', {
      name: 'Editor titlebar',
    });
    const canvasSurface = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-surface]',
    );
    const workspaceActions = screen.getByRole('group', {
      name: 'Workspace actions',
    });

    expect(pagesTitlebar.style.height).toBe('42px');
    // The bar no longer paints itself: `TitlebarSurface` does, because it is
    // the only thing that knows where to stop for the active tab.
    expect(pagesTitlebar.style.backgroundColor).toBe('transparent');
    const titlebarSurface = pagesTitlebar.querySelector<HTMLElement>(
      '[data-editor-titlebar-surface]',
    );
    // The bar is the shell's grey; only the active tab is the white card's.
    expect(titlebarSurface?.style.backgroundImage).toContain(
      'var(--app-shell-bg)',
    );
    expect(canvasSurface?.contains(workspaceActions)).toBe(true);
  });

  it('keeps the decorative titlebar surface out of pointer hit-testing', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const titlebar = screen.getByRole('banner', {
      name: 'Editor titlebar',
    });
    const dragRegion = titlebar.querySelector('[data-tauri-drag-region]');
    const titlebarSurface = titlebar.querySelector<HTMLElement>(
      '[data-editor-titlebar-surface]',
    );

    expect(dragRegion).not.toBeNull();
    expect(titlebarSurface?.classList.contains('pointer-events-none')).toBe(
      true,
    );
  });

  it('fills the rounded canvas masks with the shell around the white card', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const frame = container.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    const topLeftMask = container.querySelector<HTMLElement>(
      '[data-work-surface-decoration="corner-top-left"]',
    );

    // No override: the gutters around the card take the shell's own grey.
    expect(frame?.style.getPropertyValue('--app-shell-bg')).toBe('');
    expect(topLeftMask?.style.backgroundImage).toContain('var(--app-shell-bg)');
  });

  it('casts the editor chrome shadow inward over the canvas', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const shadow = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-shadow]',
    );

    expect(shadow?.style.boxShadow).toBe(
      'var(--app-work-surface-inset-shadow)',
    );
  });

  it('keeps the canvas flush beneath the titlebar', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const surface = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-surface]',
    );
    const topGutter = container.querySelector<HTMLElement>(
      '[data-work-surface-decoration="gutter-top"]',
    );

    expect(surface?.style.top).toBe('0px');
    expect(topGutter).toBeNull();
  });

  it('centers the toolbar inside the canvas instead of the window', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);
    const surface = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-surface]',
    );
    const toolbar = screen.getByText('Editor toolbar');
    const centeringWrapper = toolbar.parentElement?.parentElement;

    expect(surface?.contains(toolbar)).toBe(true);
    expect(centeringWrapper?.classList.contains('absolute')).toBe(true);
    expect(centeringWrapper?.classList.contains('fixed')).toBe(false);
    // `inset-x-0`, not `left-0` plus a computed right: the rail spans the
    // whole surface so the toolbar's centre is the canvas's centre and does
    // not move when a floating panel opens.
    expect(centeringWrapper?.classList.contains('inset-x-0')).toBe(true);
    expect(centeringWrapper?.classList.contains('justify-center')).toBe(true);
    expect(centeringWrapper?.classList.contains('z-30')).toBe(false);
    expect(centeringWrapper?.classList.contains('z-50')).toBe(false);
    expect(centeringWrapper?.style.bottom).toBe(
      'calc(12px + var(--safe-bottom))',
    );
  });

  it('leaves the toolbar where it is when the inspector opens', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);
    const rail = screen.getByText('Editor toolbar').parentElement
      ?.parentElement as HTMLElement;

    // The rail spans the whole surface, so the toolbar's centre is the canvas's
    // centre. It used to stop where the inspector starts, which re-centred the
    // chrome every time that panel opened — a control moving under the reader's
    // hand because something elsewhere appeared.
    expect(rail.style.right).toBe('');
    expect(rail.className).toContain('inset-x-0');

    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));

    // And unchanged by the panel going away, which is the same statement read
    // from the other end: nothing about the rail is a function of the panel.
    expect(rail.style.right).toBe('');
    expect(rail.className).toContain('inset-x-0');
  });

  it('keeps prompt entry off the canvas and leaves the toolbar column click-through', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);
    const toolbar = screen.getByText('Editor toolbar');
    const column = toolbar.parentElement;

    // The editor has exactly two prompt surfaces — the toolbar's AI input and the
    // left panel's AI space. A third floating composer over the canvas duplicated
    // both and was removed; this pins that decision.
    expect(screen.queryByRole('form', { name: 'Draft a design' })).toBeNull();

    // The column sizes to its widest child, so as one interactive box it would swallow canvas
    // clicks either side of the narrower toolbar. Each child claims its own.
    expect(column?.classList.contains('pointer-events-none')).toBe(true);
    expect(column?.classList.contains('pointer-events-auto')).toBe(false);
    expect(column?.classList.contains('[&>*]:pointer-events-auto')).toBe(true);
  });

  it('fills the titlebar between the workspace divider and trailing controls with the page strip', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const titlebar = screen.getByRole('banner', { name: 'Editor titlebar' });
    const syncStatus = within(titlebar).getByRole('status').parentElement;
    const trailing = syncStatus?.nextElementSibling;
    const pagesRail = syncStatus?.previousElementSibling;
    const pagesViewport = pagesRail?.firstElementChild;
    const workspaceDivider = pagesRail?.previousElementSibling;

    expect(workspaceDivider?.getAttribute('role')).toBe('separator');
    expect(workspaceDivider?.getAttribute('aria-orientation')).toBe('vertical');
    expect(workspaceDivider?.classList.contains('ml-3')).toBe(true);
    expect(pagesRail?.classList.contains('absolute')).toBe(false);
    expect(pagesRail?.classList.contains('min-w-0')).toBe(true);
    expect(pagesRail?.classList.contains('grow')).toBe(true);
    expect(pagesViewport?.classList.contains('flex-1')).toBe(true);
    expect(pagesViewport?.classList.contains('min-w-0')).toBe(true);
    expect(pagesViewport?.classList.contains('max-w-[50vw]')).toBe(false);
    expect(
      trailing?.contains(screen.getByRole('button', { name: 'Play preview' })),
    ).toBe(true);
    expect(trailing?.classList.contains('shrink-0')).toBe(true);
    expect(trailing?.classList.contains('gap-1.5')).toBe(true);
    expect(trailing?.classList.contains('mx-3')).toBe(true);
    expect(trailing?.classList.contains('pt-[6px]')).toBe(false);
  });

  it('returns a failed workspace load to the dashboard', async () => {
    const user = userEvent.setup();
    bootstrap.current = { state: 'error', error: 'Unavailable' };
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const back = screen.getByRole('button', { name: 'Go to dashboard' });
    expect(back.parentElement?.style.marginLeft).toBe('89px');

    await user.click(back);

    expect(navigation.navigate).toHaveBeenCalledWith({ screen: 'dashboard' });
  });

  it('routes workspace panel actions through the shared shell controller', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(useNavigation).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
  });

  it('starts a fresh project closed despite a legacy open-workspace preference', () => {
    localStorage.setItem('editor:panel:workSpace:collapsed', 'false');

    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
  });

  it('keeps the canvas outside shell Main while shell controls remain interactive', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const shell = screen.getByRole('region', { name: 'Editor shell' });
    const main = screen.getByRole('main');
    const canvas = screen.getByTestId('editor-canvas');
    const canvasLayer = canvas.parentElement as HTMLElement;
    const content = main.firstElementChild as HTMLElement;
    const frame = container.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    const surface = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-surface]',
    );

    expect(
      container.querySelectorAll('[data-work-surface-frame]'),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-work-surface-frame-surface]'),
    ).toHaveLength(1);
    expect(frame).not.toBeNull();
    expect(surface).not.toBeNull();
    const canvasPane = screen.getByRole('region', { name: 'Main canvas pane' });
    expect(canvasLayer.dataset.canvasSurface).toBe('window');
    expect(canvasLayer.parentElement).toBe(canvasPane);
    expect(canvasPane.parentElement).toBe(shell);
    expect(main.contains(canvas)).toBe(false);
    expect(content.contains(canvas)).toBe(false);
    expect(frame?.contains(canvas)).toBe(false);

    const workspaceActions = screen.getByRole('group', {
      name: 'Workspace actions',
    });
    expect(surface?.contains(workspaceActions)).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('button', { name: 'Close Tokens' })).toBeTruthy();
  });

  it('overlays the inspector and keeps editor-only right controls available', () => {
    useViewportStore.getState().setViewport({ scale: 1 });
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const shell = screen.getByRole('region', { name: 'Editor shell' });
    const inspector = screen.getByRole('complementary', {
      name: 'Inspector',
    });
    const main = screen.getByRole('main');
    const inspectorSurface = container.querySelector<HTMLElement>(
      '[data-app-shell-right-panel-surface]',
    );

    expect(main.contains(inspector)).toBe(false);
    expect(shell.contains(inspector)).toBe(true);
    expect(inspectorSurface?.classList.contains('h-fit')).toBe(true);
    expect(inspectorSurface?.classList.contains('max-h-full')).toBe(true);
    expect(inspectorSurface?.classList.contains('h-full')).toBe(false);
    expect(
      screen.getByRole('button', { name: 'Open view options, 100%' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide inspector' })).toBeTruthy();
  });

  it('keeps default canvas settings behind one pill in the right controls row', async () => {
    const user = userEvent.setup();
    inspectorContent.current = 'default';

    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();

    const canvas = screen.getByRole('button', {
      name: 'Show canvas settings',
    });
    const zoom = screen.getByRole('button', { name: /view options/ });
    const toggle = screen.getByRole('button', { name: 'Show inspector' });
    const controls = canvas.parentElement;
    const primaryControls = zoom.parentElement;

    expect(primaryControls).toBe(toggle.parentElement);
    expect(controls?.firstElementChild).toBe(primaryControls);
    expect(controls?.lastElementChild).toBe(canvas);
    expect(controls?.classList.contains('flex-col')).toBe(true);
    expect(canvas.classList.contains('w-full')).toBe(true);
    expect(toggle.classList.contains('bg-app-surface')).toBe(true);
    expect(toggle.classList.contains('bg-app-control')).toBe(false);

    await user.click(canvas);

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('complementary', { name: 'Inspector' })
        .getAttribute('id'),
    ).toBe('canvas-inspector');
    expect(
      screen.getByRole('button', { name: 'Hide canvas settings' }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Hide inspector' })
        .classList.contains('bg-app-surface'),
    ).toBe(true);

    await user.click(
      screen.getByRole('button', { name: 'Hide canvas settings' }),
    );
    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();

    inspectorContent.current = 'selection';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /canvas settings/ }),
    ).toBeNull();
  });

  it('keeps the floating canvas sidebar out of complementary landmarks', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const landmarks = screen.getAllByRole('complementary');
    expect(landmarks).toHaveLength(1);
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull();
    expect(
      screen.getAllByRole('complementary', { name: 'Inspector' }),
    ).toHaveLength(1);
  });

  it('uses one shared workspace resize handle with workspace limits', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    const workSpace = screen.getByRole('region', { name: 'Tokens' });
    const handles = within(workSpace).getAllByRole('separator', {
      name: 'Resize panel',
    });
    expect(handles).toHaveLength(1);
    const resizeHandle = handles[0];

    expect(resizeHandle?.getAttribute('aria-valuemin')).toBe('320');
    expect(resizeHandle?.getAttribute('aria-valuemax')).toBe('900');
    resizeHandle?.focus();
    await user.keyboard('{End}');
    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('900');

    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      within(screen.getByRole('region', { name: 'Tokens' }))
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('900');
  });

  it('keeps pointer resizing interactive inside the transparent editor shell', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
    const workSpace = screen.getByRole('region', { name: 'Tokens' });
    const resizeHandle = within(workSpace).getAllByRole('separator', {
      name: 'Resize panel',
    })[0];

    fireEvent.pointerDown(resizeHandle, { clientX: 420, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 500, pointerId: 1 });

    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('500');
  });

  it('removes the drag cursor layer if a resizing panel unmounts', () => {
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
    const resizeHandle = within(
      screen.getByRole('region', { name: 'Tokens' }),
    ).getAllByRole('separator', { name: 'Resize panel' })[0]!;
    resizeHandle.setPointerCapture = vi.fn();

    fireEvent.pointerDown(resizeHandle, { clientX: 420, pointerId: 1 });

    const cursorLayer = [
      ...document.body.querySelectorAll<HTMLElement>('div'),
    ].find((element) => element.style.cursor === 'col-resize');
    expect(cursorLayer?.isConnected).toBe(true);
    expect(document.body.style.cursor).toBe('');

    view.unmount();

    expect(cursorLayer?.isConnected).toBe(false);
    expect(document.body.style.userSelect).toBe('');
  });

  it('keeps inspector resize state while the panel is collapsed', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);
    const inspector = screen.getByRole('complementary', {
      name: 'Inspector',
    });
    const resizeHandle = within(inspector).getByRole('separator', {
      name: 'Resize panel',
    });
    // The handle belongs directly to the unclipped overlay, so its invisible
    // proximity target can straddle the surface edge toward the canvas.
    expect(resizeHandle.parentElement).toBe(inspector);

    fireEvent.pointerDown(resizeHandle, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 240, pointerId: 1 });
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('324');

    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show inspector' }));
    expect(
      within(screen.getByRole('complementary', { name: 'Inspector' }))
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('324');
  });

  it('persists inspector visibility without persisting workspace visibility', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));

    expect(localStorage.getItem('editor:panel:workSpace:collapsed')).toBeNull();
    expect(
      localStorage.getItem(`editor:${EDITOR_STORAGE_KEYS.inspectorCollapsed}`),
    ).toBe('true');
    expect(
      localStorage.getItem(
        `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed}`,
      ),
    ).toBeNull();
    expect(
      localStorage.getItem(
        `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed}`,
      ),
    ).toBeNull();
  });
});

describe('the editor chrome entrance', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('enters the real chrome once as the opening file becomes the editor', async () => {
    bootstrap.current = { state: 'loading' };
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);
    // While loading there is no chrome to enter.
    expect(
      screen.queryByRole('group', { name: 'Workspace actions' }),
    ).toBeNull();

    bootstrap.current = { state: 'ready', doc: {}, surface: {} };
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);
    const shell = screen.getByRole('region', { name: 'Editor shell' });

    // Mounted and usable at once, held at its edges for the first frame…
    expect(shell.getAttribute('data-editor-chrome-entrance')).toBe('pending');
    const edgeOf = (element: HTMLElement) =>
      element
        .closest('[data-editor-chrome-enter]')
        ?.getAttribute('data-editor-chrome-enter');
    expect(
      edgeOf(screen.getByRole('group', { name: 'Workspace actions' })),
    ).toBe('left');
    expect(edgeOf(screen.getByRole('button', { name: 'Hide inspector' }))).toBe(
      'right',
    );
    expect(edgeOf(screen.getByText('Editor toolbar'))).toBe('bottom');
    // …and the canvas pane is not part of it: it never moves.
    expect(
      screen
        .getByRole('region', { name: 'Main canvas pane' })
        .closest('[data-editor-chrome-enter]'),
    ).toBeNull();

    await waitFor(() =>
      expect(shell.getAttribute('data-editor-chrome-entrance')).toBe(
        'entering',
      ),
    );
    await waitFor(() =>
      expect(shell.hasAttribute('data-editor-chrome-entrance')).toBe(false),
    );

    // Later renders do not replay it.
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);
    expect(shell.hasAttribute('data-editor-chrome-entrance')).toBe(false);
  });

  it('puts the chrome in place at once for readers who asked for reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen
        .getByRole('region', { name: 'Editor shell' })
        .hasAttribute('data-editor-chrome-entrance'),
    ).toBe(false);
    expect(
      screen.getByRole('group', { name: 'Workspace actions' }),
    ).toBeTruthy();
  });
});
