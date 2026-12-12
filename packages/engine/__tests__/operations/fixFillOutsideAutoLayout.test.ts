import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '../../src/layout/defaults';
import { fixFillOutsideAutoLayout } from '../../src/operations/fixFillOutsideAutoLayout';

describe('fixFillOutsideAutoLayout', () => {
  it.each([
    { parent: 'page', layout: false, fixes: true },
    { parent: 'plain frame', layout: false, fixes: true },
    { parent: 'auto layout', layout: true, fixes: false },
  ])(
    'turns Fill into Fixed at the drawn size only outside an Auto Layout ($parent)',
    ({ parent, layout, fixes }) => {
      const graph = createStandaloneSceneGraph();
      if (parent !== 'page') {
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 500, height: 500 },
            ...(layout && {
              children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
            }),
          }),
          id: 'p',
        });
      }
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 40, height: 30 },
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: 'fill', vertical: 'hug' },
            },
          }),
          id: 'c',
        },
        parent === 'page' ? null : 'p',
      );
      expect(
        fixFillOutsideAutoLayout(graph, 'c', { width: 180, height: 90 }),
      ).toBe(fixes);
      const node = graph.getNode('c')!;
      expect(node.components.layoutChild?.sizing).toEqual({
        horizontal: fixes ? 'fixed' : 'fill',
        // Only Fill is a layout's to give; Hug is the layer's own.
        vertical: 'hug',
      });
      expect(node.components.transform).toMatchObject({
        width: fixes ? 180 : 40,
        height: 30,
      });
      graph.destroy();
    },
  );
});
