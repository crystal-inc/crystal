import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
vi.mock('@/features/ai-agent/queries/useAvailableAgentModels', () => ({
  useAvailableAgentModels: () => ({ data: { models: [], diagnostics: [] } }),
}));

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrimaryLayout as PrimaryLayoutView } from '@/features/editor/templates/primary/Layout';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import {
  APP_SHELL_STORAGE_KEYS,
  TITLEBAR_LEADING_OFFSET,
} from '@/shared/app-shell';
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
  useSceneHasRootNodes: () => false,
  useSelectedIds: () => [],
  useSelectionActions: () => ({ setSelection: vi.fn() }),
  useSceneGraph: () => null,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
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
  TopBarPages: () => <div role='tablist' aria-label='Open views' />,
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

  it('returns a failed workspace load to the dashboard', async () => {
    const user = userEvent.setup();
    bootstrap.current = { state: 'error', error: 'Unavailable' };
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const failure = screen.getByRole('alert', {
      name: 'Workspace failed to load',
    });
    expect(within(failure).getByText('Unavailable')).toBeTruthy();
    const back = screen.getByRole('button', { name: 'Go to dashboard' });
    expect(back.parentElement?.style.marginLeft).toBe(TITLEBAR_LEADING_OFFSET);

    await user.click(back);

    expect(navigation.navigate).toHaveBeenCalledExactlyOnceWith({
      screen: 'dashboard',
    });
  });

  it('routes workspace panel actions through the shared shell controller', async () => {
    const user = userEvent.setup();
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

    const tokens = screen.getByRole('button', { name: 'Tokens' });
    expect(tokens.getAttribute('aria-pressed')).toBe('false');

    await user.click(tokens);
    expect(tokens.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    expect(tokens.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(navigation.navigate).not.toHaveBeenCalled();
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
    const opening = canvasLayer.parentElement;
    expect(opening?.hasAttribute('data-canvas-opening')).toBe(true);
    expect(opening?.classList.contains('absolute')).toBe(true);
    expect(opening?.classList.contains('inset-0')).toBe(true);
    const outlet = opening?.parentElement;
    expect(outlet?.classList.contains('absolute')).toBe(true);
    expect(outlet?.classList.contains('inset-0')).toBe(true);
    expect(outlet?.parentElement).toBe(canvasPane);
    expect(canvasPane.classList.contains('overflow-clip')).toBe(true);
    expect(canvasPane.parentElement).toBe(shell);
    expect(main.contains(canvas)).toBe(false);
    expect(content.contains(canvas)).toBe(false);
    expect(frame?.contains(canvas)).toBe(false);

    expect(
      surface?.contains(screen.getByRole('region', { name: 'Layers' })),
    ).toBe(true);
    const titlebar = within(main).getByRole('banner', { name: 'Editor titlebar' });

    await user.click(within(titlebar).getByRole('button', { name: 'Tokens' }));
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
    expect(inspectorSurface?.classList.contains('relative')).toBe(true);
    expect(inspectorSurface?.classList.contains('h-fit')).toBe(true);
    expect(inspectorSurface?.classList.contains('max-h-full')).toBe(true);
    expect(inspectorSurface?.classList.contains('h-full')).toBe(false);
    expect(screen.queryByRole('button', { name: /view options/ })).toBeNull();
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

  it('keeps inspector resize state when the selection is cleared and restored', () => {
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
  });

  it('leaves visibility unpersisted when Tokens close or the selection clears', async () => {
    const user = userEvent.setup();
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Close Tokens' }));
    inspectorContent.current = 'default';
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(localStorage.getItem('editor:panel:workSpace:collapsed')).toBeNull();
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
