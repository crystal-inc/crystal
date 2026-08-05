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

vi.mock(
  '@/features/variables/manager/hooks/useVariableManagerVisibility',
  () => ({
    VariableManagerVisibilityProvider: ({
      children,
    }: {
      children: React.ReactNode;
    }) => children,
    useVariableManagerVisibilityValue: () => ({}),
    // Reached only because clicking `Variables` still swaps the sidebar view
    // (today's behavior) instead of toggling the work space. Task 5 rewires the
    // button; this stub just keeps the click from exploding until then.
    useVariableManagerVisibility: () => ({
      open: false,
      minimized: false,
      anchor: undefined,
      toggle: () => undefined,
      close: () => undefined,
      minimize: () => undefined,
      expand: () => undefined,
    }),
  }),
);

vi.mock('@/features/variables/panel', () => ({
  VariablesView: () => null,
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

describe('editor work row', () => {
  it('opens the variables space as a sibling before the canvas surface', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Variables' }));

    const space = screen.getByRole('region', { name: 'Variables' });
    const surface = document.querySelector(
      '[data-work-surface-frame-surface]',
    ) as HTMLElement;

    expect(surface).toBeTruthy();
    // Same row, space first: the canvas frame is a flex sibling that measures
    // whatever width the space leaves it, which is what narrows the viewport.
    expect(space.parentElement).toBe(
      surface.closest('[data-work-surface-frame]')?.parentElement,
    );
    expect(
      space.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('closes the space again from the same control', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    await user.click(screen.getByRole('button', { name: 'Variables' }));

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();
  });
});
