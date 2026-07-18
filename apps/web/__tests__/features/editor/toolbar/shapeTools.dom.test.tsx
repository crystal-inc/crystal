/**
 * Polygon + Star toolbar tools. Each is a thin shape sub-tool that (a) renders
 * its own distinct icon (Pentagon / Star, from `NODE_TYPE_ICONS`) and (b) on
 * click flips the `shapes` sub-tool in the tool store to `polygon` / `star`.
 * The renderer's `CreationHandler` then maps that sub-tool to the engine node
 * type on drag (covered by the renderer suite); here we assert the web-side
 * button + store wiring the way a user drives it.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { PolygonTool, StarTool } from '@/features/editor/ui/toolbar/tools';
import { useToolStore } from '@/features/editor/core/stores/tools';

function renderTool(ui: React.ReactElement) {
  return render(<Toolbar.Provider orientation="horizontal">{ui}</Toolbar.Provider>);
}

beforeEach(() => {
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: { move: 'move', frame: 'frame', shapes: 'rect', pen: 'pen' },
    pendingDrop: null,
  });
});
afterEach(() => cleanup());

describe('PolygonTool', () => {
  it('renders the pentagon icon', () => {
    const { container } = renderTool(<PolygonTool />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('class') ?? '').toContain('lucide-pentagon');
  });

  it('selecting it sets the shapes sub-tool to "polygon"', async () => {
    const user = userEvent.setup();
    renderTool(<PolygonTool />);
    await user.click(screen.getByRole('button'));
    expect(useToolStore.getState().activeSubTools.shapes).toBe('polygon');
    expect(useToolStore.getState().activeTool).toBe('shapes');
  });
});

describe('StarTool', () => {
  it('renders the star icon', () => {
    const { container } = renderTool(<StarTool />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('class') ?? '').toContain('lucide-star');
  });

  it('selecting it sets the shapes sub-tool to "star"', async () => {
    const user = userEvent.setup();
    renderTool(<StarTool />);
    await user.click(screen.getByRole('button'));
    expect(useToolStore.getState().activeSubTools.shapes).toBe('star');
    expect(useToolStore.getState().activeTool).toBe('shapes');
  });
});

describe('Polygon vs Star', () => {
  it('are distinct tools — different icons and different sub-tool ids', () => {
    const poly = renderTool(<PolygonTool />);
    const polySvg = poly.container.querySelector('svg')?.getAttribute('class') ?? '';
    cleanup();
    const star = renderTool(<StarTool />);
    const starSvg = star.container.querySelector('svg')?.getAttribute('class') ?? '';

    expect(polySvg).toContain('lucide-pentagon');
    expect(starSvg).toContain('lucide-star');
    expect(polySvg).not.toBe(starSvg);
  });
});
