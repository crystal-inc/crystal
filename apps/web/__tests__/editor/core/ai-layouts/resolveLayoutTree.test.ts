import { describe, it, expect } from 'vitest';
import type { LayoutTreeNode } from '@repo/ai/experiments/alt-layouts';
import { resolveLayoutTree } from '@/features/editor/core/ai-layouts/resolveLayoutTree';

/** Hermetic stub: every leaf is 100×40 regardless of id/size. */
const stubIntrinsic = () => ({ w: 100, h: 40 });

const leaf = (id: string, size: 'hug' | 'fill' | 'fixed' = 'fixed'): LayoutTreeNode => ({
  kind: 'leaf',
  id,
  size,
});

describe('resolveLayoutTree', () => {
  it('places a column stack of 3 leaves with padding, gap, and cross-stretch', () => {
    const tree: LayoutTreeNode = {
      kind: 'stack',
      direction: 'col',
      gap: 'md', // 16
      padding: 'lg', // 24
      align: 'stretch',
      justify: 'start',
      wrap: false,
      children: [leaf('a'), leaf('b'), leaf('c')],
    };

    const out = resolveLayoutTree(tree, 400, 600, stubIntrinsic);

    // Pinned against the real engine flex pass (verified empirically).
    expect(out.get('a')).toEqual({ x: 24, y: 24, width: 352, height: 40 });
    expect(out.get('b')).toEqual({ x: 24, y: 80, width: 352, height: 40 });
    expect(out.get('c')).toEqual({ x: 24, y: 136, width: 352, height: 40 });
  });

  it('places a row stack of 2 leaves side-by-side with an equal gap', () => {
    const tree: LayoutTreeNode = {
      kind: 'stack',
      direction: 'row',
      gap: 'sm', // 8
      padding: 'none', // 0
      align: 'start',
      justify: 'start',
      wrap: false,
      children: [leaf('a'), leaf('b')],
    };

    const out = resolveLayoutTree(tree, 400, 200, stubIntrinsic);

    const a = out.get('a')!;
    const b = out.get('b')!;
    // Same y band (align start at top), increasing x, exactly one gap (8) between.
    expect(a.y).toBe(0);
    expect(b.y).toBe(0);
    expect(a.x).toBe(0);
    expect(b.x).toBe(a.x + a.width + 8);
    expect(a).toEqual({ x: 0, y: 0, width: 100, height: 40 });
    expect(b).toEqual({ x: 108, y: 0, width: 100, height: 40 });
  });

  it('positions a nested row inside a column as one block, with its leaves side-by-side', () => {
    const tree: LayoutTreeNode = {
      kind: 'stack',
      direction: 'col',
      gap: 'md', // 16
      padding: 'none',
      align: 'start',
      justify: 'start',
      wrap: false,
      children: [
        leaf('top'),
        {
          kind: 'stack',
          direction: 'row',
          gap: 'sm', // 8
          padding: 'none',
          align: 'start',
          justify: 'start',
          wrap: false,
          children: [leaf('innerL'), leaf('innerR')],
        },
      ],
    };

    const out = resolveLayoutTree(tree, 400, 400, stubIntrinsic);

    const top = out.get('top')!;
    const l = out.get('innerL')!;
    const r = out.get('innerR')!;

    // The inner row sits below `top` (separated by the column gap of 16).
    expect(top).toEqual({ x: 0, y: 0, width: 100, height: 40 });
    // Both inner leaves share a y band (the row's region) and run left→right.
    expect(l.y).toBe(r.y);
    expect(l.y).toBe(top.y + top.height + 16); // 56
    expect(r.x).toBe(l.x + l.width + 8);
    expect(l.x).toBe(0);
    // The inner leaves are positioned in absolute (frame-local) coordinates.
    expect(l).toEqual({ x: 0, y: 56, width: 100, height: 40 });
    expect(r).toEqual({ x: 108, y: 56, width: 100, height: 40 });
  });

  it('lays out a 2-column grid of 4 leaves as 2 rows × 2 cols with no overlap, all in-bounds', () => {
    const tree: LayoutTreeNode = {
      kind: 'grid',
      columns: 2,
      gap: 'md', // 16
      children: [leaf('g0'), leaf('g1'), leaf('g2'), leaf('g3')],
    };

    const frameW = 400;
    const frameH = 400;
    const out = resolveLayoutTree(tree, frameW, frameH, stubIntrinsic);

    const boxes = ['g0', 'g1', 'g2', 'g3'].map((id) => out.get(id)!);
    for (const b of boxes) {
      expect(b).toBeDefined();
      // in-bounds
      expect(b.x).toBeGreaterThanOrEqual(-0.001);
      expect(b.y).toBeGreaterThanOrEqual(-0.001);
      expect(b.x + b.width).toBeLessThanOrEqual(frameW + 0.001);
      expect(b.y + b.height).toBeLessThanOrEqual(frameH + 0.001);
    }

    // no two boxes overlap (positive-area intersection === 0)
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const c = boxes[j];
        const overlapX = Math.max(0, Math.min(a.x + a.width, c.x + c.width) - Math.max(a.x, c.x));
        const overlapY = Math.max(0, Math.min(a.y + a.height, c.y + c.height) - Math.max(a.y, c.y));
        expect(overlapX * overlapY).toBe(0);
      }
    }

    // 2 rows × 2 cols → two distinct y bands, two distinct x columns.
    const ys = new Set(boxes.map((b) => b.y));
    const xs = new Set(boxes.map((b) => b.x));
    expect(ys.size).toBe(2);
    expect(xs.size).toBe(2);
  });

  it('places a single leaf at the full frame box', () => {
    const out = resolveLayoutTree(leaf('only'), 320, 200, stubIntrinsic);
    expect(out.get('only')).toEqual({ x: 0, y: 0, width: 320, height: 200 });
  });

  describe('free (absolute escape-hatch)', () => {
    const freeChild = (id: string, gx: number, gy: number): LayoutTreeNode & { gx: number; gy: number } => ({
      ...leaf(id),
      gx,
      gy,
    });

    it('positions root free children at their gx/gy percentage of the frame', () => {
      const tree: LayoutTreeNode = {
        kind: 'free',
        children: [freeChild('a', 10, 10), freeChild('b', 50, 40)],
      };

      // 400×600 frame. a: gx10,gy10 → x=40,y=60. b: gx50,gy40 → x=200,y=240.
      // Size comes from the 100×40 stub intrinsic.
      const out = resolveLayoutTree(tree, 400, 600, stubIntrinsic);

      expect(out.get('a')).toEqual({ x: 40, y: 60, width: 100, height: 40 });
      expect(out.get('b')).toEqual({ x: 200, y: 240, width: 100, height: 40 });
    });

    it('permits free children to overlap (does not relocate or throw)', () => {
      // Both children anchored near the same spot so their 100×40 boxes overlap.
      const tree: LayoutTreeNode = {
        kind: 'free',
        children: [freeChild('a', 10, 10), freeChild('b', 12, 12)],
      };

      const out = resolveLayoutTree(tree, 400, 600, stubIntrinsic);

      const a = out.get('a')!;
      const b = out.get('b')!;
      expect(a).toBeDefined();
      expect(b).toBeDefined();

      // Boxes land exactly at their requested percentages — NOT relocated apart.
      expect(a).toEqual({ x: 40, y: 60, width: 100, height: 40 });
      expect(b).toEqual({ x: 48, y: 72, width: 100, height: 40 });

      // And they DO overlap (positive-area intersection > 0) — the resolver
      // permits it, which is the whole point of `free`.
      const overlapX = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
      const overlapY = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
      expect(overlapX * overlapY).toBeGreaterThan(0);
    });

    it('resolves a free node nested inside a stack', () => {
      const tree: LayoutTreeNode = {
        kind: 'stack',
        direction: 'col',
        gap: 'none',
        padding: 'none',
        align: 'start',
        justify: 'start',
        wrap: false,
        children: [
          leaf('header'),
          {
            kind: 'free',
            children: [freeChild('badge', 50, 50)],
          },
        ],
      };

      const out = resolveLayoutTree(tree, 400, 600, stubIntrinsic);

      // The stack places `header` first; the free block follows, and positions
      // its single child within. Both produce boxes and nothing throws.
      const header = out.get('header')!;
      const badge = out.get('badge')!;
      expect(header).toEqual({ x: 0, y: 0, width: 100, height: 40 });
      expect(badge).toBeDefined();
      expect(badge.width).toBe(100);
      expect(badge.height).toBe(40);
    });
  });
});
