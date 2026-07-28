import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorContent } from '@/features/editor/templates/primary/Inspector';
import { Panel, usePanelController } from '@/shared/panel';

vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => (
    <div data-testid='properties-content'>Properties</div>
  ),
}));

function renderInspectorContent() {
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
      <InspectorContent />
    </TestPanelProvider>,
  );
}

function getStack(): HTMLElement {
  const stack = document.querySelector<HTMLElement>('[data-panel-stack]');
  if (!stack) throw new Error('Expected inspector stack');
  return stack;
}

describe('InspectorContent', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders Properties as one visual module without another landmark', () => {
    renderInspectorContent();

    const stack = getStack();
    const properties = screen.getByTestId('properties-content');
    const module = properties.parentElement as HTMLElement;

    expect(stack.children).toHaveLength(1);
    expect(stack.children[0]).toBe(module);
    expect(module.tagName).toBe('DIV');
    expect(module.classList.contains('flex-1')).toBe(true);
    expect(module.classList.contains('min-h-0')).toBe(true);
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
