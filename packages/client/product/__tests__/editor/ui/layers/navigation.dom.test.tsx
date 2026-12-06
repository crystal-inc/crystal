import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';

const realAnimateTo = useViewportStore.getState().animateTo;
const bounds = { x: 22, y: -24488, width: 29833, height: 13520 };

function Harness() {
  return (
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>
  );
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useViewportStore.setState({ animateTo: realAnimateTo });
  useViewportStore.getState().resetViewport();
  useCanvasViewportSizeStore.getState().setSize(0, 0);
  const empty = { x: 0, y: 0, width: 0, height: 0 };
  useCanvasViewportSizeStore.getState().setVisible(empty, empty);
});

async function setup() {
  const animateTo = vi.fn();
  useViewportStore.setState({ animateTo });
  useCanvasViewportSizeStore.getState().setSize(1200, 800);
  const visible = { x: 260, y: 40, width: 800, height: 600 };
  useCanvasViewportSizeStore.getState().setVisible(visible, visible);
  const rendered = await renderWithDoc(<Harness />, {
    setup: (doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      graph.addNode({
        ...createTestNode('rect', { transform: { ...bounds, rotation: 0 } }),
        id: 'large-layer',
        name: 'Large layer',
      });
    },
  });
  return { ...rendered, animateTo };
}

describe('Layers navigation', () => {
  it('selects and frames from the icon, then renames only from the name', async () => {
    const { user, animateTo } = await setup();
    const row = screen.getByRole('treeitem', { name: 'Large layer' });
    const icon = row.firstElementChild!.querySelector('svg')!;
    await user.click(icon);
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual([{ kind: 'node', nodeId: 'large-layer' }]);
    expect(animateTo).not.toHaveBeenCalled();

    await user.dblClick(icon);
    const fitted = fitBoundsToViewport(bounds, { width: 800, height: 600 });
    expect(animateTo).toHaveBeenCalledExactlyOnceWith({
      ...fitted,
      x: fitted.x + 260,
      y: fitted.y + 40,
    });
    expect(screen.queryByRole('textbox')).toBeNull();

    animateTo.mockClear();
    await user.dblClick(screen.getByText('Large layer'));
    const input = screen.getByDisplayValue('Large layer');
    expect(input).toBeInstanceOf(HTMLInputElement);
    expect(animateTo).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.getByDisplayValue('Large layer')).toBe(input);
    expect(document.activeElement).not.toBe(input);
  });
});
