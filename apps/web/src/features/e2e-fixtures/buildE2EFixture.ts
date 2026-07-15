import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { solidFill } from '@repo/paint';

export type E2EFixture = 'single-rectangle';

export function buildE2EFixture(graph: SceneGraph, fixture: E2EFixture): void {
  switch (fixture) {
    case 'single-rectangle': {
      const rectangle = createNode('rect', {
        transform: { x: 200, y: 200, width: 100, height: 100 },
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
      });
      rectangle.name = 'Movable rectangle';

      graph.addNode(rectangle, null);
    }
  }
}
