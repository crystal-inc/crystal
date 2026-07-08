import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getWorldTransform } from '../geometry';
import type { SerializeSvgOptions, SvgLossyReport } from './types';
import { createSvgLossyReport } from './lossyReport';
import { createIdGen, type SerializeContext } from './context';
import { nodeTransformAttr } from './svgTransform';
import { emitShapeBody } from './emitShape';
import { emitEffectsFilter } from './emitEffects';
import { fmt } from './format';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Serialize a scene subtree rooted at `rootId` to an SVG string.
 *
 * The root is placed upright at the origin (its own transform is stripped —
 * export is in the node's local space); descendants nest with their LOCAL
 * transforms. `contentsOnly` (default `true`) sets the viewBox to the root's box
 * (overflow cropped); `false` uses the subtree's axis-aligned union bounds.
 *
 * Pure + headless: with no `options.text` provider, text degrades to a single
 * `<text>` block + a `text-unpositioned` lossy note. Every lossy conversion is
 * recorded in the returned `report` (never-silent).
 */
export function serializeNodeToSvg(
  graph: SceneGraphLike,
  rootId: string,
  options: SerializeSvgOptions = {},
): { svg: string; report: SvgLossyReport } {
  const report = createSvgLossyReport();
  const precision = options.precision ?? 3;
  const ctx: SerializeContext = {
    defs: [],
    report,
    precision,
    provider: options.text,
    nextId: createIdGen(),
  };

  const root = graph.getNode(rootId);
  if (!root) {
    return {
      svg: `<svg xmlns="${SVG_NS}" width="0" height="0" viewBox="0 0 0 0"/>`,
      report: report.build(),
    };
  }

  const body = emitNode(graph, root, true, ctx);

  const contentsOnly = options.contentsOnly ?? true;
  const vb: ViewBox = contentsOnly
    ? { x: 0, y: 0, w: root.components.transform.width, h: root.components.transform.height }
    : unionBounds(graph, root);

  const defs = ctx.defs.length > 0 ? `<defs>${ctx.defs.join('')}</defs>` : '';
  const f = (n: number) => fmt(n, precision);
  const svg = `<svg xmlns="${SVG_NS}" width="${f(vb.w)}" height="${f(vb.h)}" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}">${defs}${body}</svg>`;

  return { svg, report: report.build() };
}

function emitNode(
  graph: SceneGraphLike,
  node: BaseNode,
  isRoot: boolean,
  ctx: SerializeContext,
): string {
  const appearance = node.components.appearance;
  if (!appearance.visible) return ''; // hidden layers are skipped, not exported

  const attrs: string[] = [];

  const transform = isRoot ? null : nodeTransformAttr(node.components.transform, ctx.precision);
  if (transform) attrs.push(`transform="${transform}"`);

  if (appearance.opacity < 1) attrs.push(`opacity="${fmt(appearance.opacity, ctx.precision)}"`);

  // All 16 engine blend modes are valid CSS `mix-blend-mode` keywords; only
  // 'normal' is the no-op we omit.
  if (appearance.blendMode && appearance.blendMode !== 'normal') {
    attrs.push(`style="mix-blend-mode:${appearance.blendMode}"`);
  }

  if (hasComponent(node, 'effects')) {
    const filter = emitEffectsFilter(node.components.effects.effects, ctx);
    if (filter) attrs.push(`filter="${filter}"`);
  }

  if (hasComponent(node, 'children') && node.components.children.clipContent) {
    const clipId = ctx.nextId('clip');
    const t = node.components.transform;
    ctx.defs.push(
      `<clipPath id="${clipId}"><rect x="0" y="0" width="${fmt(t.width, ctx.precision)}" height="${fmt(t.height, ctx.precision)}"/></clipPath>`,
    );
    attrs.push(`clip-path="url(#${clipId})"`);
  }

  const childIds = graph.getChildIds(node.id);
  const childMarkup = childIds
    .map((id) => {
      const child = graph.getNode(id);
      return child ? emitNode(graph, child, false, ctx) : '';
    })
    .join('');

  const inner = emitShapeBody(node, ctx) + childMarkup;

  // A leaf with an identity transform (e.g. the root) needs no group wrapper.
  if (attrs.length === 0 && childIds.length === 0) return inner;
  const open = attrs.length > 0 ? `<g ${attrs.join(' ')}>` : '<g>';
  return `${open}${inner}</g>`;
}

/**
 * Axis-aligned union of the subtree's node boxes, in root-local coords. Rotation
 * is not expanded per-node (a v1 approximation — `contentsOnly=false` is itself
 * a documented follow-up). Falls back to the root box for a degenerate subtree.
 */
function unionBounds(graph: SceneGraphLike, root: BaseNode): ViewBox {
  const rootWT = getWorldTransform(graph, root.id);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visit = (node: BaseNode) => {
    if (!node.components.appearance.visible) return;
    const wt = getWorldTransform(graph, node.id);
    const x = wt.x - rootWT.x;
    const y = wt.y - rootWT.y;
    const { width, height } = node.components.transform;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
    for (const id of graph.getChildIds(node.id)) {
      const child = graph.getNode(id);
      if (child) visit(child);
    }
  };
  visit(root);

  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, w: root.components.transform.width, h: root.components.transform.height };
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
