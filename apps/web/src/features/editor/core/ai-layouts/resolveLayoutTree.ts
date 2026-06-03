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

/** Normalize a node for layout: grids become nested stacks; everything else is unchanged. */
function normalize(node: LayoutTreeNode): StackNode | LeafNode {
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
function childSizing(child: StackNode | LeafNode, parent: StackNode, fixed: boolean): LayoutChildConfig {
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
 * containers run a hug-sized auto-layout pass over their children's measures.
 */
function measure(node: StackNode | LeafNode, getLeafIntrinsic: GetLeafIntrinsic): { w: number; h: number } {
  if (node.kind === 'leaf') {
    return getLeafIntrinsic(node.id, node.size);
  }

  const config = stackConfig(node, /* fixed */ false);
  const childInputs: LayoutChildInput[] = node.children.map((rawChild, i) => {
    const child = normalize(rawChild);
    const m = measure(child, getLeafIntrinsic);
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
  node: StackNode | LeafNode,
  x: number,
  y: number,
  w: number,
  h: number,
  out: Map<string, Box>,
  getLeafIntrinsic: GetLeafIntrinsic,
): void {
  if (node.kind === 'leaf') {
    out.set(node.id, { x, y, width: w, height: h });
    return;
  }

  const children = node.children.map(normalize);
  const config = stackConfig(node, /* fixed */ true);
  const childInputs: LayoutChildInput[] = children.map((child, i) => {
    const m = measure(child, getLeafIntrinsic);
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
    place(child, x + r.x, y + r.y, r.width, r.height, out, getLeafIntrinsic);
  });
}

/**
 * Resolve an AI layout TREE into concrete, overlap-free, frame-local pixel
 * boxes keyed by each leaf's REAL node id. Positioning is delegated entirely to
 * the engine's pure flex pass (`resolveAutoLayout`), so overlaps are impossible
 * by construction for flow layouts.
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
  place(normalize(tree), 0, 0, frameW, frameH, out, getLeafIntrinsic);
  return out;
}
