import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes';
import { DEFAULT_FLEX_LAYOUT } from '../../../src/layout';
import { inPaintOrder } from '../../../src/scene';

it.prop([
  fc.array(
    fc.record({
      parent: fc.nat(),
      reversed: fc.boolean(),
      selected: fc.boolean(),
      rank: fc.nat(),
    }),
    { minLength: 2, maxLength: 32 },
  ),
])(
  'matches a full back-to-front walk of the authored forest for any candidate order',
  (nodes) => {
    const graph = createStandaloneSceneGraph();
    const children: number[][] = Array.from(
      { length: nodes.length + 1 },
      () => [],
    );
    const hits: number[] = [];
    graph.batchUpdate(() => {
      nodes.forEach(({ parent, reversed, selected }, index) => {
        const owner = parent % (index + 1);
        const id = index + 1;
        children[owner]!.push(id);
        if (selected) hits.push(id);
        graph.addNode(
          {
            ...createNode('frame', {
              children: {
                clipContent: false,
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  stacking: reversed ? 'first-on-top' : 'last-on-top',
                },
              },
            }),
            id: String(id),
          },
          owner ? String(owner) : null,
        );
      });
    });
    const expected: number[] = [];
    function walk(parent: number) {
      const siblings = children[parent]!;
      if (parent && nodes[parent - 1]!.reversed) siblings.reverse();
      for (const id of siblings) {
        if (nodes[id - 1]!.selected) expected.push(id);
        walk(id);
      }
    }
    walk(0);
    hits.sort((a, b) => nodes[a - 1]!.rank - nodes[b - 1]!.rank);
    expect(inPaintOrder(graph, hits, String)).toEqual(expected);
  },
);
