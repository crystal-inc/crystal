import { parseSync, type INode } from 'svgson';
import type { ParseSvgOptions, ParseSvgResult } from './types';
import { resolveRootSize, buildRootFrame, parseViewBox, computeViewBoxTransform } from './buildFrameNode';
import { walk, type WalkContext } from './walker';
import { createSkipReport } from './skipReport';
import { resolveStyle } from './styleResolver';
import type { InheritedStyle } from './styleResolver';
import type { BaseNode } from '../nodes/types';

export async function parseSvg(svgString: string, opts: ParseSvgOptions = {}): Promise<ParseSvgResult> {
  const ast = parseSync(svgString);
  if (ast.name !== 'svg') {
    throw new Error(`Expected root <svg> element, got <${ast.name}>`);
  }
  const size = resolveRootSize(ast.attributes);
  const root = buildRootFrame(size);

  // Map viewBox coordinates → frame coordinates. When `width`/`height` differ
  // from `viewBox`, all descendant path geometry is scaled by this transform
  // (svgpath bakes it into vertices). Without it, content would render at its
  // raw viewBox-coord size, leaving most of a larger frame empty.
  const viewBox = parseViewBox(ast.attributes.viewBox);
  const initialTransform = computeViewBoxTransform(viewBox, size);

  const report = createSkipReport();

  // Seed inherited style from root <svg> presentation attributes so that
  // descendant elements inherit fill/stroke/opacity set on the <svg> itself.
  const rootStyle = resolveStyle(ast.attributes, {});
  const rootInherited: InheritedStyle = {
    fill: rootStyle.fill,
    stroke: rootStyle.stroke,
    strokeWidth: rootStyle.strokeWidth,
    opacity: rootStyle.opacity,
    fillOpacity: rootStyle.fillOpacity,
    strokeOpacity: rootStyle.strokeOpacity,
    fillRule: rootStyle.fillRule,
    currentColor: rootStyle.currentColor,
  };

  const ctx: WalkContext = {
    transform: initialTransform,
    defs: collectDefs(ast),
    report,
    inheritedStyle: rootInherited,
    textPlaceholders: [],
    resolvingRefs: new Set(),
  };
  const children = walk(ast, ctx);

  // Deferred async pass: resolve <text> placeholders via opentype.js. Each
  // placeholder is left in absolute (parent-space) coords here — the
  // bottom-up `relocalizeFrame` pass below converts every frame to a tight
  // bbox + local-coord children in one shot, including the placeholders and
  // any ancestor groups that contain them.
  if (ctx.textPlaceholders.length > 0) {
    const { convertText } = await import('./convertText');
    for (const tp of ctx.textPlaceholders) {
      const family = tp.textNode.attributes['font-family'] ?? 'Inter';
      const fontBytes = opts.fontResolver ? await opts.fontResolver(family) : null;
      if (!fontBytes) {
        report.add('text-without-font', family);
        continue;
      }
      const text = (tp.textNode.children ?? []).map((c) => (c.type === 'text' ? c.value : '')).join('');
      const x = parseFloat(tp.textNode.attributes.x ?? '0');
      const y = parseFloat(tp.textNode.attributes.y ?? '0');
      const fontSize = parseFloat(tp.textNode.attributes['font-size'] ?? '16');
      const textAnchorRaw = tp.textNode.attributes['text-anchor'] ?? 'start';
      const textAnchor: 'start' | 'middle' | 'end' =
        textAnchorRaw === 'middle' || textAnchorRaw === 'end' ? textAnchorRaw : 'start';

      const outlines = convertText({ fontBytes, text, x, y, fontSize, textAnchor, style: tp.style });
      (tp.placeholder as { _children?: BaseNode[] })._children = outlines;
    }
  }

  // Bottom-up relocalization: each frame's transform AABB tightly encloses
  // its children, children become local-coord-anchored. Walker emits groups
  // with `transform: {0,0,0,0}` and absolute-coord children precisely so
  // this single pass can compute the right bbox after text resolution.
  // Root frame stays at its declared `width`/`height`, so we relocalize
  // each direct child rather than the root itself.
  const { relocalizeFrame } = await import('./relocalizeFrame');
  for (const child of children) relocalizeFrame(child);

  // Transient — caller extracts and detaches before persisting.
  (root as { _children?: unknown })._children = children;

  return {
    tree: root,
    skipReport: report.build(),
  };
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
