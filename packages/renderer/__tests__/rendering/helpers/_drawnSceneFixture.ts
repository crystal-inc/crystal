/**
 * The one scene the drawn-scene suites measure against: a frame holding a rect,
 * so a gesture on the frame has both an overridden node and a carried one.
 */
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

/** A frame at (0,0) 200×200 holding a rect at local (50,50) 100×100. */
export function frameWithChild() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    }),
    id: 'f',
  });
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      }),
      id: 'c',
    },
    'f',
  );
  return graph;
}
