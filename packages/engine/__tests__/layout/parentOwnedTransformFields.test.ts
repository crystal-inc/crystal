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

function fieldsFor(layoutChild: FlexItemLayout): ReadonlySet<string> {
  const graph = createStandaloneSceneGraph();
  const parent = createTestNode('frame', {
    children: { flexLayout: DEFAULT_FLEX_LAYOUT },
  });
  const child = createTestNode('rect', { layoutChild });
  graph.addNode(parent);
  graph.addNode(child, parent.id);
  return parentOwnedTransformFields(graph, child.id);
}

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
  it.each([
    ['horizontal fill', { horizontal: 'fill' }, ['width']],
    ['vertical fill', { vertical: 'fill' }, ['height']],
    [
      'both fill',
      { horizontal: 'fill', vertical: 'fill' },
      ['width', 'height'],
    ],
    ['fixed axes', {}, []],
  ] as const)(
    '%s exposes only physical Fill axes',
    (_name, sizing, expected) => {
      expect(fieldsFor(childConfig(sizing))).toEqual(new Set(expected));
    },
  );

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

  it('absolute participation does not add positional ownership', () => {
    const fields = fieldsFor(
      childConfig({ horizontal: 'fill', vertical: 'fill' }, 'absolute'),
    );
    expect(fields).toEqual(new Set(['width', 'height']));
    expect(fields.has('x')).toBe(false);
    expect(fields.has('y')).toBe(false);
  });
});
