import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  autoLayoutFillExtent,
  manualResizeSizing,
  textAutoResizeHugging,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';

const FIXED_LAYOUT: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
};

function frame(layout: FlexLayout, width = 400, height = 200): BaseNode {
  const node = createTestNode('frame', {
    transform: { x: 0, y: 0, width, height, rotation: 0 },
  });
  return {
    ...node,
    components: {
      ...node.components,
      children: { ...node.components.children!, flexLayout: layout },
    },
  };
}

function rect(
  id: string,
  width: number,
  height: number,
  sizing?: FlexItemLayout['sizing'],
): BaseNode {
  const node = createTestNode('rect', {
    transform: { x: 0, y: 0, width, height, rotation: 0 },
  });
  return {
    ...node,
    id,
    components: {
      ...node.components,
      ...(sizing && {
        layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, sizing },
      }),
    },
  };
}

describe('manualResizeSizing', () => {
  it('fixes a Hug container axis and a Fill child axis', () => {
    const base = frame({
      ...DEFAULT_FLEX_LAYOUT,
      sizing: { horizontal: 'hug', vertical: 'fixed' },
    });
    const node: BaseNode = {
      ...base,
      components: {
        ...base.components,
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'fixed' },
        },
      },
    };

    expect(manualResizeSizing(node, FIXED_LAYOUT, 'horizontal')).toEqual({
      container: 'fixed',
      item: 'fixed',
    });
    expect(manualResizeSizing(node, FIXED_LAYOUT, 'vertical')).toEqual({});
  });

  it('makes a child Fill when the size fills the available space', () => {
    const child = rect('c', 100, 50);
    expect(manualResizeSizing(child, FIXED_LAYOUT, 'vertical', true)).toEqual({
      item: 'fill',
    });
    expect(manualResizeSizing(child, null, 'vertical', true)).toEqual({});
  });
});

describe('autoLayoutFillExtent', () => {
  it('subtracts siblings and gaps on the main axis and uses the full counter extent', () => {
    const a = rect('a', 100, 50);
    const b = rect('b', 50, 50);
    const container = frame(FIXED_LAYOUT);
    expect(
      autoLayoutFillExtent(container, FIXED_LAYOUT, a, [a, b], 'horizontal'),
    ).toBe(320);
    expect(
      autoLayoutFillExtent(container, FIXED_LAYOUT, a, [a, b], 'vertical'),
    ).toBe(180);

    b.components.layoutChild = {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fill', vertical: 'fixed' },
    };
    expect(
      autoLayoutFillExtent(container, FIXED_LAYOUT, a, [a, b], 'horizontal'),
    ).toBeNull();
  });

  it('has no definite main-axis extent under Hug, automatic gaps or wrap', () => {
    const container = frame(FIXED_LAYOUT);
    const a = rect('a', 100, 50);
    const layouts: readonly [string, FlexLayout][] = [
      [
        'Hug',
        { ...FIXED_LAYOUT, sizing: { horizontal: 'hug', vertical: 'fixed' } },
      ],
      [
        'automatic gap',
        { ...FIXED_LAYOUT, distribution: { mode: 'between', gap: 0 } },
      ],
      ['wrapping', { ...FIXED_LAYOUT, wrap: true }],
    ];
    for (const [label, layout] of layouts) {
      container.components.children!.flexLayout = layout;
      expect(
        autoLayoutFillExtent(container, layout, a, [a], 'horizontal'),
        label,
      ).toBeNull();
    }
  });
});

describe('textAutoResizeHugging', () => {
  it.each([
    ['fixed', ['horizontal'], 'auto-width'],
    ['fixed', ['vertical'], 'auto-height'],
    ['fixed', ['horizontal', 'vertical'], 'auto-both'],
    ['auto-height', ['horizontal'], 'auto-both'],
    ['auto-width', ['vertical'], 'auto-both'],
    ['auto-height', ['vertical'], 'auto-height'],
  ] as const)('%s hugging %j becomes %s', (current, axes, expected) => {
    expect(textAutoResizeHugging(current, axes)).toBe(expected);
  });
});
