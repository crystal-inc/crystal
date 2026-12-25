import { expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { findPrototypeScreenAt } from '@/features/editor/core/operations/prototype/findPrototypeScreenAt';

it('finds the topmost screen that can be seen under a point', () => {
  const graph = createStandaloneSceneGraph();
  for (const [id, x] of [
    ['below', 0],
    ['above', 50],
  ] as const)
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id,
    });
  const at = { x: 75, y: 50 };
  expect(findPrototypeScreenAt(graph, at, 'source')).toBe('above');
  expect(findPrototypeScreenAt(graph, at, 'above')).toBe('below');

  graph.updateComponent('above', 'appearance', { visible: false });
  expect(findPrototypeScreenAt(graph, at, 'source')).toBe('below');
  expect(findPrototypeScreenAt(graph, { x: 125, y: 50 }, 'source')).toBeNull();
});
