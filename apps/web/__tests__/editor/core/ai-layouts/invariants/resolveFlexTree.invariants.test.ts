import { beforeAll } from 'vitest';
import { it } from '@fast-check/vitest';
import type { Yoga } from 'yoga-layout/load';
import {
  loadYogaOnce,
  resolveFlexTree,
  type FlexBox,
  type LeafIntrinsic,
} from '@/features/editor/core/ai-layouts/resolveFlexTree';
import {
  FRAME_H,
  FRAME_W,
  STUB_LEAF,
  collectLeafIds,
  flexTreeArb,
  relabelLeafIds,
} from './_flexArbitraries';

let Yoga: Yoga;

beforeAll(async () => {
  Yoga = await loadYogaOnce();
});

const EPSILON = 0.5;

const intrinsic: LeafIntrinsic = () => ({ w: STUB_LEAF.w, h: STUB_LEAF.h });

/** Positive-area intersection of two boxes (0 means no overlap / touching). */
function overlapArea(a: FlexBox, b: FlexBox): number {
  const xOverlap = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  );
  const yOverlap = Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  );
  return xOverlap * yOverlap;
}

it.prop([flexTreeArb], { numRuns: 300 })(
  'fitting flex content: every leaf box is in-bounds and no two leaves overlap',
  (rawTree) => {
    const tree = relabelLeafIds(rawTree);
    const ids = collectLeafIds(tree);
    const out = resolveFlexTree(Yoga, tree, FRAME_W, FRAME_H, intrinsic);

    // Bijection: every leaf id got a box, nothing extra.
    if (out.size !== ids.length) return false;
    for (const id of ids) {
      if (!out.has(id)) return false;
    }

    const boxes = ids.map((id) => out.get(id)!);

    // In-bounds: each box sits within [0, frame] with a small epsilon.
    for (const box of boxes) {
      if (box.x < -EPSILON) return false;
      if (box.y < -EPSILON) return false;
      if (box.x + box.width > FRAME_W + EPSILON) return false;
      if (box.y + box.height > FRAME_H + EPSILON) return false;
    }

    // No overlap: pairwise positive-area intersection is 0 (epsilon tolerance).
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (overlapArea(boxes[i], boxes[j]) > EPSILON) return false;
      }
    }

    return true;
  },
);

it.prop([flexTreeArb], { numRuns: 100 })(
  'resolveFlexTree never throws and keys output by leaf dataId',
  (rawTree) => {
    const tree = relabelLeafIds(rawTree);
    const ids = new Set(collectLeafIds(tree));
    const out = resolveFlexTree(Yoga, tree, FRAME_W, FRAME_H, intrinsic);
    for (const key of out.keys()) {
      if (!ids.has(key)) return false;
    }
    return true;
  },
);
