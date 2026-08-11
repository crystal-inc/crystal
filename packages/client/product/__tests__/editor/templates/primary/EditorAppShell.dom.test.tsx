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
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { APP_SHELL_STORAGE_KEYS } from '@/shared/app-shell';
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

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', () => ({
  useBootstrapWorkspace: () => bootstrap.current,
}));

vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  WorkspaceDocProvider: ({ children }: { children: React.ReactNode }) =>
    children,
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

vi.mock('@/features/editor/templates/primary/Sidebar', () => {
  return {
    Sidebar: () => <div>Sidebar content</div>,
  };
});

vi.mock('@/features/editor/templates/primary/Toolbar', () => ({
  PrimaryToolbar: () => <div>Editor toolbar</div>,
}));

vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => <div>Inspector content</div>,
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

vi.mock('@/features/variables/mode-switcher/components/ModeSwitcher', () => ({
  ModeSwitcher: () => null,
}));

vi.mock('@/features/variables/manager/components/VariableManager', () => ({
  VariableManager: () => null,
}));

vi.mock(
  '@/features/variables/manager/hooks/useVariableManagerVisibility',
  () => ({
    VariableManagerVisibilityProvider: ({
      children,
    }: {
      children: React.ReactNode;
    }) => children,
    useVariableManagerVisibilityValue: () => ({}),
  }),
);

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  useViewportStore.getState().resetViewport();
  inspectorVisibility.current = true;
  bootstrap.current = {
    state: 'ready',
    doc: {},
    surface: {},
  };
});

describe('primary editor AppShell composition', () => {
  it('keeps the editor shell transparent for the renderer', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const shell = screen.getByRole('region', { name: 'Editor shell' });

    expect(shell.style.backgroundColor).toBe('');
    expect(shell.style.getPropertyValue('--app-shell-bg')).toBe('');
  });

  it('paints the editor sidebar and pages titlebar with the white surface background', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const sidebarSurface = screen.getByText('Sidebar content').parentElement;
    const pagesTitlebar = screen.getByRole('banner', {
      name: 'Editor titlebar',
    });

    expect(sidebarSurface?.style.backgroundColor).toBe('var(--app-surface-bg)');
    expect(pagesTitlebar.style.backgroundColor).toBe('var(--app-surface-bg)');
  });

  it('fills the rounded canvas masks with the white editor chrome', () => {
    const { container } = render(<PrimaryLayout workspaceId='workspace-1' />);

    const frame = container.querySelector<HTMLElement>(
      '[data-work-surface-frame]',
    );
    const topLeftMask = container.querySelector<HTMLElement>(
      '[data-work-surface-decoration="corner-top-left"]',
    );

    expect(frame?.style.getPropertyValue('--app-shell-bg')).toBe(
      'var(--app-surface-bg)',
    );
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

  it('centers the pages and uses the 12px trailing-edge rhythm', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const play = screen.getByRole('button', { name: 'Play preview' });
    const trailing = play.parentElement;
    const pagesCenter = trailing?.previousElementSibling;
    const pagesViewport = pagesCenter?.firstElementChild;

    expect(pagesCenter?.classList.contains('absolute')).toBe(true);
    expect(pagesCenter?.classList.contains('justify-center')).toBe(true);
    expect(pagesViewport?.classList.contains('max-w-[50vw]')).toBe(true);
    expect(trailing?.classList.contains('gap-1.5')).toBe(true);
    expect(trailing?.classList.contains('mr-3')).toBe(true);
    expect((trailing as HTMLElement | null)?.style.width).toBe('264px');
  });

  it('returns a failed workspace load to the Agent dashboard', async () => {
    const user = userEvent.setup();
    bootstrap.current = { state: 'error', error: 'Unavailable' };
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(
      screen.getByRole('button', { name: 'Back to workspaces' }),
    );

    expect(navigation.navigate).toHaveBeenCalledWith({ screen: 'agent' });
  });

  it('routes one shared titlebar through injected navigation and panel actions', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(useNavigation).toHaveBeenCalledOnce();

    const shell = screen.getByRole('region', { name: 'Editor shell' });
    const main = screen.getByRole('main');
    const expandedSidebar = screen.getByRole('complementary', {
      name: 'Sidebar',
    });
    const expandedToolbar = within(expandedSidebar).getByRole('toolbar', {
      name: 'Window navigation',
    });

    expect(
      expandedSidebar.querySelector('[data-tauri-drag-region]'),
    ).not.toBeNull();
    expect(
      screen.getAllByRole('toolbar', { name: 'Window navigation' }),
    ).toHaveLength(1);

    await user.click(
      within(expandedToolbar).getByRole('button', { name: 'Back' }),
    );
    await user.click(
      within(expandedToolbar).getByRole('button', { name: 'Forward' }),
    );

    expect(navigation.back).toHaveBeenCalledOnce();
    expect(navigation.forward).toHaveBeenCalledOnce();

    await user.click(
      within(expandedToolbar).getByRole('button', { name: 'Hide sidebar' }),
    );

    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull();

    const collapsedToolbar = screen.getByRole('toolbar', {
      name: 'Window navigation',
    });
    expect(shell.contains(collapsedToolbar)).toBe(true);
    expect(main.contains(collapsedToolbar)).toBe(false);
    expect(
      screen.getAllByRole('toolbar', { name: 'Window navigation' }),
    ).toHaveLength(1);

    await user.click(
      within(collapsedToolbar).getByRole('button', { name: 'Show sidebar' }),
    );

    const restoredSidebar = screen.getByRole('complementary', {
      name: 'Sidebar',
    });
    expect(
      within(restoredSidebar).getByRole('toolbar', {
        name: 'Window navigation',
      }),
    ).toBeTruthy();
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
    expect(canvasLayer.parentElement).toBe(shell);
    expect(main.contains(canvas)).toBe(false);
    expect(content.contains(canvas)).toBe(false);
    expect(frame?.contains(canvas)).toBe(false);

    const sidebar = screen.getByText('Sidebar content').closest('aside');
    expect(sidebar).not.toBeNull();
    expect(content.contains(sidebar)).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
  });

  it('overlays the inspector and keeps editor-only right controls available', () => {
    useViewportStore.getState().setViewport({ scale: 1 });
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const shell = screen.getByRole('region', { name: 'Editor shell' });
    const inspector = screen.getByRole('complementary', {
      name: 'Inspector',
    });
    const main = screen.getByRole('main');

    expect(main.contains(inspector)).toBe(false);
    expect(shell.contains(inspector)).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Open view options, 100%' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide inspector' })).toBeTruthy();
  });

  it('exposes exactly one intentional complementary landmark per side', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const landmarks = screen.getAllByRole('complementary');
    expect(landmarks).toHaveLength(2);
    expect(
      screen.getAllByRole('complementary', { name: 'Sidebar' }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole('complementary', { name: 'Inspector' }),
    ).toHaveLength(1);
  });

  it('uses one shared sidebar resize handle with app-wide limits', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    const handles = within(sidebar).getAllByRole('separator', {
      name: 'Resize panel',
    });
    expect(handles).toHaveLength(1);
    const resizeHandle = handles[0];

    expect(resizeHandle?.getAttribute('aria-valuemin')).toBe('180');
    expect(resizeHandle?.getAttribute('aria-valuemax')).toBe('400');
    resizeHandle?.focus();
    await user.keyboard('{End}');
    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('400');

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Show sidebar' }));
    expect(
      within(screen.getByRole('complementary', { name: 'Sidebar' }))
        .getByRole('separator', { name: 'Resize panel' })
        .getAttribute('aria-valuenow'),
    ).toBe('400');
  });

  it('keeps pointer resizing interactive inside the transparent editor shell', () => {
    render(<PrimaryLayout workspaceId='workspace-1' />);

    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    const resizeHandle = within(sidebar).getAllByRole('separator', {
      name: 'Resize panel',
    })[0];

    fireEvent.pointerDown(resizeHandle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 300, pointerId: 1 });

    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('300');
  });

  it('keeps inspector collapse and resize state while its visual subtree is absent', async () => {
    const user = userEvent.setup();
    const view = render(<PrimaryLayout workspaceId='workspace-1' />);
    const inspector = screen.getByRole('complementary', {
      name: 'Inspector',
    });
    const resizeHandle = within(inspector).getByRole('separator', {
      name: 'Resize panel',
    });

    fireEvent.pointerDown(resizeHandle, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 240, pointerId: 1 });
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('324');

    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));
    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    inspectorVisibility.current = false;
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show inspector' })).toBeNull();

    inspectorVisibility.current = true;
    view.rerender(<PrimaryLayout workspaceId='workspace-1' />);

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

  it('persists editor collapse controls only through editor storage keys', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));

    expect(
      localStorage.getItem(`editor:${EDITOR_STORAGE_KEYS.sidebarCollapsed}`),
    ).toBe('true');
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
