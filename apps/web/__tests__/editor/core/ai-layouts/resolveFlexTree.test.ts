import { beforeAll, describe, expect, it } from 'vitest';
import type { Yoga } from 'yoga-layout/load';
import {
  loadYogaOnce,
  resolveFlexTree,
  type LeafIntrinsic,
} from '@/features/editor/core/ai-layouts/resolveFlexTree';
import type { FlexNode } from '@repo/ai/experiments/alt-layouts';

/**
 * Tests run against Yoga's ACTUAL computed output. Yoga init is async (WASM
 * compile), so we await `loadYogaOnce()` once in `beforeAll` and pass the loaded
 * instance into the synchronous `resolveFlexTree`. The pinned numbers below were
 * captured directly from this Yoga build (3.2.1).
 */

let Yoga: Yoga;

beforeAll(async () => {
  Yoga = await loadYogaOnce();
});

/** Every leaf is 100×40 unless its own style overrides the dimension. */
const stubIntrinsic: LeafIntrinsic = () => ({ w: 100, h: 40 });

describe('resolveFlexTree', () => {
  it('lays out a stretched column: x=16, width=368, 16px gaps', () => {
    const tree: FlexNode = {
      style: {
        flexDirection: 'column',
        gap: 16,
        padding: 16,
        alignItems: 'stretch',
      },
      children: [{ dataId: 'a' }, { dataId: 'b' }, { dataId: 'c' }],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    // alignItems:stretch fills the cross axis: width = 400 − 2·16 = 368.
    expect(out.get('a')).toEqual({ x: 16, y: 16, width: 368, height: 40 });
    expect(out.get('b')).toEqual({ x: 16, y: 72, width: 368, height: 40 });
    expect(out.get('c')).toEqual({ x: 16, y: 128, width: 368, height: 40 });
  });

  it('lays out a space-between row: leaves at the ends, even spacing, last near frameW', () => {
    const tree: FlexNode = {
      style: { flexDirection: 'row', justifyContent: 'space-between' },
      children: [{ dataId: 'a' }, { dataId: 'b' }, { dataId: 'c' }],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    const a = out.get('a')!;
    const b = out.get('b')!;
    const c = out.get('c')!;

    // Left-to-right x order.
    expect(a.x).toBeLessThan(b.x);
    expect(b.x).toBeLessThan(c.x);
    // First flush left, last flush right (padding 0).
    expect(a.x).toBe(0);
    expect(c.x + c.width).toBe(400);
    // Even spacing between the three fixed-width leaves.
    const gap1 = b.x - (a.x + a.width);
    const gap2 = c.x - (b.x + b.width);
    expect(gap2).toBeCloseTo(gap1, 5);
  });

  it('accumulates parent offsets in a nested column[ leaf, row[leaf, leaf] ]', () => {
    const tree: FlexNode = {
      style: { flexDirection: 'column', gap: 16 },
      children: [
        { dataId: 'header' },
        {
          style: { flexDirection: 'row', gap: 8 },
          children: [{ dataId: 'card1' }, { dataId: 'card2' }],
        },
      ],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    const card1 = out.get('card1')!;
    const card2 = out.get('card2')!;

    // The two inner leaves share a y-band (row offset accumulated from the column).
    expect(card1.y).toBe(card2.y);
    // Below the header (header is 40 tall, +16 gap → row top at 56).
    expect(card1.y).toBe(56);
    // Increasing x within the row's region (absolute, not parent-relative).
    expect(card1.x).toBeLessThan(card2.x);
    expect(card1.x).toBe(0);
    expect(card2.x).toBe(108); // 100 (card1) + 8 (gap)
  });

  it('distributes available width between two flexGrow:1 leaves', () => {
    const tree: FlexNode = {
      style: { flexDirection: 'row' },
      children: [
        { dataId: 'a', style: { flexGrow: 1 } },
        { dataId: 'b', style: { flexGrow: 1 } },
      ],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    const a = out.get('a')!;
    const b = out.get('b')!;
    // Even split of the 400px row.
    expect(a.width).toBe(200);
    expect(b.width).toBe(200);
    expect(a.x).toBe(0);
    expect(b.x).toBe(200);
  });

  it('sizes a leaf from its intrinsic size (no explicit width/height on the wire)', () => {
    const intrinsic: LeafIntrinsic = () => ({ w: 250, h: 80 });
    const tree: FlexNode = {
      style: { flexDirection: 'row' },
      children: [{ dataId: 'a' }],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, intrinsic);

    const a = out.get('a')!;
    expect(a.width).toBe(250);
    expect(a.height).toBe(80);
  });

  it('reads per-id intrinsic sizes', () => {
    const intrinsic: LeafIntrinsic = (id) =>
      id === 'wide' ? { w: 200, h: 50 } : { w: 60, h: 30 };

    const tree: FlexNode = {
      style: { flexDirection: 'row', gap: 10 },
      children: [{ dataId: 'wide' }, { dataId: 'narrow' }],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, intrinsic);

    expect(out.get('wide')).toEqual({ x: 0, y: 0, width: 200, height: 50 });
    expect(out.get('narrow')).toEqual({ x: 210, y: 0, width: 60, height: 30 });
  });

  it('records a box for a container-element (dataId + children), wrapping its content', () => {
    // The card-background element IS a flex container holding its title + tag.
    // `flex-start` on the OUTER wrapper keeps the card from being stretched, so it
    // sizes to its content (Yoga would otherwise default-stretch a child container).
    const tree: FlexNode = {
      style: { flexDirection: 'column', padding: 16, alignItems: 'flex-start' },
      children: [
        {
          dataId: 'card', // ← element AND container
          style: { flexDirection: 'column', gap: 8, padding: 8 },
          children: [{ dataId: 'title' }, { dataId: 'tag' }],
        },
      ],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    const card = out.get('card')!;
    const title = out.get('title')!;
    const tag = out.get('tag')!;

    // The card element gets its OWN box, sized to wrap its content + its padding:
    // width = 100 (child) + 2·8 = 116; height = 40 + 8 (gap) + 40 + 2·8 = 104.
    expect(card).toEqual({ x: 16, y: 16, width: 116, height: 104 });
    // Children sit INSIDE the card (card.x/y 16 + card padding 8 = 24).
    expect(title).toEqual({ x: 24, y: 24, width: 100, height: 40 });
    expect(tag).toEqual({ x: 24, y: 72, width: 100, height: 40 }); // 24 + 40 + 8 gap

    // Insertion order is parent-before-children → the carousel stages the card bg
    // BEFORE its content, so it paints behind (correct z-order).
    const keys = [...out.keys()];
    expect(keys.indexOf('card')).toBeLessThan(keys.indexOf('title'));
    expect(keys.indexOf('card')).toBeLessThan(keys.indexOf('tag'));
  });

  it('flexBasis percent forms a 2-column grid in a flexWrap:wrap row', () => {
    const tree: FlexNode = {
      style: { flexDirection: 'row', flexWrap: 'wrap', gap: 0 },
      children: [
        { dataId: 'a', style: { flexBasis: '48%' } },
        { dataId: 'b', style: { flexBasis: '48%' } },
        { dataId: 'c', style: { flexBasis: '48%' } },
      ],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    // 48% of 400 = 192. Two fit per row (384 ≤ 400); the third wraps below.
    expect(out.get('a')).toEqual({ x: 0, y: 0, width: 192, height: 40 });
    expect(out.get('b')).toEqual({ x: 192, y: 0, width: 192, height: 40 });
    expect(out.get('c')).toEqual({ x: 0, y: 40, width: 192, height: 40 });
  });

  it('flexBasis px overrides the intrinsic main-axis size', () => {
    const tree: FlexNode = {
      style: { flexDirection: 'row', gap: 0 },
      children: [{ dataId: 'a', style: { flexBasis: '150' } }, { dataId: 'b' }],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    expect(out.get('a')!.width).toBe(150); // flexBasis px, not the intrinsic 100
    expect(out.get('b')!.width).toBe(100); // intrinsic
    expect(out.get('b')!.x).toBe(150);
  });

  it("treats flexBasis:'auto' as NO basis — leaves keep intrinsic size, no collapse", () => {
    // The model fills 'auto' (the CSS default) on every node; if that were read as
    // an explicit basis, each leaf would collapse to 0 on its main axis (a column's
    // title would overlap its subtitle, a row's items would vanish). It must size
    // from the intrinsic instead.
    const tree: FlexNode = {
      style: { flexDirection: 'column', gap: 4 },
      children: [
        { dataId: 'subtitle', style: { flexBasis: 'auto' } },
        { dataId: 'title', style: { flexBasis: 'auto' } },
      ],
    };

    const out = resolveFlexTree(Yoga, tree, 400, 600, stubIntrinsic);

    expect(out.get('subtitle')).toEqual({ x: 0, y: 0, width: 100, height: 40 });
    expect(out.get('title')).toEqual({ x: 0, y: 44, width: 100, height: 40 }); // 40 + gap 4 — stacked, not overlapping
  });

  it('never compresses a leaf below its intrinsic size — an overflowing row peeks instead of overlapping', () => {
    // 5 × 100 = 500 in a 300-wide frame, each flexShrink:1. Without the min-floor
    // Yoga would shrink them (toward overlap); the floor keeps them at 100 so the
    // row overflows the right edge — a scroll peek (validateLayout allows it).
    const tree: FlexNode = {
      style: { flexDirection: 'row', gap: 0 },
      children: Array.from({ length: 5 }, (_, i) => ({ dataId: `c${i}`, style: { flexShrink: 1 } })),
    };

    const out = resolveFlexTree(Yoga, tree, 300, 600, stubIntrinsic);

    for (let i = 0; i < 5; i++) {
      expect(out.get(`c${i}`)!.width).toBe(100); // never below content
      expect(out.get(`c${i}`)!.x).toBe(i * 100); // contiguous, overflowing past 300
    }
  });
});
