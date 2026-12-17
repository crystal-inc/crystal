import { describe, expect, it } from 'vitest';
import { planAutoLayoutCreation } from '@repo/engine/layout';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { Bounds } from '@repo/engine/geometry';

function host(width: number, height: number): BaseNode {
  return {
    ...createNode('frame', { transform: { x: 0, y: 0, width, height } }),
    id: 'host',
  };
}

function child(id: string, box: Bounds): BaseNode {
  return {
    ...createNode('rect', { transform: box }),
    id,
    parentId: 'host',
  };
}

describe('planAutoLayoutCreation: Shift+A on a frame', () => {
  it.each([
    ['start', 12],
    ['center', 48],
    ['end', 84],
  ] as const)(
    'keeps a short %s-aligned final row in reading order with independent gaps',
    (alignment, left) => {
      const tiles = [
        [12, 16],
        [84, 16],
        [156, 16],
        [left, 72],
        [left + 72, 72],
      ] as const;
      const { layout, childOrder } = planAutoLayoutCreation(
        host(228, 128),
        tiles
          .map(([x, y], i) => child(String(i), { x, y, width: 60, height: 40 }))
          .reverse(),
      );
      expect(layout).toMatchObject({
        direction: 'horizontal',
        wrap: true,
        alignment: { horizontal: alignment },
        distribution: { mode: 'packed', gap: 12 },
        counterAxis: { mode: 'auto', gap: 16 },
        padding: { left: 12, right: 12, top: 16, bottom: 16 },
      });
      expect(childOrder).toEqual(['0', '1', '2', '3', '4']);
    },
  );

  it('reads mixed-height centered rows from left to right, including when enabling horizontal flow in Properties', () => {
    const items = [
      child('short', { x: 10, y: 20, width: 60, height: 20 }),
      child('tall', { x: 90, y: 10, width: 60, height: 40 }),
      child('last', { x: 50, y: 60, width: 60, height: 30 }),
    ];
    for (const overrides of [undefined, { direction: 'horizontal' as const }]) {
      const { layout, childOrder } = planAutoLayoutCreation(
        host(160, 100),
        items,
        overrides,
      );
      expect(childOrder).toEqual(['short', 'tall', 'last']);
      expect(layout).toMatchObject({
        direction: 'horizontal',
        wrap: true,
        alignment: { horizontal: 'center', vertical: 'center' },
        distribution: { mode: 'packed', gap: 20 },
        counterAxis: { mode: 'auto', gap: 10 },
      });
    }
  });

  it('leaves room for centering after enabling Wrap on a top-left cluster in a larger frame', () => {
    const items = [
      [10, 10],
      [90, 10],
      [10, 60],
    ].map(([x, y], i) =>
      child(String(i), { x: x!, y: y!, width: 60, height: 40 }),
    );
    const { layout } = planAutoLayoutCreation(host(180, 200), items);
    expect(layout.wrap).toBe(true);
    expect(layout.padding).toEqual({
      top: 10,
      left: 10,
      bottom: 10,
      right: 10,
    });
    // At 260px, reducing right padding to 10 would pull tile 3 up.
    const wider = planAutoLayoutCreation(host(260, 200), items);
    expect(wider.layout.padding).toEqual({
      top: 10,
      left: 10,
      bottom: 10,
      right: 110,
    });
  });

  it('uses the longer content axis for a diagonal pair, unless the designer picks a flow', () => {
    const frame = host(800, 300);
    const top = child('top', { x: 70, y: 10, width: 40, height: 40 });
    const bottom = child('bottom', { x: 10, y: 250, width: 40, height: 40 });
    const inferred = planAutoLayoutCreation(frame, [bottom, top]);
    expect(inferred.layout.direction).toBe('vertical');
    expect(inferred.childOrder).toEqual(['top', 'bottom']);
    const explicit = planAutoLayoutCreation(frame, [bottom, top], {
      direction: 'horizontal',
    });
    expect(explicit.layout.direction).toBe('horizontal');
    expect(explicit.childOrder).toEqual(['bottom', 'top']);
  });

  it('keeps a centred button where it is: per-axis insets become padding, the frame keeps its size', () => {
    const { layout } = planAutoLayoutCreation(host(100, 100), [
      child('button', { x: 20, y: 38, width: 60, height: 24 }),
    ]);
    expect(layout.sizing).toEqual({ horizontal: 'fixed', vertical: 'fixed' });
    expect(layout.padding).toEqual({
      left: 20,
      right: 20,
      top: 38,
      bottom: 38,
    });
  });

  it('keeps an off-centre button where it is: the space on the right is available for another child', () => {
    const { layout } = planAutoLayoutCreation(host(100, 100), [
      child('button', { x: 10, y: 38, width: 60, height: 24 }),
    ]);
    expect(layout.padding).toEqual({
      left: 10,
      right: 10,
      top: 38,
      bottom: 38,
    });
  });

  it('regression: a lone rect at (188, 178) in 759×699 keeps the frame at 759×699 (was shrunk to 738×528)', () => {
    const { layout } = planAutoLayoutCreation(host(759, 699), [
      child('rect', { x: 188, y: 178, width: 363, height: 172 }),
    ]);
    expect(layout.sizing).toEqual({ horizontal: 'fixed', vertical: 'fixed' });
    expect(layout.padding).toEqual({
      top: 178,
      right: 188,
      bottom: 178,
      left: 188,
    });
  });

  it('regression: a clipped page with an overlapping, overflowing screenshot keeps its insets, width and a real gap (was padding V 0, gap 0, narrower)', () => {
    // 1512×982 page, clip content on: logo top-left, a title block, a row of
    // text columns, and a 700×640 screenshot that overlaps the text block
    // above it and runs past the bottom edge.
    const frame = host(1512, 982);
    frame.components.children!.clipContent = true;
    const children = [
      child('logo', { x: 140, y: 40, width: 120, height: 32 }),
      child('title', { x: 140, y: 140, width: 700, height: 160 }),
      child('columns', { x: 140, y: 340, width: 660, height: 120 }),
      child('screenshot', { x: 672, y: 400, width: 700, height: 640 }),
    ];
    const { layout, childOrder } = planAutoLayoutCreation(frame, children, {
      direction: 'vertical',
    });

    expect(childOrder).toEqual(['logo', 'title', 'columns', 'screenshot']);
    // The logo keeps its top inset instead of being glued to the edge: the
    // bottom overflow clamps only the bottom side.
    expect(layout.padding.top).toBe(40);
    expect(layout.padding.bottom).toBe(0);
    // The aligned column keeps the left inset, with space to grow.
    expect(layout.padding.left).toBe(140);
    expect(layout.padding.right).toBe(140);
    // The gap comes from the non-negative spacings (68 and 40); the
    // overlapping pair is separated by the same gap.
    expect(layout.distribution.gap).toBe(54);
  });

  it('orders the flow by position, not by layer, and keeps hidden children in their slots', () => {
    const hidden = child('hidden', { x: 0, y: 0, width: 10, height: 10 });
    hidden.components.appearance = {
      ...hidden.components.appearance,
      visible: false,
    };
    const { childOrder } = planAutoLayoutCreation(host(300, 100), [
      child('right', { x: 200, y: 10, width: 50, height: 50 }),
      hidden,
      child('left', { x: 10, y: 10, width: 50, height: 50 }),
      child('middle', { x: 100, y: 10, width: 50, height: 50 }),
    ]);
    expect(childOrder).toEqual(['left', 'hidden', 'middle', 'right']);
  });
});
