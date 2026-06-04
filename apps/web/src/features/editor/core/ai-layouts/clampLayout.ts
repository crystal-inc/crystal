import type { LayoutTreeNode } from '@repo/ai/experiments/alt-layouts';

export interface ClampBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Clamp a single box to fit inside [0,frameW]×[0,frameH]: shrink to the frame
 *  if larger, then shift its top-left so the box sits fully inside. */
export function clampBoxToFrame(box: ClampBox, frameW: number, frameH: number): ClampBox {
  const width = Math.min(box.width, frameW);
  const height = Math.min(box.height, frameH);
  const x = Math.max(0, Math.min(box.x, frameW - width));
  const y = Math.max(0, Math.min(box.y, frameH - height));
  return { x, y, width, height };
}

/** Clamp every box in a resolved layout into the frame. Idempotent for boxes
 *  already inside. Returns a NEW map (does not mutate the input). */
export function clampLayoutToFrame(
  bounds: ReadonlyMap<string, ClampBox>,
  frameW: number,
  frameH: number,
): Map<string, ClampBox> {
  const out = new Map<string, ClampBox>();
  for (const [id, b] of bounds) out.set(id, clampBoxToFrame(b, frameW, frameH));
  return out;
}

/**
 * Collect the REAL leaf ids that sit anywhere under a `free` container in the
 * tree. These are the ids the resolver may have placed out-of-bounds / overlapping
 * on purpose, so the carousel passes them to `validateLayout` as `freeIds` —
 * the overlap check then skips any pair involving a free-positioned id.
 *
 * A `free` node's children are `FreeChild = LayoutTreeNode & { gx, gy }`, so a
 * free child can itself be a stack/grid containing leaves — once inside a free
 * subtree, EVERY descendant leaf is "free" for overlap purposes.
 */
export function collectFreeLeafIds(tree: LayoutTreeNode): Set<string> {
  const out = new Set<string>();

  // Walk the whole subtree once a `free` node is reached, collecting every leaf id.
  const collectAllLeaves = (node: LayoutTreeNode): void => {
    if (node.kind === 'leaf') {
      out.add(node.id);
      return;
    }
    if (node.kind === 'free') {
      for (const child of node.children) collectAllLeaves(child);
      return;
    }
    for (const child of node.children) collectAllLeaves(child);
  };

  const walk = (node: LayoutTreeNode): void => {
    if (node.kind === 'free') {
      for (const child of node.children) collectAllLeaves(child);
      return;
    }
    if (node.kind === 'leaf') return;
    for (const child of node.children) walk(child);
  };

  walk(tree);
  return out;
}
