import { cleanup, render, screen } from '@testing-library/react';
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

// The real `Sidebar` renders on purpose: it owns the `Variables` control this
// suite clicks. Its layer tree is the one piece that cannot come along — it
// reads a real `WorkspaceDoc` off a provider this file stubs out — so the tree
// is mocked instead of the whole sidebar, which would take the button with it.
vi.mock('@/features/editor/ui/layers', () => ({
  Layers: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
    Tree: () => null,
  },
}));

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

// This suite tests the left surface's structure — the space joins the sidebar
// inside one opaque group ordered before the canvas, and the nav toggle opens
// and closes it. It asserts nothing about what the space contains, and the real
// surface reads a `WorkspaceDoc` off the provider this file stubs out. Its own
// contents are covered by `__tests__/features/variables/VariablesSpace.dom.test.tsx`.
vi.mock('@/features/variables/space', () => ({
  VariablesSpace: () => <div>Variables surface</div>,
}));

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

describe('editor work space', () => {
  it('opens variables inside the same opaque left group as the sidebar', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Variables' }));

    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    const space = screen.getByRole('region', { name: 'Variables' });
    const leftGroup = sidebar.closest<HTMLElement>(
      '[data-app-shell-left-panel-group]',
    );
    const surface = document.querySelector(
      '[data-work-surface-frame-surface]',
    ) as HTMLElement;

    expect(leftGroup).not.toBeNull();
    expect(leftGroup?.style.backgroundColor).toBe('var(--app-surface-bg)');
    expect(leftGroup?.contains(sidebar)).toBe(true);
    expect(leftGroup?.contains(space)).toBe(true);
    expect(leftGroup?.contains(surface)).toBe(false);
    expect(surface).toBeTruthy();
    expect(
      leftGroup?.compareDocumentPosition(surface) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('closes the space again from the same control', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    await user.click(screen.getByRole('button', { name: 'Variables' }));

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();
  });

  it('hides the whole left group while preserving its open space', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show sidebar' }));

    expect(screen.getByRole('region', { name: 'Variables' })).toBeTruthy();
  });
});
