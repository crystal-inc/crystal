import { parseSync, type INode } from 'svgson';
import type { ParseSvgResult, ParseSvgOptions } from './types';
import {
  resolveRootSize,
  buildRootFrame,
  parseViewBox,
  computeViewBoxTransform,
  parsePreserveAspectRatio,
} from './buildFrameNode';
import { walk, type WalkContext } from './walker';
import { createSkipReport } from './skipReport';
import { createLayerBudget } from './layerBudget';
import { resolveStyle, toInheritedStyle } from './styleResolver';
import { relocalizeFrame } from './relocalizeFrame';
import { getParentingConfig } from '../nodes/typeConfig/accessors';
import type { BaseNode } from '../nodes/types';
import { parseStyleSheet, type StyleRule } from './styleSheet';
import { drawnBounds } from './drawnBounds';

/**
 * Maximum nesting depth of SVG elements we will traverse. The recursive
 * collect / walk / relocalize passes below descend one (in fact several)
 * JS call frames per SVG nesting level, so a pathologically deep document,
 * thousands of nested `<g>`, would overflow the native call stack with an
 * uncontrolled `RangeError: Maximum call stack size exceeded` (observed at
 * ~1.5–2k levels). Real SVGs, even complex illustrator exports, nest at most
 * a few dozen levels; this cap sits far above realistic content yet well below
 * the stack-overflow point, so an adversarial document fails with a clean,
 * typed error at this boundary instead of crashing the recursion.
 */
export const MAX_SVG_NESTING_DEPTH = 512;

/**
 * Reject a document whose element nesting exceeds {@link MAX_SVG_NESTING_DEPTH}
 * BEFORE any of the recursive passes run. Measured with an explicit stack so
 * the check itself can never overflow.
 */
function assertBoundedNestingDepth(root: INode): void {
  const stack: Array<{ node: INode; depth: number }> = [
    { node: root, depth: 1 },
  ];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (depth > MAX_SVG_NESTING_DEPTH) {
      throw new Error(
        `SVG nesting too deep (exceeds ${MAX_SVG_NESTING_DEPTH} levels)`,
      );
    }
    for (const child of node.children ?? []) {
      stack.push({ node: child, depth: depth + 1 });
    }
  }
}

export async function parseSvg(
  svgString: string,
  options: ParseSvgOptions = {},
): Promise<ParseSvgResult> {
  // svgson's parser throws a raw `TypeError` ("Cannot read properties of undefined
  // (reading 'children')") on malformed / incomplete markup, e.g. a tag truncated
  // mid-attribute. Wrap it so EVERY caller (web-import, drag-drop, clipboard) gets a
  // clean, intentional rejection at this boundary instead of a leaked dependency crash.
  let ast: INode;
  try {
    ast = parseSync(svgString);
  } catch (cause) {
    throw new Error('Could not parse SVG markup (malformed or unsupported)', {
      cause,
    });
  }
  if (ast.name !== 'svg') {
    throw new Error(`Expected root <svg> element, got <${ast.name}>`);
  }

  // Guard the recursive collect / walk / relocalize passes below against a
  // pathologically deep document overflowing the native call stack.
  assertBoundedNestingDepth(ast);

  // Outer frame size: the caller's override (e.g. a captured on-page rect) when
  // positive on both axes, otherwise the SVG's intrinsic width/height/viewBox.
  const intrinsic = resolveRootSize(ast.attributes);
  const override = options.size;
  const useOverride =
    override !== undefined && override.width > 0 && override.height > 0;
  const crop =
    options.crop !== undefined &&
    options.crop.width > 0 &&
    options.crop.height > 0
      ? options.crop
      : undefined;
  const size = useOverride
    ? { width: override.width, height: override.height }
    : crop
      ? { width: crop.width, height: crop.height }
      : intrinsic;
  const root = buildRootFrame(size);
  const budget = createLayerBudget(options.maxLayers);
  budget.layer(); // the root frame

  // Map viewBox coordinates → frame coordinates. When `width`/`height` differ
  // from `viewBox`, all descendant path geometry is scaled by this transform
  // (svgpath bakes it into vertices). Without it, content would render at its
  // raw viewBox-coord size, leaving most of a larger frame empty.
  const declaredViewBox = parseViewBox(ast.attributes.viewBox);
  let viewBox = declaredViewBox;
  // Scaling to an override size, but the SVG declares no viewBox: treat its
  // intrinsic size AS the viewBox so geometry scales intrinsic→override (without
  // this, a no-viewBox SVG would paint at raw coords inside the resized frame).
  if ((useOverride || crop) && viewBox === null) {
    viewBox = { x: 0, y: 0, width: intrinsic.width, height: intrinsic.height };
  }
  const par = parsePreserveAspectRatio(ast.attributes.preserveAspectRatio);
  const initialTransform = crop
    ? cropTransform(
        crop,
        size,
        computeViewBoxTransform(viewBox, intrinsic, par),
      )
    : computeViewBoxTransform(viewBox, size, par);

  const report = createSkipReport();

  // Collect every `<style>` block in the tree and parse it once. Complex
  // selectors (descendant combinators, pseudo-classes, …) are surfaced
  // through the skip report; simple `.cls / #id / element` selectors
  // (which is what icon exporters emit) feed the per-element resolver.
  const stylesheet = collectStylesheet(ast, (sel) =>
    report.add('css-complex-selector', sel),
  );

  // Seed inherited style from root <svg> presentation attributes so descendants
  // inherit anything declared on the <svg> itself (fill / stroke / opacity /
  // font-family / …). Same projection the walker uses for <g>.
  const rootStyle = resolveStyle(ast.attributes, {});

  const ctx: WalkContext = {
    transform: initialTransform,
    defs: collectDefs(ast),
    report,
    budget,
    inheritedStyle: toInheritedStyle(rootStyle),
    resolvingRefs: new Set(),
    stylesheet,
  };
  const children = walk(ast, ctx);

  // Bottom-up relocalization: each frame's transform AABB tightly encloses
  // its children, children become local-coord-anchored. Walker emits groups
  // with `transform: {0,0,0,0}` and absolute-coord children precisely so
  // this single pass can compute the right bbox after text resolution.
  // Root frame stays at its declared `width`/`height`, so we relocalize
  // each direct child rather than the root itself.
  for (const child of children) relocalizeFrame(child);

  // The root frame is the box the artwork is drawn in: resizing it scales the
  // artwork, as the viewBox mapped it into that box at import. Every layer a
  // frame holds scales with it on both axes. A group passes its constraints
  // to its layers, so they inherit its scale and stay unset: a later change
  // to the group's constraints then reaches them.
  const scaleWithFrame = (layers: readonly BaseNode[]): void => {
    for (const layer of layers) {
      layer.components.constraints = { horizontal: 'scale', vertical: 'scale' };
      scaleNested(layer);
    }
  };
  const scaleNested = (node: BaseNode): void => {
    const layers = (node as { _children?: BaseNode[] })._children ?? [];
    if (!getParentingConfig(node).passesConstraintsThrough)
      scaleWithFrame(layers);
    else for (const layer of layers) scaleNested(layer);
  };
  scaleWithFrame(children);

  // Transient: caller extracts and detaches before persisting.
  (root as { _children?: unknown })._children = children;

  return {
    tree: root,
    skipReport: report.build(),
    intrinsicSize: intrinsic,
    viewBox: declaredViewBox,
    contentBounds: drawnBounds(children),
  };
}

/**
 * A crop is a region of the intrinsic box: the viewBox is mapped into that box
 * first (`intrinsicTransform`), then the region is carried onto the frame,
 * uniformly scaled and centred as a viewBox is by default (`xMidYMid meet`).
 */
function cropTransform(
  crop: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  intrinsicTransform: string,
): string {
  const scale = Math.min(size.width / crop.width, size.height / crop.height);
  const offsetX = (size.width - crop.width * scale) / 2;
  const offsetY = (size.height - crop.height * scale) / 2;
  return `translate(${offsetX} ${offsetY}) scale(${scale}) translate(${-crop.x} ${-crop.y}) ${intrinsicTransform}`.trim();
}

function collectDefs(node: INode): Map<string, INode> {
  const defs = new Map<string, INode>();
  function visit(n: INode) {
    if (n.attributes.id) defs.set(n.attributes.id, n);
    for (const child of n.children ?? []) visit(child);
  }
  visit(node);
  return defs;
}

function collectStylesheet(
  node: INode,
  onComplex: (selector: string) => void,
): readonly StyleRule[] {
  const rules: StyleRule[] = [];
  function visit(n: INode) {
    if (n.name === 'style') {
      const text = (n.children ?? [])
        .map((c) => (c.type === 'text' || c.type === 'cdata' ? c.value : ''))
        .join('');
      if (text.trim()) rules.push(...parseStyleSheet(text, onComplex));
    }
    for (const child of n.children ?? []) visit(child);
  }
  visit(node);
  return rules;
}
