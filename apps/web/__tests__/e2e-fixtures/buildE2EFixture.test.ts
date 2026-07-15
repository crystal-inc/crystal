import { describe, expect, expectTypeOf, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { buildE2EFixture } from '@/features/e2e-fixtures/buildE2EFixture';

describe('buildE2EFixture', () => {
  it('accepts only the final single-rectangle fixture format', () => {
    expectTypeOf(buildE2EFixture).parameter(1).toEqualTypeOf<'single-rectangle'>();
  });

  it('builds exactly one uniquely named red rectangle at the proof coordinates', () => {
    const graph = createStandaloneSceneGraph();

    buildE2EFixture(graph, 'single-rectangle');

    const nodes = [...graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      name: 'Movable rectangle',
      type: 'rect',
      parentId: null,
      components: {
        transform: { x: 200, y: 200, width: 100, height: 100 },
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
              opacity: 1,
              visible: true,
            },
          ],
        },
      },
    });
    expect(graph.getRootIds()).toEqual([nodes[0]?.id]);
  });
});
