import { nodeSceneTargets } from '@repo/engine/scene';
/**
 * Multi-rename in the layers panel: F2 (or double-click) on a row while
 * 2+ nodes are selected opens an inline input on the last-interacted row.
 * Typing a pattern and committing fans the name across the selection in
 * DFS order: single `doc.atomic('Rename layers')`.
 *
 * `lastInteractedRowId` is `LayersProvider` state (UX), not selection-store
 * state (domain): tests drive it via click interactions on the rendered
 * rows, then setState the selection to the multi-set the test needs.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

/**
 * Click the row labelled `name` to set `lastInteractedRowId` to that node,
 * then force the selection back to `selectedIds` (the click would have
 * collapsed it to a single node otherwise).
 */
async function setupLastInteracted(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  selectedIds: ReadonlyArray<string>,
): Promise<void> {
  const row = await screen.findByRole('treeitem', { name });
  await user.click(row);
  act(() => {
    useSelectionStore.setState({
      selection: createSceneSelection(nodeSceneTargets(selectedIds)),
    });
  });
}

describe('layers multi-rename', () => {
  it('renames a locked row through F2 and double click: a lock protects the canvas only', async () => {
    const { user, doc } = await renderWithDoc(<LayersHarness />, {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createTestNode('rect', { appearance: { locked: true } }),
          id: 'locked',
          name: 'Locked row',
        });
        useSelectionStore.getState().setSelection(nodeSceneTargets(['locked']));
      },
    });

    await user.keyboard('{F2}');
    const input = await screen.findByRole('textbox');
    await user.clear(input);
    await user.type(input, 'Renamed{Enter}');
    await waitFor(() =>
      expect(doc.getPages()[0]!.sceneGraph.getNode('locked')!.name).toBe(
        'Renamed',
      ),
    );

    await user.dblClick(await screen.findByText('Renamed'));
    expect(await screen.findByRole('textbox')).toBeDefined();
  });

  it('cancels a pattern, then commits explicit and automatic ordinals in DFS order', async () => {
    const { doc, user } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'a',
          name: 'Old A',
        });
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'b',
          name: 'Old B',
        });
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'c',
          name: 'Old C',
        });
      },
    });

    await setupLastInteracted(user, 'Old B', ['c', 'b', 'a']);

    await user.keyboard('{F2}');

    // The input opens on the last-interacted row ('b'), pre-selected with
    // its current name.
    const input = await screen.findByDisplayValue('Old B');
    expect(input).toBeInstanceOf(HTMLInputElement);
    expect(input.closest('button')).toBeNull();

    await user.clear(input);
    await user.type(input, 'Should not stick');
    await user.keyboard('{Escape}');

    const page = doc.getPages()[0];
    expect(screen.getByDisplayValue('Old B')).toBe(input);
    expect(document.activeElement).not.toBe(input);
    expect(page.sceneGraph.getNode('a')?.name).toBe('Old A');
    expect(page.sceneGraph.getNode('b')?.name).toBe('Old B');
    expect(page.sceneGraph.getNode('c')?.name).toBe('Old C');

    await user.clear(input);
    await user.type(input, 'Card %n of 3{Enter}');

    await waitFor(() => {
      expect(page.sceneGraph.getNode('a')?.name).toBe('Card 1 of 3');
    });
    expect(page.sceneGraph.getNode('b')?.name).toBe('Card 2 of 3');
    expect(page.sceneGraph.getNode('c')?.name).toBe('Card 3 of 3');

    await setupLastInteracted(user, 'Card 2 of 3', ['c', 'b', 'a']);
    await user.keyboard('{F2}');
    const next = await screen.findByDisplayValue('Card 2 of 3');
    await user.clear(next);
    await user.type(next, 'Tile{Enter}');

    await waitFor(() => {
      expect(page.sceneGraph.getNode('a')?.name).toBe('Tile 1');
    });
    expect(page.sceneGraph.getNode('b')?.name).toBe('Tile 2');
    expect(page.sceneGraph.getNode('c')?.name).toBe('Tile 3');
  });

  it('uses the first row without interaction and then ignores an obsolete anchor for one selected row', async () => {
    const { doc, user } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'a',
          name: 'A',
        });
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'b',
          name: 'B',
        });
        useSelectionStore.setState({
          selection: createSceneSelection(nodeSceneTargets(['b', 'a'])),
        });
      },
    });

    // No row click: `lastInteractedRowId` stays null.
    await user.keyboard('{F2}');

    // First DFS root is 'a'.
    const input = await screen.findByDisplayValue('A');
    expect(input).toBeInstanceOf(HTMLInputElement);

    await user.clear(input);
    await user.type(input, 'X %n{Enter}');

    const page = doc.getPages()[0];
    await waitFor(() => {
      expect(page.sceneGraph.getNode('a')?.name).toBe('X 1');
    });
    expect(page.sceneGraph.getNode('b')?.name).toBe('X 2');

    await setupLastInteracted(user, 'X 1', ['b']);
    await user.keyboard('{F2}');
    const selected = await screen.findByDisplayValue('X 2');
    await user.clear(selected);
    await user.type(selected, 'Instance D{Enter}');

    await waitFor(() => {
      expect(page.sceneGraph.getNode('b')?.name).toBe('Instance D');
    });
    expect(page.sceneGraph.getNode('a')?.name).toBe('X 1');

    // A rename from outside the Layers panel also updates unselected rows.
    expect(screen.getByRole('treeitem', { name: 'X 1' }).ariaSelected).toBe(
      'false',
    );
    act(() => page.sceneGraph.updateNode('a', { name: 'Remote name' }));
    expect(
      (await screen.findByRole('treeitem', { name: 'Remote name' }))
        .ariaSelected,
    ).toBe('false');
    expect(screen.queryByRole('treeitem', { name: 'X 1' })).toBeNull();
    expect(
      screen.getByRole('treeitem', { name: 'Instance D' }).ariaSelected,
    ).toBe('true');
  });
});
