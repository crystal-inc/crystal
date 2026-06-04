import { describe, it, expect } from 'vitest';
import type { LayoutTreeNode } from '@repo/ai/experiments/alt-layouts';
import {
  clampBoxToFrame,
  clampLayoutToFrame,
  collectFreeLeafIds,
  type ClampBox,
} from '@/features/editor/core/ai-layouts/clampLayout';
import { validateLayout, type LayoutBox } from '@/features/editor/core/ai-layouts/validateLayout';

const leaf = (id: string): LayoutTreeNode => ({ kind: 'leaf', id, size: 'hug' });

const box = (x: number, y: number, width: number, height: number): ClampBox => ({ x, y, width, height });

describe('clampBoxToFrame', () => {
  it('leaves an in-bounds box unchanged (idempotent)', () => {
    const b = box(10, 20, 50, 30);
    const clamped = clampBoxToFrame(b, 200, 200);
    expect(clamped).toEqual({ x: 10, y: 20, width: 50, height: 30 });
    // idempotent: clamping again yields the same box
    expect(clampBoxToFrame(clamped, 200, 200)).toEqual(clamped);
  });

  it('shifts a box overflowing the right/bottom edge inward at the same size', () => {
    // right edge: x + width = 180 + 50 = 230 > 200 → shift x to 150
    // bottom edge: y + height = 190 + 30 = 220 > 200 → shift y to 170
    const clamped = clampBoxToFrame(box(180, 190, 50, 30), 200, 200);
    expect(clamped).toEqual({ x: 150, y: 170, width: 50, height: 30 });
  });

  it('shifts a box with negative x/y to 0', () => {
    const clamped = clampBoxToFrame(box(-30, -10, 50, 30), 200, 200);
    expect(clamped).toEqual({ x: 0, y: 0, width: 50, height: 30 });
  });

  it('shrinks a box larger than the frame to the frame size positioned at 0,0', () => {
    const clamped = clampBoxToFrame(box(10, 10, 300, 400), 200, 200);
    expect(clamped).toEqual({ x: 0, y: 0, width: 200, height: 200 });
  });
});

describe('clampLayoutToFrame', () => {
  it('clamps every entry and does not mutate the input map or its box objects', () => {
    const inA = box(180, 190, 50, 30); // overflows right + bottom
    const inB = box(10, 20, 50, 30); // in bounds
    const input = new Map<string, ClampBox>([
      ['a', inA],
      ['b', inB],
    ]);

    const out = clampLayoutToFrame(input, 200, 200);

    // a NEW map is returned
    expect(out).not.toBe(input);
    // every entry clamped
    expect(out.get('a')).toEqual({ x: 150, y: 170, width: 50, height: 30 });
    expect(out.get('b')).toEqual({ x: 10, y: 20, width: 50, height: 30 });

    // input map + its box objects are untouched
    expect(input.get('a')).toBe(inA);
    expect(input.get('b')).toBe(inB);
    expect(inA).toEqual({ x: 180, y: 190, width: 50, height: 30 });
    expect(inB).toEqual({ x: 10, y: 20, width: 50, height: 30 });
  });

  it('produces a layout the validator reports as having NO out-of-bounds error', () => {
    const expectedIds = new Set(['oob-right', 'oob-neg', 'too-big']);
    const input = new Map<string, ClampBox>([
      ['oob-right', box(250, 0, 60, 40)], // escapes the right edge
      ['oob-neg', box(-20, -40, 30, 30)], // negative origin
      ['too-big', box(0, 0, 500, 500)], // larger than the frame
    ]);

    const clamped = clampLayoutToFrame(input, 200, 200);
    const result = validateLayout(clamped as ReadonlyMap<string, LayoutBox>, expectedIds, 200, 200);

    expect(result.errors.some((e) => e.kind === 'out-of-bounds')).toBe(false);
  });
});

describe('collectFreeLeafIds', () => {
  it('returns an empty set for a pure flow tree (no free node)', () => {
    const tree: LayoutTreeNode = {
      kind: 'stack',
      direction: 'col',
      gap: 'md',
      padding: 'none',
      align: 'start',
      justify: 'start',
      wrap: false,
      children: [leaf('a'), leaf('b')],
    };
    expect(collectFreeLeafIds(tree)).toEqual(new Set());
  });

  it('collects direct leaf children of a free node', () => {
    const tree: LayoutTreeNode = {
      kind: 'free',
      children: [
        { ...leaf('bg'), gx: 0, gy: 0 },
        { ...leaf('badge'), gx: 80, gy: 5 },
      ],
    };
    expect(collectFreeLeafIds(tree)).toEqual(new Set(['bg', 'badge']));
  });

  it('collects ALL descendant leaves once inside a free subtree (nested stack)', () => {
    const tree: LayoutTreeNode = {
      kind: 'free',
      children: [
        { ...leaf('bg'), gx: 0, gy: 0 },
        {
          kind: 'stack',
          direction: 'row',
          gap: 'sm',
          padding: 'none',
          align: 'start',
          justify: 'start',
          wrap: false,
          children: [leaf('x'), leaf('y')],
          gx: 50,
          gy: 50,
        },
      ],
    };
    expect(collectFreeLeafIds(tree)).toEqual(new Set(['bg', 'x', 'y']));
  });

  it('collects only the leaves under a free node nested in a flow tree, not the flow siblings', () => {
    const tree: LayoutTreeNode = {
      kind: 'stack',
      direction: 'col',
      gap: 'md',
      padding: 'none',
      align: 'start',
      justify: 'start',
      wrap: false,
      children: [
        leaf('flow-1'),
        {
          kind: 'free',
          children: [
            { ...leaf('free-a'), gx: 0, gy: 0 },
            { ...leaf('free-b'), gx: 60, gy: 20 },
          ],
        },
        leaf('flow-2'),
      ],
    };
    expect(collectFreeLeafIds(tree)).toEqual(new Set(['free-a', 'free-b']));
  });
});
