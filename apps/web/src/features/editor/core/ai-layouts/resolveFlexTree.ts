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
 * NOTE on the element-tree types: defined + exported locally for now. A later
 * task moves the wire type onto the `@repo/ai` contract.
 */

export interface FlexStyle {
  flexDirection?: 'row' | 'column';
  flexWrap?: 'nowrap' | 'wrap';
  justifyContent?:
    | 'flex-start'
    | 'center'
    | 'flex-end'
    | 'space-between'
    | 'space-around'
    | 'space-evenly';
  alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  gap?: number;
  padding?: number;
  flexGrow?: number;
  flexShrink?: number;
  flexBasis?: number;
  width?: number;
  height?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}

/** A leaf references a real element by id; a container holds children. */
export type FlexNode =
  | { dataId: string; style?: FlexStyle }
  | { style?: FlexStyle; children: FlexNode[] };

export interface FlexBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LeafIntrinsic = (dataId: string) => { w: number; h: number };

/** Discriminate the union by the presence of `dataId` / `children`. */
function isLeaf(node: FlexNode): node is { dataId: string; style?: FlexStyle } {
  return 'dataId' in node;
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
 * Apply container-level style to a Yoga node (flex/box props only). Sizing
 * props (`width`/`height`/min/max) are applied here too so a sized container
 * honors its explicit dimensions.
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

  if (style.flexGrow !== undefined) node.setFlexGrow(style.flexGrow);
  if (style.flexShrink !== undefined) node.setFlexShrink(style.flexShrink);
  if (style.flexBasis !== undefined) node.setFlexBasis(style.flexBasis);

  if (style.width !== undefined) node.setWidth(style.width);
  if (style.height !== undefined) node.setHeight(style.height);
  if (style.minWidth !== undefined) node.setMinWidth(style.minWidth);
  if (style.maxWidth !== undefined) node.setMaxWidth(style.maxWidth);
  if (style.minHeight !== undefined) node.setMinHeight(style.minHeight);
  if (style.maxHeight !== undefined) node.setMaxHeight(style.maxHeight);
}

/**
 * Size a LEAF node from its intrinsic size, threading the parent's flex config
 * so `alignItems:stretch` can govern the cross axis.
 *
 * Rules:
 *  - An explicit `style.width` / `style.height` always wins.
 *  - The MAIN-axis dimension is set from the intrinsic size.
 *  - The CROSS-axis dimension is set from the intrinsic size UNLESS the parent
 *    stretches it (`alignItems:stretch`) — then we leave it auto so Yoga
 *    expands the leaf to fill the cross axis (a hard width/height would block
 *    stretch).
 *  - Other leaf flex/box props (grow/shrink/basis/min/max) still apply.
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

  // In a row, the cross axis is the height; in a column, it's the width.
  const crossIsWidth = parentDirection === 'column';

  const explicitWidth = style?.width !== undefined;
  const explicitHeight = style?.height !== undefined;

  // The cross-axis dimension yields to stretch only when not explicitly sized.
  const widthYieldsToStretch = crossIsWidth && parentStretches && !explicitWidth;
  const heightYieldsToStretch = !crossIsWidth && parentStretches && !explicitHeight;

  if (explicitWidth) {
    node.setWidth(style!.width);
  } else if (!widthYieldsToStretch) {
    node.setWidth(intrinsic.w);
  }

  if (explicitHeight) {
    node.setHeight(style!.height);
  } else if (!heightYieldsToStretch) {
    node.setHeight(intrinsic.h);
  }

  // Remaining flex/box props (skip the size props handled above).
  if (style) {
    if (style.flexGrow !== undefined) node.setFlexGrow(style.flexGrow);
    if (style.flexShrink !== undefined) node.setFlexShrink(style.flexShrink);
    if (style.flexBasis !== undefined) node.setFlexBasis(style.flexBasis);
    if (style.minWidth !== undefined) node.setMinWidth(style.minWidth);
    if (style.maxWidth !== undefined) node.setMaxWidth(style.maxWidth);
    if (style.minHeight !== undefined) node.setMinHeight(style.minHeight);
    if (style.maxHeight !== undefined) node.setMaxHeight(style.maxHeight);
  }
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

  if (isLeaf(flexNode)) {
    applyLeafSizing(
      node,
      flexNode.dataId,
      flexNode.style,
      getLeafIntrinsic,
      parentDirection,
      parentStretches,
    );
    return node;
  }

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

/**
 * Walk the FlexNode/YogaNode trees in lockstep, accumulating parent (x, y)
 * offsets to convert Yoga's parent-relative computed layout into frame-local
 * ABSOLUTE coordinates. Writes one box per LEAF, keyed by `dataId`.
 */
function collectLeafBoxes(
  flexNode: FlexNode,
  yogaNode: YogaNode,
  offsetX: number,
  offsetY: number,
  out: Map<string, FlexBox>,
): void {
  const layout = yogaNode.getComputedLayout();
  const absX = offsetX + layout.left;
  const absY = offsetY + layout.top;

  if (isLeaf(flexNode)) {
    out.set(flexNode.dataId, {
      x: absX,
      y: absY,
      width: layout.width,
      height: layout.height,
    });
    return;
  }

  flexNode.children.forEach((child, i) => {
    collectLeafBoxes(child, yogaNode.getChild(i), absX, absY, out);
  });
}

/**
 * Resolve a CSS-flex element tree to a map of leaf `dataId` → frame-local pixel
 * box, using Yoga. Synchronous: pass the loaded Yoga instance (see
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
    collectLeafBoxes(tree, root, 0, 0, out);
    return out;
  } finally {
    root.freeRecursive();
  }
}
