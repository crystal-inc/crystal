/**
 * Modifier clicks in the Layers panel follow Figma and Finder: Cmd/Ctrl
 * toggles one row, Shift selects the visible range from the anchor (the row
 * last clicked without Shift). Regression: Cmd did nothing and Shift toggled.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createTestNode } from '@repo/engine/testing';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

function LayersHarness() {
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
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

const NAMES = ['A', 'B', 'C', 'D', 'E'];

async function renderFiveRows() {
  return renderWithDoc(<LayersHarness />, {
    setup: (doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      for (const name of NAMES) {
        graph.addNode({ ...createTestNode('rect'), id: name, name });
      }
    },
  });
}

function selectedIds(): string[] {
  return [...useSelectionStore.getState().selection.targets.values()]
    .flatMap((t) => (t.kind === 'node' ? [t.nodeId] : []))
    .sort();
}

const row = (name: string) => screen.getByRole('treeitem', { name });

describe('layers modifier clicks', () => {
  it('Cmd/Ctrl-click toggles one row in and out of the selection', async () => {
    const { user } = await renderFiveRows();
    await user.click(row('B'));
    for (const mod of ['Meta', 'Control']) {
      await user.keyboard(`{${mod}>}`);
      await user.click(row('D'));
      await user.keyboard(`{/${mod}}`);
      expect(selectedIds()).toEqual(['B', 'D']);
      await user.keyboard(`{${mod}>}`);
      await user.click(row('D'));
      await user.keyboard(`{/${mod}}`);
      expect(selectedIds()).toEqual(['B']);
    }
  });

  it('Shift-click selects the visible range from the anchor, in either direction', async () => {
    const { user } = await renderFiveRows();
    const order = screen
      .getAllByRole('treeitem')
      .map((el) => el.getAttribute('aria-label'));
    const [, second, , fourth, fifth] = order as string[];

    await user.click(row(second!));
    await user.keyboard('{Shift>}');
    await user.click(row(fourth!));
    await user.keyboard('{/Shift}');
    expect(selectedIds()).toEqual(order.slice(1, 4).sort());

    // The anchor stays on the row clicked without Shift.
    await user.click(row(fifth!));
    await user.keyboard('{Shift>}');
    await user.click(row(order[0]!));
    await user.keyboard('{/Shift}');
    expect(selectedIds()).toEqual([...NAMES].sort());
  });

  it('Shift-click keeps rows picked with Cmd', async () => {
    const { user } = await renderFiveRows();
    const order = screen
      .getAllByRole('treeitem')
      .map((el) => el.getAttribute('aria-label')!);
    await user.click(row(order[4]!));
    await user.keyboard('{Meta>}');
    await user.click(row(order[0]!));
    await user.keyboard('{/Meta}');
    await user.keyboard('{Shift>}');
    await user.click(row(order[2]!));
    await user.keyboard('{/Shift}');
    expect(selectedIds()).toEqual(order.slice(0, 3).concat(order[4]!).sort());
  });
});
