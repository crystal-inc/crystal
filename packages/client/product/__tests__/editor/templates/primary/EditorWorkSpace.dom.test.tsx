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

// This suite tests the work row's structure — the space joins the canvas below
// the shared top bar while the navigation sidebar remains separate. It asserts
// nothing about what the space contains, and the real surface reads a
// `WorkspaceDoc` off the provider this file stubs out. Its own contents are
// covered by `__tests__/features/variables/VariablesSpace.dom.test.tsx`.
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
  it('opens variables beside the canvas and below the shared top bar', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Variables' }));

    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    const space = screen.getByRole('region', { name: 'Variables' });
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
    expect(sidebar.parentElement).not.toBe(workRow);
    expect(space.style.backgroundColor).toBe('var(--app-surface-bg)');
    expect(
      titlebar.compareDocumentPosition(space) &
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

  it('keeps an open variables space below the top bar when the sidebar hides', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    const space = screen.getByRole('region', { name: 'Variables' });
    const titlebar = screen.getByRole('banner', { name: 'Editor titlebar' });

    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull();
    expect(
      titlebar.compareDocumentPosition(space) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
