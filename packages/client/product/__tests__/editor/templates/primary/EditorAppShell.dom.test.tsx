import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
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

vi.mock(
  '@/features/editor/core/workspace/CanvasSessionContext',
  async (load) => ({
    ...(await load<
      typeof import('@/features/editor/core/workspace/CanvasSessionContext')
    >()),
    useCanvasSession: () => ({
      document: {
        id: 'workspace-1',
        pluginData: { subscribe: () => () => {} },
      },
      binding: { state: mainCanvasViewState, isCurrent: () => true },
    }),
  }),
);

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

const inspectorContent = vi.hoisted(() => ({
  current: 'selection' as 'path' | 'frame-presets' | 'selection' | 'default',
}));

vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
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

vi.mock('@/features/editor/core/hooks/useEditorTabActions', () => ({
  useEditorTabActions: () => ({ openLastCanvasPage: () => false }),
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

vi.mock('@/features/editor/core/hooks/useEditorLinkNavigation', () => ({
  useEditorLinkNavigation: () => vi.fn(),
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

  it('paints the pages titlebar and places the panel actions on it', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const pagesTitlebar = screen.getByRole('banner', {
      name: 'Editor titlebar',
    });
    expect(pagesTitlebar.style.height).toBe('42px');
    expect(pagesTitlebar.classList.contains('bg-app-shell')).toBe(true);
    expect(
      within(pagesTitlebar).getByRole('button', { name: 'Tokens' }),
    ).toBeTruthy();
    expect(
      within(pagesTitlebar).getByRole('button', { name: 'Components' }),
    ).toBeTruthy();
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

  it('keeps the outer canvas contour when the tab is disconnected', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const shadow = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-shadow]',
    );

    expect(shadow?.style.boxShadow).toBe('var(--app-contour-shadow)');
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

  it('leaves the toolbar where it is when the inspector opens', () => {
    inspectorContent.current = 'default';
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);
    const rail = screen.getByText('Editor toolbar').parentElement
      ?.parentElement as HTMLElement;

    // The rail spans the whole surface, so the toolbar's centre is the canvas's
    // centre. It used to stop where the inspector starts, which re-centred the
    // chrome every time that panel opened — a control moving under the reader's
    // hand because something elsewhere appeared.
    expect(rail.style.right).toBe('');
    expect(rail.className).toContain('inset-x-0');

    inspectorContent.current = 'selection';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    // The panel opens without moving the rail.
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
      trailing?.contains(screen.getByRole('button', { name: 'Agents' })),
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
    expect(back.parentElement?.style.marginLeft).toBe(
      'calc(12px + var(--window-controls-reserve, 77px))',
    );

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

  it('keeps the same hover surface on the Tokens and Components toggles', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    for (const name of ['Tokens', 'Components']) {
      const toggle = screen.getByRole('button', { name });
      expect(toggle.classList.contains('hover:bg-app-control-hover')).toBe(
        true,
      );
      expect(
        toggle.classList.contains('aria-pressed:hover:bg-app-control-hover'),
      ).toBe(true);
    }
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
    expect(canvasPane.contains(canvasLayer)).toBe(true);
    expect(shell.contains(canvasPane)).toBe(true);
    expect(main.contains(canvas)).toBe(false);
    expect(content.contains(canvas)).toBe(false);
    expect(frame?.contains(canvas)).toBe(false);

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
    expect(screen.queryByRole('button', { name: /view options/ })).toBeNull();
  });

  it('shows one zoom pill in the right controls row only when there is nothing to inspect', async () => {
    const user = userEvent.setup();
    inspectorContent.current = 'default';

    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();

    const zoom = screen.getByRole('button', { name: /view options/ });
    expect(zoom.parentElement?.getAttribute('data-editor-chrome-enter')).toBe(
      'right',
    );
    expect(zoom.style.height).toBe('30px');
    await user.click(zoom);
    expect(
      screen.getByRole('region', { name: 'View and zoom options' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();

    inspectorContent.current = 'selection';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /view options/ })).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'View and zoom options' }),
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

    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('340');
    expect(resizeHandle?.getAttribute('aria-valuemin')).toBe('300');
    expect(resizeHandle?.getAttribute('aria-valuemax')).toBe('420');
    resizeHandle?.focus();
    await user.keyboard('{Home}');
    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('300');
    await user.keyboard('{End}');
    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('420');

    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(
      within(screen.getByRole('region', { name: 'Tokens' }))
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('420');
  });

  it('keeps pointer resizing interactive inside the transparent editor shell', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
    const workSpace = screen.getByRole('region', { name: 'Tokens' });
    const resizeHandle = within(workSpace).getAllByRole('separator', {
      name: 'Resize panel',
    })[0];

    fireEvent.pointerDown(resizeHandle, { clientX: 340, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 380, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 380, pointerId: 1 });

    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('380');
  });

  it('removes the drag cursor layer if a resizing panel unmounts', () => {
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
    const resizeHandle = within(
      screen.getByRole('region', { name: 'Tokens' }),
    ).getAllByRole('separator', { name: 'Resize panel' })[0]!;
    resizeHandle.setPointerCapture = vi.fn();

    fireEvent.pointerDown(resizeHandle, { clientX: 340, pointerId: 1 });

    const cursorLayer = [
      ...document.body.querySelectorAll<HTMLElement>('div'),
    ].find((element) => element.style.cursor === 'col-resize');
    expect(cursorLayer?.isConnected).toBe(true);
    expect(document.body.style.cursor).toBe('');

    view.unmount();

    expect(cursorLayer?.isConnected).toBe(false);
    expect(document.body.style.userSelect).toBe('');
  });

  it('keeps inspector width through selection changes and hides it in Code', async () => {
    const user = userEvent.setup();
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);
    const inspector = screen.getByRole('complementary', {
      name: 'Inspector',
    });
    const resizeHandle = within(inspector).getByRole('separator', {
      name: 'Resize panel',
    });
    // The handle and the card share one box that hugs the card, so the edge is
    // as tall as the panel; the box does not clip, so the handle's invisible
    // proximity target can still straddle the surface edge toward the canvas.
    const card = resizeHandle.parentElement!;
    expect(card.parentElement).toBe(inspector);
    expect(card.hasAttribute('data-inspector-card')).toBe(true);
    expect(card.className).not.toMatch(/overflow-(hidden|clip)/);
    // Only the card takes the pointer: the canvas below a short inspector
    // stays clickable.
    expect(inspector.classList.contains('pointer-events-none')).toBe(true);

    fireEvent.pointerDown(resizeHandle, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 240, pointerId: 1 });
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('324');

    inspectorContent.current = 'default';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();
    inspectorContent.current = 'selection';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);
    expect(
      within(screen.getByRole('complementary', { name: 'Inspector' }))
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('324');

    const code = screen.getByRole('switch', { name: 'Code mode' });
    await user.click(code);
    expect(code.getAttribute('aria-checked')).toBe('true');
    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();
    expect(screen.queryByText('Inspector content')).toBeNull();

    await user.click(screen.getByRole('switch', { name: 'Code mode' }));
    expect(
      within(screen.getByRole('complementary', { name: 'Inspector' }))
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('324');
  });

  it('persists Tokens visibility for this document without changing global shell preferences', async () => {
    const user = userEvent.setup();
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    inspectorContent.current = 'default';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(localStorage.getItem('editor:panel:workSpace:collapsed')).toBeNull();
    expect(
      localStorage.getItem(
        `editor:${EDITOR_STORAGE_KEYS.tokensPanelCollapsed}:workspace-1`,
      ),
    ).toBe('true');
    expect(
      localStorage.getItem(`editor:${EDITOR_STORAGE_KEYS.inspectorCollapsed}`),
    ).toBeNull();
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
    inspectorContent.current = 'default';
    bootstrap.current = { state: 'loading' };
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);
    // While loading there is no chrome to enter.
    expect(screen.queryByRole('button', { name: 'Tokens' })).toBeNull();

    bootstrap.current = { state: 'ready', doc: {}, surface: {} };
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);
    const shell = screen.getByRole('region', { name: 'Editor shell' });

    // Mounted and usable at once, held at its edges for the first frame…
    expect(shell.getAttribute('data-editor-chrome-entrance')).toBe('pending');
    const edgeOf = (element: HTMLElement) =>
      element
        .closest('[data-editor-chrome-enter]')
        ?.getAttribute('data-editor-chrome-enter');
    expect(edgeOf(screen.getByRole('button', { name: 'Tokens' }))).toBe('top');
    expect(
      edgeOf(screen.getByRole('button', { name: /Open view options/ })),
    ).toBe('right');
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
    expect(screen.getByRole('button', { name: 'Tokens' })).toBeTruthy();
  });
});
