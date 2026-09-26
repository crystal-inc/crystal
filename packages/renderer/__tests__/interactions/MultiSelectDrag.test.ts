import { describe, expect, it, vi } from 'vitest';

import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { MultiSelectDrag } from '../../src/interactions/gestures/NodeDragInteraction/MultiSelectDrag';
import type { CanvasStateProvider } from '../../src/types';
import { nodeSelection } from '../_sceneSelection';

describe('MultiSelectDrag', () => {
  it('translates the bounds captured at gesture start without rereading every node', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 20, rotation: 0 },
      }),
      id: 'primary',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 20, y: 30, width: 15, height: 10, rotation: 0 },
      }),
      id: 'secondary',
    });
    const state = {
      getGraph: () => graph,
      getSelection: () => nodeSelection(['primary', 'secondary']),
    } as unknown as CanvasStateProvider;
    const drag = new MultiSelectDrag();
    drag.init('primary', { x: 5, y: 10 }, state, graph);
    const getNode = vi.spyOn(graph, 'getNode');

    expect(drag.computeCombinedBounds({ x: 15, y: 30 })).toEqual({
      x: 10,
      y: 20,
      width: 35,
      height: 40,
    });
    expect(getNode).not.toHaveBeenCalled();
  });

  it('excludes every selected root subtree without excluding their parents', () => {
    const graph = createStandaloneSceneGraph();
    for (const id of ['left', 'right']) {
      graph.addNode({ ...createNode('frame'), id });
      graph.addNode({ ...createNode('rect'), id: `${id}-child` }, id);
    }
    const state = {
      getGraph: () => graph,
      getSelection: () => nodeSelection(['left', 'right']),
    } as unknown as CanvasStateProvider;
    const drag = new MultiSelectDrag();

    drag.init('left', { x: 0, y: 0 }, state, graph);

    expect(drag.getExcludedIds()).toEqual(
      new Set(['left', 'left-child', 'right', 'right-child']),
    );

    const childState = {
      getGraph: () => graph,
      getSelection: () => nodeSelection(['left-child', 'right-child']),
    } as unknown as CanvasStateProvider;
    drag.init('left-child', { x: 0, y: 0 }, childState, graph);
    expect(drag.getExcludedIds()).toEqual(
      new Set(['left-child', 'right-child']),
    );
  });
});
