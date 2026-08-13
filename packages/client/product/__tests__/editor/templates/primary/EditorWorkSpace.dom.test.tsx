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

// This suite tests the work row's structure and switching behavior. The deep
// Variables surface reads a `WorkspaceDoc` off the provider this file stubs
// out, so only that content is mocked; the real chat surface stays integrated.
vi.mock('@/features/variables/space', () => ({
  VariablesSpace: () => <div>Variables surface</div>,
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
});

describe('editor work space', () => {
  it('opens variables beside the canvas and below the shared top bar', async () => {
    const user = userEvent.setup();
    render(<PrimaryLayout workspaceId='workspace-1' />);

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Variables' }));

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
    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Untitled task' }),
    ).toBeTruthy();
  });

  it('switches the same slot to Variables and preserves the task transcript', async () => {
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

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    const variables = screen.getByRole('region', { name: 'Variables' });
    expect(
      variables.querySelector('[data-app-shell-work-space-border]'),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Untitled task' }));
    expect(screen.getByRole('region', { name: 'AI chat' })).toBeTruthy();
    expect(screen.getByText('Keep this message')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();
  });
});
