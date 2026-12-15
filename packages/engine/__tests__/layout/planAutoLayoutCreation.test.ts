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
  it('keeps a centred button where it is: per-axis insets become padding, the frame keeps its size', () => {
    const { layout } = planAutoLayoutCreation(host(100, 100), [
      child('button', { x: 20, y: 38, width: 60, height: 24 }),
    ]);
    expect(layout.sizing).toEqual({ horizontal: 'hug', vertical: 'hug' });
    expect(layout.padding).toEqual({
      left: 20,
      right: 20,
      top: 38,
      bottom: 38,
    });
  });

  it('keeps an off-centre button where it is: left and right padding are independent', () => {
    const { layout } = planAutoLayoutCreation(host(100, 100), [
      child('button', { x: 10, y: 38, width: 60, height: 24 }),
    ]);
    expect(layout.padding).toEqual({
      left: 10,
      right: 30,
      top: 38,
      bottom: 38,
    });
  });

  it('regression: a lone rect at (188, 178) in 759×699 keeps the frame at 759×699 (was shrunk to 738×528)', () => {
    const { layout } = planAutoLayoutCreation(host(759, 699), [
      child('rect', { x: 188, y: 178, width: 363, height: 172 }),
    ]);
    expect(layout.sizing).toEqual({ horizontal: 'hug', vertical: 'hug' });
    expect(layout.padding).toEqual({
      top: 178,
      right: 208,
      bottom: 349,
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
    // Left and right come from their own insets, and the frame keeps its
    // width: 140 + 700 + 672 = 1512.
    expect(layout.padding.left).toBe(140);
    expect(layout.padding.right).toBe(672);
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
