import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { resolveLayoutTree } from '@/features/editor/core/ai-layouts/resolveLayoutTree';
import {
  flowTreeArb,
  freeTreeArb,
  relabelLeafIds,
  collectLeafIds,
  STUB_LEAF,
  FRAME_W,
  FRAME_H,
} from './_arbitraries';

const EPS = 0.01;
const stubIntrinsic = () => ({ w: STUB_LEAF.w, h: STUB_LEAF.h });

function positiveAreaOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): number {
  // Shrink by a tiny epsilon so shared edges (gap-0 touching) don't count.
  const overlapX = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) - EPS);
  const overlapY = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) - EPS);
  return overlapX * overlapY;
}

it.prop([flowTreeArb], { numRuns: 500 })(
  'every resolved leaf box is in-bounds and no two leaf boxes overlap',
  (rawTree) => {
    const tree = relabelLeafIds(rawTree);
    const ids = collectLeafIds(tree);

    const out = resolveLayoutTree(tree, FRAME_W, FRAME_H, stubIntrinsic);

    // Every leaf produced a box.
    for (const id of ids) {
      expect(out.has(id)).toBe(true);
    }

    const boxes = ids.map((id) => out.get(id)!);

    // (a) in-bounds — flow content with tiny leaves fits the large fixed frame.
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(-EPS);
      expect(box.y).toBeGreaterThanOrEqual(-EPS);
      expect(box.x + box.width).toBeLessThanOrEqual(FRAME_W + EPS);
      expect(box.y + box.height).toBeLessThanOrEqual(FRAME_H + EPS);
      expect(box.width).toBeGreaterThanOrEqual(-EPS);
      expect(box.height).toBeGreaterThanOrEqual(-EPS);
    }

    // (b) no two leaf boxes overlap (positive-area intersection === 0).
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        expect(positiveAreaOverlap(boxes[i], boxes[j])).toBe(0);
      }
    }
  },
);

// Weaker property for trees that MAY contain `free`. `free` deliberately allows
// overlap + out-of-bounds children, so the strict property above can't hold;
// here we only assert the resolver is total — every leaf gets a finite box and
// nothing throws.
it.prop([freeTreeArb], { numRuns: 500 })(
  'a tree containing free produces a finite box for every leaf and never throws',
  (rawTree) => {
    const tree = relabelLeafIds(rawTree);
    const ids = collectLeafIds(tree);

    const out = resolveLayoutTree(tree, FRAME_W, FRAME_H, stubIntrinsic);

    for (const id of ids) {
      expect(out.has(id)).toBe(true);
      const box = out.get(id)!;
      expect(Number.isFinite(box.x)).toBe(true);
      expect(Number.isFinite(box.y)).toBe(true);
      expect(Number.isFinite(box.width)).toBe(true);
      expect(Number.isFinite(box.height)).toBe(true);
    }
  },
);
