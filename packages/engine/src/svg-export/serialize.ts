import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import {
  approximatedOutcome,
  createExportReportBuilder,
  degradation,
  omittedOutcome,
  vectorOutcome,
  type ExportDegradation,
  type ExportReport,
} from '../export';
import type { SerializeSvgOptions } from './types';
import { createIdGen, type DegradationKind, type SerializeContext } from './context';
import { nodeTransformAttr } from './svgTransform';
import { emitShapeBody } from './emitShape';
import { emitEffectsFilter } from './emitEffects';
import { fmt } from './format';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * The CSS `mix-blend-mode` keywords (the 16 separable / non-separable blend
 * modes, minus the `normal` no-op we omit). The engine's `BlendMode` union is a
 * SUPERSET: `linear-dodge` / `linear-burn` are real render-core modes (custom
 * SkSL blenders) with NO CSS keyword — emitting `mix-blend-mode:linear-burn`
 * would be invalid CSS a browser silently ignores. Those degrade to a
 * `blend-mode-unsupported` report instead (never-silent), matching the per-fill
 * / per-stroke blend paths in `emitPaint`.
 */
const CSS_MIX_BLEND_MODES: ReadonlySet<string> = new Set([
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);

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
 * `<text>` block + a `text-unpositioned` degradation. Every element is reported
 * per-node in the returned {@link ExportReport} (never-silent) in SCENE-TRAVERSAL
 * (pre-order depth-first) order: a faithfully-drawn node is a `vector` outcome; a
 * node with one or more genuinely-dropped features (angular/diamond gradient,
 * backdrop blur, an unapplied blend mode, arrowheads, dropped image attributes,
 * unpositioned text) is one `omitted` outcome PER dropped feature. Still-drawn
 * approximations the pure engine can't bake but CAN draw as a representative
 * substitute — an inside/outside stroke as a centered stroke, corner smoothing as
 * a plain rounded corner — are `approximated` outcomes: the geometry is DRAWN, and
 * the fidelity loss is REPORTED (never silently claimed faithful).
 */
export function serializeNodeToSvg(
  graph: SceneGraphLike,
  rootId: string,
  options: SerializeSvgOptions = {},
): { svg: string; report: ExportReport } {
  const precision = options.precision ?? 3;
  const reportBuilder = createExportReportBuilder();
  // Degradations recorded by the emitters for the node CURRENTLY being emitted,
  // each tagged with the outcome KIND it drains to; `recordOutcome` drains +
  // clears this after each node.
  let nodeDegradations: Array<{ degradation: ExportDegradation; kind: DegradationKind }> = [];
  const ctx: SerializeContext = {
    defs: [],
    precision,
    provider: options.text,
    nextId: createIdGen(),
    addDegradation(code, detail, kind = 'omitted') {
      nodeDegradations.push({ degradation: degradation(code, detail), kind });
    },
  };

  // Append one node's outcome(s): a faithful node is one `vector`; a lossy node is
  // one outcome per recorded degradation (of the recorded kind — `approximated`
  // for a still-drawn substitute, `omitted` for a dropped feature), all at the
  // node's traversal position.
  const recordOutcome = (nodeId: string): void => {
    if (nodeDegradations.length === 0) {
      reportBuilder.add(vectorOutcome(nodeId));
    } else {
      for (const d of nodeDegradations) {
        reportBuilder.add(
          d.kind === 'approximated'
            ? approximatedOutcome(nodeId, d.degradation)
            : omittedOutcome(nodeId, d.degradation),
        );
      }
    }
    nodeDegradations = [];
  };

  const root = graph.getNode(rootId);
  if (!root) {
    return {
      svg: `<svg xmlns="${SVG_NS}" width="0" height="0" viewBox="0 0 0 0"/>`,
      report: reportBuilder.build(),
    };
  }

  const body = emitTree(graph, root, ctx, recordOutcome);

  const contentsOnly = options.contentsOnly ?? true;
  const vb: ViewBox = contentsOnly
    ? { x: 0, y: 0, w: root.components.transform.width, h: root.components.transform.height }
    : unionBounds(graph, root);

  const defs = ctx.defs.length > 0 ? `<defs>${ctx.defs.join('')}</defs>` : '';
  const f = (n: number) => fmt(n, precision);
  const svg = `<svg xmlns="${SVG_NS}" width="${f(vb.w)}" height="${f(vb.h)}" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}">${defs}${body}</svg>`;

  return { svg, report: reportBuilder.build() };
}

interface NodeMarkupParts { prefix: string; suffix: string; visible: boolean }

function emitOneNodeParts(
  graph: SceneGraphLike,
  node: BaseNode,
  isRoot: boolean,
  ctx: SerializeContext,
): NodeMarkupParts {
  const appearance = node.components.appearance;
  if (!appearance.visible) return { prefix: '', suffix: '', visible: false };

  const attrs: string[] = [];

  const transform = isRoot ? null : nodeTransformAttr(node.components.transform, ctx.precision);
  if (transform) attrs.push(`transform="${transform}"`);

  if (appearance.opacity < 1) attrs.push(`opacity="${fmt(appearance.opacity, ctx.precision)}"`);

  // Most engine blend modes are valid CSS `mix-blend-mode` keywords ('normal' is
  // the no-op we omit); the render-core-only modes (linear-dodge / linear-burn)
  // have no CSS equivalent → degrade with a report rather than emit invalid CSS.
  const blendMode = appearance.blendMode;
  if (blendMode && blendMode !== 'normal') {
    if (CSS_MIX_BLEND_MODES.has(blendMode)) {
      attrs.push(`style="mix-blend-mode:${blendMode}"`);
    } else {
      ctx.addDegradation('blend-mode-unsupported', `node blend mode "${blendMode}" has no CSS equivalent`);
    }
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

  const inner = emitShapeBody(node, ctx);

  // A leaf with an identity transform (e.g. the root) needs no group wrapper.
  if (attrs.length === 0 && childIds.length === 0) return { prefix: inner, suffix: '', visible: true };
  const open = attrs.length > 0 ? `<g ${attrs.join(' ')}>` : '<g>';
  return { prefix: open + inner, suffix: '</g>', visible: true };
}

/** Iterative post-order traversal: valid deeply nested documents must not rely
 * on the JavaScript call-stack depth. Invisible subtrees are pruned eagerly.
 * `recordOutcome(nodeId)` is invoked per VISIBLE node right after its parts are
 * emitted (pre-order), so the export report is built in scene-traversal order. */
function emitTree(
  graph: SceneGraphLike,
  root: BaseNode,
  ctx: SerializeContext,
  recordOutcome: (nodeId: string) => void,
): string {
  // First pass is pre-order, matching the former recursive serializer's
  // parent-before-children id/defs allocation. Each map value is constant-size
  // node-local markup; no parent retains or recopies a descendant's full string.
  const parts = new Map<string, NodeMarkupParts>();
  const stack: Array<{ node: BaseNode; isRoot: boolean }> = [
    { node: root, isRoot: true },
  ];
  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (!frame.node.components.appearance.visible) {
      parts.set(frame.node.id, { prefix: '', suffix: '', visible: false });
      continue;
    }
    parts.set(frame.node.id, emitOneNodeParts(graph, frame.node, frame.isRoot, ctx));
    recordOutcome(frame.node.id);
    const ids = graph.getChildIds(frame.node.id);
    for (let i = ids.length - 1; i >= 0; i--) {
      const child = graph.getNode(ids[i]!);
      if (child) stack.push({ node: child, isRoot: false });
    }
  }

  // Second pass emits one flat token array in document order: node shape first,
  // then children, then the group's close tag. One final join is linear in the
  // output size even for a many-thousand-level chain.
  const tokens: string[] = [];
  const output: Array<{ kind: 'node'; node: BaseNode } | { kind: 'token'; value: string }> = [
    { kind: 'node', node: root },
  ];
  while (output.length > 0) {
    const item = output.pop()!;
    if (item.kind === 'token') {
      tokens.push(item.value);
      continue;
    }
    const nodeParts = parts.get(item.node.id);
    if (!nodeParts?.visible) continue;
    if (nodeParts.suffix) output.push({ kind: 'token', value: nodeParts.suffix });
    const ids = graph.getChildIds(item.node.id);
    for (let i = ids.length - 1; i >= 0; i--) {
      const child = graph.getNode(ids[i]!);
      if (child) output.push({ kind: 'node', node: child });
    }
    if (nodeParts.prefix) output.push({ kind: 'token', value: nodeParts.prefix });
  }
  return tokens.join('');
}

/**
 * Axis-aligned union of the subtree's transformed node boxes in root-local
 * coordinates. The export strips the root transform, so descendant world
 * positions/rotations are made relative to that root before their four corners
 * are projected through the shared transformed-box helper.
 */
function unionBounds(graph: SceneGraphLike, root: BaseNode): ViewBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const stack: Array<{ node: BaseNode; matrix: Affine }> = [{ node: root, matrix: identity }];
  while (stack.length > 0) {
    const { node, matrix } = stack.pop()!;
    if (!node.components.appearance.visible) continue;
    const t = node.components.transform;
    for (const point of [[0, 0], [t.width, 0], [t.width, t.height], [0, t.height]] as const) {
      const x = matrix.a * point[0] + matrix.c * point[1] + matrix.e;
      const y = matrix.b * point[0] + matrix.d * point[1] + matrix.f;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    for (const id of graph.getChildIds(node.id)) {
      const child = graph.getNode(id);
      if (child) stack.push({ node: child, matrix: multiplyAffine(matrix, nodeLocalAffine(child)) });
    }
  }

  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, w: root.components.transform.width, h: root.components.transform.height };
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

interface Affine { a: number; b: number; c: number; d: number; e: number; f: number }

function nodeLocalAffine(node: BaseNode): Affine {
  const t = node.components.transform;
  const apply = (x: number, y: number) => {
    const cx = t.width / 2;
    const cy = t.height / 2;
    const px = t.flipHorizontal ? t.width - x : x;
    const rad = (t.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: t.x + cx + (px - cx) * cos - (y - cy) * sin,
      y: t.y + cy + (px - cx) * sin + (y - cy) * cos,
    };
  };
  const origin = apply(0, 0);
  const xBasis = apply(1, 0);
  const yBasis = apply(0, 1);
  return {
    a: xBasis.x - origin.x,
    b: xBasis.y - origin.y,
    c: yBasis.x - origin.x,
    d: yBasis.y - origin.y,
    e: origin.x,
    f: origin.y,
  };
}

function multiplyAffine(parent: Affine, local: Affine): Affine {
  return {
    a: parent.a * local.a + parent.c * local.b,
    b: parent.b * local.a + parent.d * local.b,
    c: parent.a * local.c + parent.c * local.d,
    d: parent.b * local.c + parent.d * local.d,
    e: parent.a * local.e + parent.c * local.f + parent.e,
    f: parent.b * local.e + parent.d * local.f + parent.f,
  };
}
