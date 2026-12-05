import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  parentOwnedTransformFields,
  type FlexItemLayout,
} from '@repo/engine/layout';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

function childConfig(
  sizing: Partial<FlexItemLayout['sizing']>,
  participation: FlexItemLayout['participation'] = 'flow',
): FlexItemLayout {
  return {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    sizing: { ...DEFAULT_FLEX_ITEM_LAYOUT.sizing, ...sizing },
    participation,
  };
}

describe('parentOwnedTransformFields', () => {
  it('recomputes the physical Fill ownership for the same child as its sizing changes', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    const child = createTestNode('rect', { layoutChild: childConfig({}) });
    graph.addNode(parent);
    graph.addNode(child, parent.id);

    expect(parentOwnedTransformFields(graph, child.id)).toEqual(new Set());

    const states = [
      ['horizontal Fill', childConfig({ horizontal: 'fill' }), ['width']],
      ['vertical Fill', childConfig({ vertical: 'fill' }), ['height']],
      [
        'both Fill',
        childConfig({ horizontal: 'fill', vertical: 'fill' }),
        ['width', 'height'],
      ],
      [
        'absolute Fill',
        childConfig({ horizontal: 'fill', vertical: 'fill' }, 'absolute'),
        ['width', 'height'],
      ],
    ] as const;
    for (const [label, layoutChild, fields] of states) {
      graph.updateComponent(child.id, 'layoutChild', layoutChild);
      expect(parentOwnedTransformFields(graph, child.id), label).toEqual(
        new Set(fields),
      );
    }
  });

  it('returns no fields without a parent layout or child layout properties', () => {
    const graph = createStandaloneSceneGraph();
    const plainParent = createTestNode('frame');
    const layoutParent = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    const underPlain = createTestNode('rect', {
      layoutChild: childConfig({ horizontal: 'fill' }),
    });
    const withoutItem = createTestNode('rect');
    graph.addNode(plainParent);
    graph.addNode(layoutParent);
    graph.addNode(underPlain, plainParent.id);
    graph.addNode(withoutItem, layoutParent.id);

    expect([...parentOwnedTransformFields(graph, underPlain.id)]).toEqual([]);
    expect([...parentOwnedTransformFields(graph, withoutItem.id)]).toEqual([]);
  });
});
