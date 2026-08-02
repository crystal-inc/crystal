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

describe('InspectorContent', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders properties and the shared resize interaction without owning a surface landmark', () => {
    renderInspectorContent();

    const properties = screen.getByTestId('properties-content');

    expect(properties).toBeTruthy();
    expect(
      screen.getByRole('separator', { name: 'Resize panel' }),
    ).toBeTruthy();
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
