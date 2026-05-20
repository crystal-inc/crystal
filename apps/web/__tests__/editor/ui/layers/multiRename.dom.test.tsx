/**
 * Multi-rename in the layers panel: F2 (or double-click) on a row while
 * 2+ nodes are selected opens an inline input on the last-interacted row.
 * Typing a pattern and committing fans the name across the selection in
 * DFS order — single `doc.atomic('Rename layers')`.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createNode } from '@repo/engine/nodes';
import { Layers } from '@/features/editor/ui/layers';
import { renderWithDoc } from '../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSceneGraph, useSceneStore } from '@/features/editor/core/stores/scene';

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
    selectedIds: new Set(),
    hoveredId: null,
    dropTargetFrameId: null,
    editingPathId: null,
    lastInteractedRowId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('layers multi-rename', () => {
  it('F2 with 3 selected renames every node in DFS order via pattern', async () => {
    const { doc } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a', name: 'Old A' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b', name: 'Old B' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'c', name: 'Old C' });
        useSelectionStore.setState({
          selectedIds: new Set(['c', 'b', 'a']),
          lastInteractedRowId: 'b',
        });
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{F2}');

    // The input opens on the last-interacted row ('b'), pre-selected with
    // its current name.
    const input = await screen.findByDisplayValue('Old B');
    expect(input).toBeInstanceOf(HTMLInputElement);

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
    const { doc } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a', name: 'A' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b', name: 'B' });
        useSelectionStore.setState({
          selectedIds: new Set(['a', 'b']),
          lastInteractedRowId: 'a',
        });
      },
    });

    const user = userEvent.setup();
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
    const { doc } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a', name: 'Original A' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b', name: 'Original B' });
        useSelectionStore.setState({
          selectedIds: new Set(['a', 'b']),
          lastInteractedRowId: 'a',
        });
      },
    });

    const user = userEvent.setup();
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
    const { doc } = await renderWithDoc(<LayersHarness />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a', name: 'A' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b', name: 'B' });
        useSelectionStore.setState({
          selectedIds: new Set(['b', 'a']),
          lastInteractedRowId: null,
        });
      },
    });

    const user = userEvent.setup();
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
});
