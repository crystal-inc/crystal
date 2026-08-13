import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import {
  CanvasContextMenuProvider,
  useCanvasContextMenu,
} from '@/features/editor/ui/editor/canvas/canvas-context-menu';
import { createNode } from '@repo/engine/nodes';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const selectionState = (ids: Iterable<string> = []) => ({
  selection: createSceneSelection(nodeSceneTargets(ids)),
});

/** Probe that surfaces the provider's `canGroup` eligibility as text. */
function Probe() {
  const { meta } = useCanvasContextMenu();
  return <div>{meta.canGroup ? 'can-group' : 'no-group'}</div>;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState(selectionState());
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
            ...createNode('rect', {
              transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
            }),
            id: 'a',
          });
          page.sceneGraph.addNode({
            ...createNode('rect', {
              transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
            }),
            id: 'b',
          });
          useSelectionStore.setState(selectionState(['a', 'b']));
        },
      },
    );

    expect(screen.getByText('can-group')).toBeTruthy();
  });

  it('is eligible for a CROSS-PARENT multi-selection (nodes in different frames)', async () => {
    await renderWithDoc(
      <CanvasContextMenuProvider>
        <Probe />
      </CanvasContextMenuProvider>,
      {
        setup: (d) => {
          const page = d.getPages()[0];
          attachSceneGraph(page.sceneGraph);
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
            }),
            id: 'fa',
          });
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
            }),
            id: 'fb',
          });
          page.sceneGraph.addNode(
            {
              ...createNode('rect', {
                transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
              }),
              id: 'a',
            },
            'fa',
          );
          page.sceneGraph.addNode(
            {
              ...createNode('rect', {
                transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
              }),
              id: 'b',
            },
            'fb',
          );
          // Two rects living in DIFFERENT frames.
          useSelectionStore.setState(selectionState(['a', 'b']));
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
            ...createNode('slice', {
              transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
            }),
            id: 's',
          });
          useSelectionStore.setState(selectionState(['s']));
        },
      },
    );

    expect(screen.getByText('no-group')).toBeTruthy();
  });
});
