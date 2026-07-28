import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zoomIn } from '@/features/editor/core/operations/viewport/zoomActions';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { Inspector } from '@/features/editor/templates/primary/Inspector';
import { Panel, usePanelController } from '@/shared/panel';

vi.mock('@/features/editor/core/operations/viewport/zoomActions', () => ({
  fitCanvas: vi.fn(),
  fitSelection: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  zoomTo100: vi.fn(),
}));

vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => (
    <div data-testid='properties-content'>Properties</div>
  ),
}));

function renderInspector() {
  function TestPanelProvider({ children }: { children: React.ReactNode }) {
    const value = usePanelController({
      side: 'right',
      defaultWidth: 264,
      offset: 12,
      topOffset: 84,
    });
    return <Panel.Provider {...value}>{children}</Panel.Provider>;
  }

  return render(
    <TestPanelProvider>
      <Inspector />
    </TestPanelProvider>,
  );
}

function getStack(): HTMLElement {
  const stack = document.querySelector<HTMLElement>('[data-panel-stack]');
  if (!stack) throw new Error('Expected inspector stack');
  return stack;
}

describe('Inspector', () => {
  beforeEach(() => {
    useViewportStore.getState().setViewport({ scale: 1.25 });
  });

  afterEach(() => {
    cleanup();
    useViewportStore.getState().resetViewport();
    vi.clearAllMocks();
  });

  it('renders controls above a stack that initially contains only Properties', () => {
    renderInspector();

    const controls = screen.getByTestId('inspector-controls');
    const stack = getStack();
    const properties = screen.getByRole('complementary');

    expect(
      controls.compareDocumentPosition(stack) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(stack.children).toHaveLength(1);
    expect(stack.children[0]).toBe(properties);
    expect(properties.classList.contains('flex-1')).toBe(true);
    expect(properties.classList.contains('min-h-0')).toBe(true);
    expect(
      screen.queryByRole('region', { name: 'View and zoom options' }),
    ).toBeNull();
  });

  it('opens the view menu without resizing or moving Properties', () => {
    renderInspector();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open view options, 125%',
      }),
    );

    const stack = getStack();
    const zoomPanel = screen.getByRole('region', {
      name: 'View and zoom options',
    });
    const properties = screen.getByRole('complementary');

    expect(stack.contains(zoomPanel)).toBe(false);
    expect(stack.children).toHaveLength(1);
    expect(stack.children[0]).toBe(properties);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Close view options, 125%',
      }),
    );

    expect(
      screen.queryByRole('region', { name: 'View and zoom options' }),
    ).toBeNull();
    expect(stack.children).toHaveLength(1);
    expect(stack.children[0]).toBe(properties);
  });

  it('keeps the menu open after running a zoom action', () => {
    renderInspector();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open view options, 125%',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));

    expect(zoomIn).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('region', { name: 'View and zoom options' }),
    ).not.toBeNull();

    const stack = getStack();
    const properties = screen.getByRole('complementary');
    expect(stack.children).toHaveLength(1);
    expect(stack.children[0]).toBe(properties);
  });
});
