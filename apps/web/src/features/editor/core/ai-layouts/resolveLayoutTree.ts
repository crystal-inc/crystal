import { resolveAutoLayout } from '@repo/engine/layout';
import type { LayoutConfig, LayoutChildConfig, LayoutChildInput } from '@repo/engine/layout';
import type { TransformComponent } from '@repo/engine/nodes';
import type { LayoutTreeNode, SpaceToken, LeafSize } from '@repo/ai/experiments/alt-layouts';

/** A resolved, frame-local pixel box. Matches the engine's `LayoutResult`. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Stack node after grid normalization (grids are rewritten to nested stacks). */
type StackNode = Extract<LayoutTreeNode, { kind: 'stack' }>;
type LeafNode = Extract<LayoutTreeNode, { kind: 'leaf' }>;
type FreeNode = Extract<LayoutTreeNode, { kind: 'free' }>;

/** A node ready for layout: grids are rewritten to stacks; free + leaf pass through. */
type NormalizedNode = StackNode | LeafNode | FreeNode;

/** Spacing token → px on the 8pt scale. */
const SPACE: Record<SpaceToken, number> = {
  none: 0,
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
};

const PRIMARY_ALIGN: Record<StackNode['justify'], LayoutConfig['primaryAxisAlign']> = {
  start: 'min',
  center: 'center',
  end: 'max',
  between: 'space-between',
};

// The engine's cross axis has no 'stretch'; stretch is expressed by mapping the
// cross alignment to 'min' AND giving children `sizingAlongCross: 'fill'`.
const CROSS_ALIGN: Record<StackNode['align'], LayoutConfig['crossAxisAlign']> = {
  start: 'min',
  center: 'center',
  end: 'max',
  stretch: 'min',
};

/** Pixel size injected per leaf — keeps the resolver pure and stub-testable. */
type GetLeafIntrinsic = (id: string, size: LeafSize) => { w: number; h: number };

const ZERO_TRANSFORM: TransformComponent = { x: 0, y: 0, width: 0, height: 0, rotation: 0 };

/**
 * Rewrite a 1-D `grid` into nested 1-D stacks so the whole tree can be resolved
 * by the engine's flex pass (which is 1-D only). A grid of N children with
 * `columns` cols becomes a vertical column-stack of horizontal row-stacks, each
 * row holding up to `columns` children. Both gaps use the grid's gap.
 */
function gridToStacks(node: Extract<LayoutTreeNode, { kind: 'grid' }>): StackNode {
  const cols = Math.max(1, Math.floor(node.columns));
  const rows: LayoutTreeNode[][] = [];
  for (let i = 0; i < node.children.length; i += cols) {
    rows.push(node.children.slice(i, i + cols));
  }

  const rowStacks: StackNode[] = rows.map((rowChildren) => ({
    kind: 'stack',
    direction: 'row',
    gap: node.gap,
    padding: 'none',
    align: 'start',
    justify: 'start',
    wrap: false,
    children: rowChildren,
  }));

  return {
    kind: 'stack',
    direction: 'col',
    gap: node.gap,
    padding: 'none',
    align: 'start',
    justify: 'start',
    wrap: false,
    children: rowStacks,
  };
}

/**
 * Normalize a node for layout: grids become nested stacks; free, stack, and
 * leaf nodes pass through unchanged. `free` is NEVER rewritten to stacks — its
 * children are absolutely positioned by percentage and may overlap.
 */
function normalize(node: LayoutTreeNode): NormalizedNode {
  if (node.kind === 'grid') return gridToStacks(node);
  return node;
}

/**
 * Build the engine `LayoutConfig` for a stack.
 * @param fixed when true (the PLACE pass), the container is fixed-size; when
 *   false (the MEASURE pass), both axes hug to fit content.
 */
function stackConfig(node: StackNode, fixed: boolean): LayoutConfig {
  const pad = SPACE[node.padding];
  return {
    mode: node.direction === 'row' ? 'horizontal' : 'vertical',
    primaryAxisAlign: PRIMARY_ALIGN[node.justify],
    crossAxisAlign: CROSS_ALIGN[node.align],
    paddingTop: pad,
    paddingRight: pad,
    paddingBottom: pad,
    paddingLeft: pad,
    gap: SPACE[node.gap],
    itemReverseZIndex: false,
    widthSizing: fixed ? 'fixed' : 'hug',
    heightSizing: fixed ? 'fixed' : 'hug',
  };
}

/**
 * Per-child sizing for a child of `parent`.
 *
 * `fill` along the cross axis only makes sense when there's parent free space —
 * i.e. in the PLACE pass against a fixed box. In the MEASURE pass (`!fixed`),
 * `fill` is meaningless and, worse, the engine DISABLES hug on an axis that has
 * any fill child (FILL needs free space, which a hugging frame has none of) —
 * collapsing that axis to the 0-size measure frame. So during MEASURE we force
 * every axis to 'fixed' and measure true intrinsic content; FILL is applied
 * only in PLACE.
 */
function childSizing(child: NormalizedNode, parent: StackNode, fixed: boolean): LayoutChildConfig {
  if (!fixed) {
    return { sizingAlongPrimary: 'fixed', sizingAlongCross: 'fixed', isAbsolute: false };
  }
  const stretch = parent.align === 'stretch';
  const leafFill = child.kind === 'leaf' && child.size === 'fill';
  return {
    sizingAlongPrimary: leafFill ? 'fill' : 'fixed',
    sizingAlongCross: stretch || leafFill ? 'fill' : 'fixed',
    isAbsolute: false,
  };
}

/**
 * Bottom-up intrinsic size of a node. Leaves come from `getLeafIntrinsic`;
 * stack containers run a hug-sized auto-layout pass over their children's
 * measures; a `free` container reports its content extent measured FROM THE
 * FRAME ORIGIN (so its top-left corner anchors at the block's placed position).
 *
 * `frameW`/`frameH` are the FRAME dimensions — the fixed reference a free
 * child's `gx`/`gy` percentages resolve against, independent of nesting depth.
 */
function measure(
  node: NormalizedNode,
  frameW: number,
  frameH: number,
  getLeafIntrinsic: GetLeafIntrinsic,
): { w: number; h: number } {
  if (node.kind === 'leaf') {
    return getLeafIntrinsic(node.id, node.size);
  }

  if (node.kind === 'free') {
    // Content extent from the frame origin: a child at (gx,gy) with size (w,h)
    // reaches (gx/100*frameW + w, gy/100*frameH + h). The implied bbox top-left
    // is the origin (0,0), so placement anchors children at absolute
    // gx/100*frameW (see `place`). Zero children → zero size.
    let w = 0;
    let h = 0;
    for (const rawChild of node.children) {
      const child = normalize(rawChild);
      const m = measure(child, frameW, frameH, getLeafIntrinsic);
      w = Math.max(w, (rawChild.gx / 100) * frameW + m.w);
      h = Math.max(h, (rawChild.gy / 100) * frameH + m.h);
    }
    return { w, h };
  }

  const config = stackConfig(node, /* fixed */ false);
  const childInputs: LayoutChildInput[] = node.children.map((rawChild, i) => {
    const child = normalize(rawChild);
    const m = measure(child, frameW, frameH, getLeafIntrinsic);
    return {
      id: `c${i}`,
      transform: { ...ZERO_TRANSFORM, width: m.w, height: m.h },
      layoutChild: childSizing(child, node, /* fixed */ false),
    };
  });

  const { frameSize } = resolveAutoLayout(ZERO_TRANSFORM, config, childInputs);
  return { w: frameSize.width, h: frameSize.height };
}

/**
 * Top-down placement. Writes REAL leaf ids into `out` at their absolute
 * (frame-local) boxes; containers are keyed internally by synthetic `c${i}`
 * ids and never written to `out`.
 */
function place(
  node: NormalizedNode,
  x: number,
  y: number,
  w: number,
  h: number,
  out: Map<string, Box>,
  frameW: number,
  frameH: number,
  getLeafIntrinsic: GetLeafIntrinsic,
): void {
  if (node.kind === 'leaf') {
    out.set(node.id, { x, y, width: w, height: h });
    return;
  }

  if (node.kind === 'free') {
    // Each child is anchored at its gx/gy percentage of the FRAME, offset by the
    // block's placed top-left (x,y). The block's measure is origin-anchored
    // (see `measure`), so the bbox top-left is (0,0) — no further min subtraction.
    // Children keep their intrinsic size and MAY overlap / exceed the box: that
    // is `free`'s purpose. Array order → insertion order in `out` = paint order.
    for (const rawChild of node.children) {
      const child = normalize(rawChild);
      const m = measure(child, frameW, frameH, getLeafIntrinsic);
      const cx = x + (rawChild.gx / 100) * frameW;
      const cy = y + (rawChild.gy / 100) * frameH;
      place(child, cx, cy, m.w, m.h, out, frameW, frameH, getLeafIntrinsic);
    }
    return;
  }

  const children = node.children.map(normalize);
  const config = stackConfig(node, /* fixed */ true);
  const childInputs: LayoutChildInput[] = children.map((child, i) => {
    const m = measure(child, frameW, frameH, getLeafIntrinsic);
    return {
      id: `c${i}`,
      transform: { ...ZERO_TRANSFORM, width: m.w, height: m.h },
      layoutChild: childSizing(child, node, /* fixed */ true),
    };
  });

  const frameTransform: TransformComponent = { ...ZERO_TRANSFORM, width: w, height: h };
  const { children: resolved } = resolveAutoLayout(frameTransform, config, childInputs);

  children.forEach((child, i) => {
    const r = resolved.get(`c${i}`);
    if (!r) return;
    place(child, x + r.x, y + r.y, r.width, r.height, out, frameW, frameH, getLeafIntrinsic);
  });
}

/**
 * Resolve an AI layout TREE into concrete, frame-local pixel boxes keyed by each
 * leaf's REAL node id. FLOW positioning (stack/grid) is delegated entirely to
 * the engine's pure flex pass (`resolveAutoLayout`), so overlaps are impossible
 * by construction for flow subtrees.
 *
 * `free` containers are the escape-hatch: their children are absolutely
 * positioned by `gx`/`gy` percentages of the frame and keep their intrinsic
 * size, so they MAY overlap or exceed the frame — that is `free`'s purpose
 * (badges-on-cards, layered/asymmetric designs flow can't express). The
 * Layer-0 frame-bounds validator handles out-of-bounds free children; the
 * resolver does NOT guarantee no-overlap / in-bounds for free subtrees.
 *
 * @param getLeafIntrinsic injected leaf measurer (graph-backed in production via
 *   `makeLeafIntrinsic`; a stub in tests).
 */
export function resolveLayoutTree(
  tree: LayoutTreeNode,
  frameW: number,
  frameH: number,
  getLeafIntrinsic: GetLeafIntrinsic,
): Map<string, Box> {
  const out = new Map<string, Box>();
  place(normalize(tree), 0, 0, frameW, frameH, out, frameW, frameH, getLeafIntrinsic);
  return out;
}
