import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';

export function addVariantFixture(
  graph: SceneGraph,
  descendants: number,
  instances: number,
): void {
  graph.batchUpdate(() => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 40, y: 40, width: 500, height: 500, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
          componentVariant: { coordinates: {} },
        }),
        id: 'variant',
      },
      'set',
    );
    for (let i = 0; i < descendants; i++)
      graph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: (i % 100) * 4,
              y: Math.floor(i / 100) * 4,
              width: 2,
              height: 2,
              rotation: 0,
            },
          }),
          id: `content-${i}`,
        },
        'variant',
      );
    for (let i = 0; i < instances; i++)
      graph.addNode({
        ...createNode('frame', {
          transform: {
            x: 700 + (i % 100) * 20,
            y: 40 + Math.floor(i / 100) * 20,
            width: 12,
            height: 12,
            rotation: 0,
          },
          instance: { componentSetId: 'set', variantId: 'variant' },
        }),
        id: `instance-${i}`,
      });
  });
}
