import {
  loadYoga,
  Align,
  Direction,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  Wrap,
  type Node as YogaNode,
  type Yoga,
} from 'yoga-layout/load';
import type { FlexNode, FlexStyle } from '@repo/ai/experiments/alt-layouts';

/** Re-exported so the carousel can type its loaded-Yoga state against the SAME
 *  handle this resolver consumes, without a second `yoga-layout/load` import. */
export type { Yoga };

/**
 * The NEW AI-layout resolver: a CSS-flexbox element tree → pixel boxes, computed
 * by Yoga (the flexbox engine behind React-Native / iOS). It replaces the
 * hand-rolled `resolveLayoutTree`: Yoga handles flex / gap / wrap / nesting /
 * z-order natively, so the bugs we hand-rolled (free-positioning, z-order drift)
 * disappear.
 *
 * The model emits this tree in REAL CSS-flex vocabulary; we take ONLY geometry
 * from Yoga's output and apply it to clones of the real nodes (colors / text are
 * preserved from the real nodes, never read from the AI).
 *
 * Yoga has no text measurement, so each leaf's intrinsic size is supplied by the
 * caller (`getLeafIntrinsic`, from the real block incl. text re-measure).
 *
 * The element-tree wire types (`FlexNode` / `FlexStyle`) are the single source of
 * truth on the `@repo/ai` contract — imported above, never redefined here.
 */

export interface FlexBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LeafIntrinsic = (dataId: string) => { w: number; h: number };

/** A node is a flex CONTAINER when it has children to lay out. `dataId` and
 *  `children` compose, so a node may be BOTH an element (dataId) and a container
 *  (children) — an element that visually wraps its content (a card bg). An empty
 *  `children: []` is not a container (sizes from its own intrinsic like a leaf). */
function isContainer(node: FlexNode): node is FlexNode & { children: FlexNode[] } {
  return Array.isArray(node.children) && node.children.length > 0;
}

// ---------------------------------------------------------------------------
// Async init (WASM compile). Memoized so callers init Yoga exactly once.
// ---------------------------------------------------------------------------

let yogaPromise: Promise<Yoga> | null = null;

/**
 * Load (and cache) the Yoga WASM module. The promise is memoized so concurrent
 * and repeat callers share one in-flight compile.
 */
export function loadYogaOnce(): Promise<Yoga> {
  yogaPromise ??= loadYoga();
  return yogaPromise;
}

// ---------------------------------------------------------------------------
// CSS string → Yoga enum maps (whitelist; unknown values are ignored).
// ---------------------------------------------------------------------------

const FLEX_DIRECTION: Record<NonNullable<FlexStyle['flexDirection']>, FlexDirection> = {
  row: FlexDirection.Row,
  column: FlexDirection.Column,
};

const FLEX_WRAP: Record<NonNullable<FlexStyle['flexWrap']>, Wrap> = {
  nowrap: Wrap.NoWrap,
  wrap: Wrap.Wrap,
};

const JUSTIFY: Record<NonNullable<FlexStyle['justifyContent']>, Justify> = {
  'flex-start': Justify.FlexStart,
  center: Justify.Center,
  'flex-end': Justify.FlexEnd,
  'space-between': Justify.SpaceBetween,
  'space-around': Justify.SpaceAround,
  'space-evenly': Justify.SpaceEvenly,
};

const ALIGN: Record<NonNullable<FlexStyle['alignItems']>, Align> = {
  'flex-start': Align.FlexStart,
  center: Align.Center,
  'flex-end': Align.FlexEnd,
  stretch: Align.Stretch,
};

/** The effective flex direction of a container (CSS default is `row`). */
function directionOf(style: FlexStyle | undefined): 'row' | 'column' {
  return style?.flexDirection ?? 'row';
}

// ---------------------------------------------------------------------------
// Build a Yoga node tree from a FlexNode tree.
// ---------------------------------------------------------------------------

/**
 * A flexBasis counts as EXPLICIT only when it parses to a number (`'48%'`,
 * `'120'`). `'auto'` — which the model fills as the CSS default on EVERY node —
 * and anything non-numeric mean "no basis: keep the intrinsic size". Treating
 * `'auto'` as an explicit basis collapses every leaf to 0 on its main axis (text
 * overlaps, rows vanish), so this guard is load-bearing.
 */
function isExplicitBasis(basis: string | undefined): basis is string {
  return basis !== undefined && !Number.isNaN(Number.parseFloat(basis));
}

/**
 * Apply an EXPLICIT `flexBasis` to a node: a `'48%'`-style percent goes to
 * `setFlexBasisPercent`, a `'120'`-style length to `setFlexBasis`. (Callers gate
 * on `isExplicitBasis`, so `'auto'` never reaches here.)
 */
function applyFlexBasis(node: YogaNode, basis: string): void {
  const n = Number.parseFloat(basis);
  if (basis.trim().endsWith('%')) node.setFlexBasisPercent(n);
  else node.setFlexBasis(n);
}

/**
 * Flex-item props — the one style block containers and leaves apply identically:
 * `flexGrow` / `flexShrink` / `flexBasis` (the relative sizing lever; `'auto'`
 * is a no-op, leaving the intrinsic size in charge).
 */
function applyFlexItemProps(node: YogaNode, style: FlexStyle): void {
  if (style.flexGrow !== undefined) node.setFlexGrow(style.flexGrow);
  if (style.flexShrink !== undefined) node.setFlexShrink(style.flexShrink);
  if (isExplicitBasis(style.flexBasis)) applyFlexBasis(node, style.flexBasis);
}

/**
 * Apply container-level style to a Yoga node: the flow props (direction, wrap,
 * justify, align, gap, padding), then the shared flex-item props.
 */
function applyContainerStyle(node: YogaNode, style: FlexStyle | undefined): void {
  if (!style) return;

  if (style.flexDirection) node.setFlexDirection(FLEX_DIRECTION[style.flexDirection]);
  if (style.flexWrap) node.setFlexWrap(FLEX_WRAP[style.flexWrap]);
  if (style.justifyContent) node.setJustifyContent(JUSTIFY[style.justifyContent]);
  if (style.alignItems) node.setAlignItems(ALIGN[style.alignItems]);

  // Enum-keyed setters: gap takes a Gutter, padding takes an Edge.
  if (style.gap !== undefined) node.setGap(Gutter.All, style.gap);
  if (style.padding !== undefined) node.setPadding(Edge.All, style.padding);

  applyFlexItemProps(node, style);
}

/**
 * Size a LEAF node, threading the parent's flex config.
 *
 * - CROSS axis: yields to the parent's `alignItems:stretch` (left auto so Yoga
 *   fills it; a hard size would block stretch), else sizes to the intrinsic.
 * - MAIN axis: with no EXPLICIT `flexBasis` (the usual case — `'auto'` doesn't
 *   count), pin it to the intrinsic AND floor it with a `min`, so a row wider
 *   than the frame PEEKS/SCROLLS past the edge rather than compressing items
 *   into an overlap (a `flexShrink` can't pull a leaf below its content). When
 *   the model set a deliberate `flexBasis` (e.g. `'48%'` for a grid cell), that
 *   governs the main axis instead and we neither pin nor floor it.
 *
 * Leaf flex-item props (grow / shrink / basis) still apply.
 */
function applyLeafSizing(
  node: YogaNode,
  dataId: string,
  style: FlexStyle | undefined,
  getLeafIntrinsic: LeafIntrinsic,
  parentDirection: 'row' | 'column',
  parentStretches: boolean,
): void {
  const intrinsic = getLeafIntrinsic(dataId);
  const mainIsWidth = parentDirection === 'row';
  const hasBasis = isExplicitBasis(style?.flexBasis);

  // Cross axis (height in a row, width in a column) — yields to stretch.
  if (mainIsWidth) {
    if (!parentStretches) node.setHeight(intrinsic.h);
  } else if (!parentStretches) {
    node.setWidth(intrinsic.w);
  }

  // Main axis — intrinsic + no-compress floor, unless flexBasis governs it.
  if (!hasBasis) {
    if (mainIsWidth) {
      node.setWidth(intrinsic.w);
      node.setMinWidth(intrinsic.w);
    } else {
      node.setHeight(intrinsic.h);
      node.setMinHeight(intrinsic.h);
    }
  }

  // Remaining flex-item props (grow / shrink / basis).
  if (style) applyFlexItemProps(node, style);
}

/**
 * Recursively build a Yoga node for `flexNode`. `parentStretches` /
 * `parentDirection` describe the CONTAINER this node sits in (the root passes
 * defaults — no parent, so no stretch).
 */
function buildYogaNode(
  Yoga: Yoga,
  flexNode: FlexNode,
  getLeafIntrinsic: LeafIntrinsic,
  parentDirection: 'row' | 'column',
  parentStretches: boolean,
): YogaNode {
  const node = Yoga.Node.create();

  if (isContainer(flexNode)) {
    // A container sizes to its content (Yoga default) — so a container that ALSO
    // carries a dataId (a card bg) wraps its children. Its own intrinsic size is
    // intentionally ignored: it follows the content it contains.
    applyContainerStyle(node, flexNode.style);

    const childDirection = directionOf(flexNode.style);
    // Only an EXPLICIT `alignItems:stretch` yields the leaf's cross-axis to flex.
    // Absent alignItems keeps each block's intrinsic cross size (the AI-layout
    // intent: move/resize blocks as units; don't balloon them to fill the frame).
    // This deviates from CSS's `stretch` default ON PURPOSE — see the leaf-sizing
    // docblock above.
    const childStretches = flexNode.style?.alignItems === 'stretch';

    flexNode.children.forEach((child, i) => {
      const childNode = buildYogaNode(
        Yoga,
        child,
        getLeafIntrinsic,
        childDirection,
        childStretches,
      );
      node.insertChild(childNode, i);
    });

    return node;
  }

  // Leaf (no children): size from the element's intrinsic measurement. A
  // child-less node with no dataId is degenerate (no element, nothing to lay
  // out) — apply only its flex-item props so the parent's flow still accounts
  // for it.
  if (flexNode.dataId != null) {
    applyLeafSizing(
      node,
      flexNode.dataId,
      flexNode.style,
      getLeafIntrinsic,
      parentDirection,
      parentStretches,
    );
  } else if (flexNode.style) {
    applyFlexItemProps(node, flexNode.style);
  }

  return node;
}

/**
 * Walk the FlexNode/YogaNode trees in lockstep, accumulating parent (x, y)
 * offsets to convert Yoga's parent-relative computed layout into frame-local
 * ABSOLUTE coordinates. Writes one box per node that carries a `dataId` —
 * including container-elements (a card bg gets the box that wraps its children).
 *
 * A node's box is recorded BEFORE recursing its children, so the map's insertion
 * order is parent-before-children — the carousel stages ghosts in that order, so
 * a container-element paints BEHIND the content it wraps (correct z-order).
 */
function collectBoxes(
  flexNode: FlexNode,
  yogaNode: YogaNode,
  offsetX: number,
  offsetY: number,
  out: Map<string, FlexBox>,
): void {
  const layout = yogaNode.getComputedLayout();
  const absX = offsetX + layout.left;
  const absY = offsetY + layout.top;

  if (flexNode.dataId != null) {
    out.set(flexNode.dataId, {
      x: absX,
      y: absY,
      width: layout.width,
      height: layout.height,
    });
  }

  if (isContainer(flexNode)) {
    flexNode.children.forEach((child, i) => {
      collectBoxes(child, yogaNode.getChild(i), absX, absY, out);
    });
  }
}

/**
 * Resolve a CSS-flex element tree to a map of element `dataId` → frame-local
 * pixel box, using Yoga. Every node that carries a `dataId` gets a box (leaves
 * AND container-elements). Synchronous: pass the loaded Yoga instance (see
 * `loadYogaOnce`). Yoga/WASM nodes are freed before returning (no leaks).
 */
export function resolveFlexTree(
  Yoga: Yoga,
  tree: FlexNode,
  frameW: number,
  frameH: number,
  getLeafIntrinsic: LeafIntrinsic,
): Map<string, FlexBox> {
  // The root has no parent, so no stretch governs it and direction is irrelevant.
  const root = buildYogaNode(Yoga, tree, getLeafIntrinsic, 'row', false);

  // try/finally so the WASM node tree is freed even if the layout/walk throws —
  // the no-leak promise is then structural, not "nothing here happens to throw".
  try {
    root.calculateLayout(frameW, frameH, Direction.LTR);
    const out = new Map<string, FlexBox>();
    collectBoxes(tree, root, 0, 0, out);
    return out;
  } finally {
    root.freeRecursive();
  }
}
