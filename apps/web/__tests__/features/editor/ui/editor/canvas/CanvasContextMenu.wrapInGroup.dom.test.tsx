import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSceneGraph, useSceneStore } from '@/features/editor/core/stores/scene';
import {
  CanvasContextMenuProvider,
  useCanvasContextMenu,
} from '@/features/editor/ui/editor/canvas/canvas-context-menu';
import { createNode } from '@repo/engine/nodes';

/** Probe that surfaces the provider's `canGroup` eligibility as text. */
function Probe() {
  const { meta } = useCanvasContextMenu();
  return <div>{meta.canGroup ? 'can-group' : 'no-group'}</div>;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selectedIds: new Set() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('CanvasContextMenu — "Wrap in group" eligibility (meta.canGroup)', () => {
  it('is eligible for a normal multi-selection sharing a parent', async () => {
    await renderWithDoc(
      <CanvasContextMenuProvider>
        <Probe />
      </CanvasContextMenuProvider>,
      {
        setup: (d) => {
          const page = d.getPages()[0];
          attachSceneGraph(page.sceneGraph);
          page.sceneGraph.addNode({
            ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
            id: 'a',
          });
          page.sceneGraph.addNode({
            ...createNode('rect', { transform: { x: 100, y: 0, width: 10, height: 10 } }),
            id: 'b',
          });
          useSelectionStore.setState({ selectedIds: new Set(['a', 'b']) });
        },
      },
    );

    expect(screen.getByText('can-group')).toBeTruthy();
  });

  it('is NOT eligible when the selection contains a rootOnly node (slice)', async () => {
    await renderWithDoc(
      <CanvasContextMenuProvider>
        <Probe />
      </CanvasContextMenuProvider>,
      {
        setup: (d) => {
          const page = d.getPages()[0];
          attachSceneGraph(page.sceneGraph);
          page.sceneGraph.addNode({
            ...createNode('slice', { transform: { x: 0, y: 0, width: 40, height: 40 } }),
            id: 's',
          });
          useSelectionStore.setState({ selectedIds: new Set(['s']) });
        },
      },
    );

    expect(screen.getByText('no-group')).toBeTruthy();
  });
});
