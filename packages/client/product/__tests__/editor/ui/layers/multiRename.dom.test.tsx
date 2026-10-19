import { nodeSceneTargets } from '@repo/engine/scene';
/**
 * Multi-rename in the layers panel: F2 (or double-click) on a row while
 * 2+ nodes are selected opens an inline input on the last-interacted row.
 * Typing a pattern and committing fans the name across the selection in
 * DFS order — single `doc.atomic('Rename layers')`.
 *
 * `lastInteractedRowId` is `LayersProvider` state (UX), not selection-store
 * state (domain) — tests drive it via click interactions on the rendered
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
  const row = screen.getByRole('treeitem', { name });
  await user.click(row);
  act(() => {
    useSelectionStore.setState({
      selection: createSceneSelection(nodeSceneTargets(selectedIds)),
    });
  });
}

describe('layers multi-rename', () => {
  it.each(['F2', 'double click'] as const)(
    'keeps rename disabled for a locked row through %s',
    async (entry) => {
      const { user } = await renderWithDoc(<LayersHarness />, {
        setup: (doc) => {
          const graph = doc.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          graph.addNode({
            ...createTestNode('rect', { appearance: { locked: true } }),
            id: 'locked',
            name: 'Locked row',
          });
          useSelectionStore
            .getState()
            .setSelection(nodeSceneTargets(['locked']));
        },
      });
      if (entry === 'F2') await user.keyboard('{F2}');
      else
        await user.dblClick(
          screen.getByRole('treeitem', { name: 'Locked row' }),
        );
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(
        screen.getByRole('treeitem', { name: 'Locked row' }),
      ).toBeDefined();
    },
  );

  it('updates a visible row when the node is renamed outside the Layers panel', async () => {
    const { doc } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'a',
          name: 'Instance A',
        });
      },
    });

    expect(screen.getByRole('treeitem', { name: 'Instance A' })).toBeDefined();

    act(() => {
      doc.getPages()[0].sceneGraph.updateNode('a', { name: 'Instance D' });
    });

    await waitFor(() => {
      expect(
        screen.getByRole('treeitem', { name: 'Instance D' }),
      ).toBeDefined();
    });
  });

  it('F2 with 3 selected renames every node in DFS order via pattern', async () => {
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
    await user.type(input, 'Card %n of 3{Enter}');

    const page = doc.getPages()[0];
    await waitFor(() => {
      expect(page.sceneGraph.getNode('a')?.name).toBe('Card 1 of 3');
    });
    expect(page.sceneGraph.getNode('b')?.name).toBe('Card 2 of 3');
    expect(page.sceneGraph.getNode('c')?.name).toBe('Card 3 of 3');
  });

  it('auto-suffixes when the pattern has no %n', async () => {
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
      },
    });

    await setupLastInteracted(user, 'A', ['a', 'b']);

    await user.keyboard('{F2}');

    const input = await screen.findByDisplayValue('A');
    await user.clear(input);
    await user.type(input, 'Card{Enter}');

    const page = doc.getPages()[0];
    await waitFor(() => {
      expect(page.sceneGraph.getNode('a')?.name).toBe('Card 1');
    });
    expect(page.sceneGraph.getNode('b')?.name).toBe('Card 2');
  });

  it('Escape cancels without writing', async () => {
    const { doc, user } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'a',
          name: 'Original A',
        });
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'b',
          name: 'Original B',
        });
      },
    });

    await setupLastInteracted(user, 'Original A', ['a', 'b']);

    await user.keyboard('{F2}');

    const input = await screen.findByDisplayValue('Original A');
    await user.clear(input);
    await user.type(input, 'Should not stick');
    await user.keyboard('{Escape}');

    const page = doc.getPages()[0];
    expect(page.sceneGraph.getNode('a')?.name).toBe('Original A');
    expect(page.sceneGraph.getNode('b')?.name).toBe('Original B');
  });

  it('falls back to first DFS row when lastInteractedRowId is null', async () => {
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

    // No row click — `lastInteractedRowId` stays null.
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
  });

  it('single-selection F2 renames the selected row instead of a stale last-interacted row', async () => {
    const { doc, user } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'source',
          name: 'Default',
        });
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'instance',
          name: 'Frame',
        });
      },
    });

    await setupLastInteracted(user, 'Default', ['instance']);
    await user.keyboard('{F2}');

    const input = await screen.findByDisplayValue('Frame');
    await user.clear(input);
    await user.type(input, 'Instance D{Enter}');

    const graph = doc.getPages()[0].sceneGraph;
    await waitFor(() => {
      expect(graph.getNode('instance')?.name).toBe('Instance D');
    });
    expect(graph.getNode('source')?.name).toBe('Default');
  });
});
