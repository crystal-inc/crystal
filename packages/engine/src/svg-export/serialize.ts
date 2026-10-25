import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getExportConfig } from '../nodes/typeConfig';
import {
  approximatedOutcome,
  createExportReportBuilder,
  degradation,
  omittedOutcome,
  vectorOutcome,
  type ExportDegradation,
} from '../export';
import {
  concatAffine,
  IDENTITY_AFFINE,
  invertAffine,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  type Affine2D,
} from '../geometry/affine';
import type {
  SerializeSvgOptions,
  SvgSerializationResult,
  TextGeometryOccurrence,
  TextGeometryProvider,
} from './types';
import {
  createIdGen,
  type DegradationKind,
  type SerializeContext,
} from './context';
import { nodeTransformAttr } from './svgTransform';
import { emitShapeBody, emitShapeSilhouette } from './emitShape';
import { emitEffectsFilter } from './emitEffects';
import { coef, fmt } from './format';
import { emitMarkupTree, type MarkupTreeNode } from './emitMarkupTree';
import { emitRegionScene } from './emitRegionScene';
import { SvgSceneWalkBudget, SvgSceneWalkFailure } from './walkSafety';

const SVG_NS = 'http://www.w3.org/2000/svg';

function memoizedTextGeometryProvider(
  provider: TextGeometryProvider,
): TextGeometryProvider {
  const cache = new Map<
    string,
    ReturnType<TextGeometryProvider['getPositionedText']>
  >();
  return {
    getPositionedText(nodeId, occurrence) {
      const key = occurrence
        ? `occurrence:${occurrence.key}`
        : `node:${nodeId}`;
      if (!cache.has(key)) {
        cache.set(key, provider.getPositionedText(nodeId, occurrence));
      }
      return cache.get(key) ?? null;
    },
  };
}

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
 * backdrop blur, an unapplied blend mode, endpoints, dropped image attributes,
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
): SvgSerializationResult {
  const precision = options.precision ?? 3;
  const reportBuilder = createExportReportBuilder();
  // Degradations recorded by the emitters for the node CURRENTLY being emitted,
  // each tagged with the outcome KIND it drains to; `recordOutcome` drains +
  // clears this after each node.
  let nodeDegradations: Array<{
    degradation: ExportDegradation;
    kind: DegradationKind;
  }> = [];
  const ctx: SerializeContext = {
    defs: [],
    precision,
    image: options.image,
    provider: options.text
      ? memoizedTextGeometryProvider(options.text)
      : undefined,
    nextId: createIdGen(options.idPrefix),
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
      ok: true,
      svg: `<svg xmlns="${SVG_NS}" width="0" height="0" viewBox="0 0 0 0"/>`,
      report: reportBuilder.build(),
    };
  }

  const budget = new SvgSceneWalkBudget();
  const walkFailure = (error: SvgSceneWalkFailure): SvgSerializationResult => ({
    ok: false,
    svg: '',
    error:
      error.kind === 'limit'
        ? { kind: 'resource-limit', limit: 'scene', detail: error.message }
        : { kind: 'failed', detail: error.message },
    report: reportBuilder.build(),
  });

  if (getExportConfig(root).framing === 'document-region') {
    const t = root.components.transform;
    const cropId = ctx.nextId('slice-crop');
    ctx.defs.push(
      `<clipPath id="${cropId}"><rect x="0" y="0" width="${fmt(t.width, precision)}" height="${fmt(t.height, precision)}"/></clipPath>`,
    );
    let scene: string;
    try {
      scene = emitRegionScene(
        graph,
        options,
        ctx,
        recordOutcome,
        (node, overrides) =>
          emitOneNodeParts(graph, node, false, ctx, overrides),
        budget,
      );
    } catch (error) {
      if (!(error instanceof SvgSceneWalkFailure)) throw error;
      return walkFailure(error);
    }
    const documentToSlice = affineTransformAttr(
      invertAffine(nodeWorldAffine(graph, root.id)),
      precision,
    );
    const body = `<g clip-path="url(#${cropId})"><g transform="${documentToSlice}">${scene}</g></g>`;
    const defs = `<defs>${ctx.defs.join('')}</defs>`;
    const f = (n: number) => fmt(n, precision);
    return {
      ok: true,
      svg: `<svg xmlns="${SVG_NS}" width="${f(t.width)}" height="${f(t.height)}" viewBox="0 0 ${f(t.width)} ${f(t.height)}">${defs}${body}</svg>`,
      report: reportBuilder.build(),
    };
  }

  let body: string;
  let vb: ViewBox;
  try {
    body = emitTree(graph, root, ctx, recordOutcome, budget);
    const contentsOnly = options.contentsOnly ?? true;
    vb = contentsOnly
      ? {
          x: 0,
          y: 0,
          w: root.components.transform.width,
          h: root.components.transform.height,
        }
      : unionBounds(graph, root, budget);
  } catch (error) {
    if (!(error instanceof SvgSceneWalkFailure)) throw error;
    return walkFailure(error);
  }

  const defs = ctx.defs.length > 0 ? `<defs>${ctx.defs.join('')}</defs>` : '';
  const f = (n: number) => fmt(n, precision);
  const svg = `<svg xmlns="${SVG_NS}" width="${f(vb.w)}" height="${f(vb.h)}" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}">${defs}${body}</svg>`;

  return { ok: true, svg, report: reportBuilder.build() };
}

interface NodeMarkupParts {
  prefix: string;
  suffix: string;
  visible: boolean;
}

function affineTransformAttr(matrix: Affine2D, precision: number): string {
  return `matrix(${coef(matrix.a)} ${coef(matrix.b)} ${coef(matrix.c)} ${coef(matrix.d)} ${fmt(matrix.tx, precision)} ${fmt(matrix.ty, precision)})`;
}

function emitOneNodeParts(
  graph: SceneGraphLike,
  node: BaseNode,
  isRoot: boolean,
  ctx: SerializeContext,
  overrides: {
    readonly transform?: Affine2D;
    readonly childCount?: number;
    readonly effectBounds?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
    readonly clipDescendantsOnly?: boolean;
    readonly textOccurrence?: TextGeometryOccurrence;
    readonly omitBody?: true;
  } = {},
): NodeMarkupParts {
  const appearance = node.components.appearance;
  if (!appearance.visible) return { prefix: '', suffix: '', visible: false };

  const attrs: string[] = [];

  const transform = isRoot
    ? null
    : overrides.transform
      ? affineTransformAttr(overrides.transform, ctx.precision)
      : nodeTransformAttr(node.components.transform, ctx.precision);
  if (transform) attrs.push(`transform="${transform}"`);

  if (appearance.opacity < 1)
    attrs.push(`opacity="${fmt(appearance.opacity, ctx.precision)}"`);

  // Most engine blend modes are valid CSS `mix-blend-mode` keywords ('normal' is
  // the no-op we omit); the render-core-only modes (linear-dodge / linear-burn)
  // have no CSS equivalent → degrade with a report rather than emit invalid CSS.
  const blendMode = appearance.blendMode;
  if (blendMode && blendMode !== 'normal') {
    if (CSS_MIX_BLEND_MODES.has(blendMode)) {
      attrs.push(`style="mix-blend-mode:${blendMode}"`);
    } else {
      ctx.addDegradation(
        'blend-mode-unsupported',
        `node blend mode "${blendMode}" has no CSS equivalent`,
      );
    }
  }

  if (hasComponent(node, 'effects')) {
    const filter = emitEffectsFilter(
      node.components.effects.effects,
      ctx,
      overrides.effectBounds,
    );
    if (filter) attrs.push(`filter="${filter}"`);
  }

  const childCount = overrides.childCount ?? graph.getChildIds(node.id).length;
  let descendantClip = '';
  if (hasComponent(node, 'children') && node.components.children.clipContent) {
    const clipId = ctx.nextId('clip');
    const t = node.components.transform;
    const silhouette = overrides.clipDescendantsOnly
      ? emitShapeSilhouette(node, ctx)
      : `<rect x="0" y="0" width="${fmt(t.width, ctx.precision)}" height="${fmt(t.height, ctx.precision)}"/>`;
    ctx.defs.push(`<clipPath id="${clipId}">${silhouette}</clipPath>`);
    const clip = `clip-path="url(#${clipId})"`;
    if (overrides.clipDescendantsOnly) descendantClip = clip;
    else attrs.push(clip);
  }

  const inner = overrides.omitBody
    ? ''
    : emitShapeBody(
        node,
        { ...ctx, paintBounds: { width: node.components.transform.width, height: node.components.transform.height }, ...(overrides.textOccurrence ? { textOccurrence: overrides.textOccurrence } : {}) },
      );

  // A leaf with an identity transform (e.g. the root) needs no group wrapper.
  if (attrs.length === 0 && childCount === 0 && !descendantClip)
    return { prefix: inner, suffix: '', visible: true };
  const open = attrs.length > 0 ? `<g ${attrs.join(' ')}>` : '<g>';
  const childOpen = descendantClip ? `<g ${descendantClip}>` : '';
  const childClose = descendantClip ? '</g>' : '';
  return {
    prefix: open + inner + childOpen,
    suffix: childClose + '</g>',
    visible: true,
  };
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
  budget: SvgSceneWalkBudget,
): string {
  // First pass is pre-order, matching the former recursive serializer's
  // parent-before-children id/defs allocation. Each map value is constant-size
  // node-local markup; no parent retains or recopies a descendant's full string.
  const parts = new Map<string, NodeMarkupParts>();
  const childrenById = new Map<string, readonly BaseNode[]>();
  const active = new Set<string>();
  const stack: Array<{
    readonly node: BaseNode;
    readonly isRoot: boolean;
    entered: boolean;
    children: readonly BaseNode[];
    nextChild: number;
  }> = [
    { node: root, isRoot: true, entered: false, children: [], nextChild: 0 },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (!frame.entered) {
      budget.visit();
      if (active.has(frame.node.id)) throw new SvgSceneWalkFailure('cycle');
      active.add(frame.node.id);
      frame.entered = true;
      if (!frame.node.components.appearance.visible) {
        parts.set(frame.node.id, { prefix: '', suffix: '', visible: false });
        childrenById.set(frame.node.id, []);
        active.delete(frame.node.id);
        stack.pop();
        continue;
      }
      const childIds = graph.getChildIds(frame.node.id);
      budget.allocate(childIds.length);
      frame.children = childIds.flatMap((id) => {
        const child = graph.getNode(id);
        return child ? [child] : [];
      });
      childrenById.set(frame.node.id, frame.children);
      parts.set(
        frame.node.id,
        emitOneNodeParts(graph, frame.node, frame.isRoot, ctx, {
          childCount: frame.children.length,
        }),
      );
      recordOutcome(frame.node.id);
      continue;
    }
    if (frame.nextChild < frame.children.length) {
      const child = frame.children[frame.nextChild]!;
      frame.nextChild += 1;
      stack.push({
        node: child,
        isRoot: false,
        entered: false,
        children: [],
        nextChild: 0,
      });
      continue;
    }
    active.delete(frame.node.id);
    stack.pop();
  }

  // Second pass emits one flat token array in document order: node shape first,
  // then children, then the group's close tag. One final join is linear in the
  // output size even for a many-thousand-level chain.
  const markupNodes = new Map<string, MarkupTreeNode<BaseNode>>();
  for (const nodeId of parts.keys()) {
    const node = graph.getNode(nodeId);
    if (!node) continue;
    markupNodes.set(nodeId, {
      key: nodeId,
      node,
      children: () => {
        const children = childrenById.get(nodeId) ?? [];
        budget.allocate(children.length);
        return children.flatMap((child) => {
          const markup = markupNodes.get(child.id);
          return markup ? [markup] : [];
        });
      },
    });
  }
  const rootMarkup = markupNodes.get(root.id);
  return rootMarkup ? emitMarkupTree([rootMarkup], parts, budget) : '';
}

/**
 * Axis-aligned union of the subtree's transformed node boxes in root-local
 * coordinates. The export strips the root transform, so each descendant's local
 * matrix is composed onto its parent's — one pass over the subtree, one matrix
 * per node — before its four corners are projected.
 *
 * Every matrix here comes from `nodeLocalAffine`, the canonical converter. This
 * file used to carry its own copy of that formula, built from `Math.cos`/`sin`
 * and blind to `skew`; a sheared node therefore contributed the bounds of an
 * unsheared box, silently and with no error. A private converter cannot be kept
 * in step with the shared one, which is why there is now only the shared one.
 */
function unionBounds(
  graph: SceneGraphLike,
  root: BaseNode,
  budget: SvgSceneWalkBudget,
): ViewBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const stack: Array<{ node: BaseNode; matrix: Affine2D }> = [
    { node: root, matrix: IDENTITY_AFFINE },
  ];
  while (stack.length > 0) {
    const { node, matrix } = stack.pop()!;
    budget.visit();
    if (!node.components.appearance.visible) continue;
    const t = node.components.transform;
    for (const point of [
      [0, 0],
      [t.width, 0],
      [t.width, t.height],
      [0, t.height],
    ] as const) {
      const { x, y } = mapAffinePoint(matrix, { x: point[0], y: point[1] });
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const childIds = graph.getChildIds(node.id);
    budget.preflight(childIds.length);
    for (const id of childIds) {
      const child = graph.getNode(id);
      if (child)
        stack.push({
          node: child,
          matrix: concatAffine(matrix, nodeLocalAffine(child)),
        });
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      x: 0,
      y: 0,
      w: root.components.transform.width,
      h: root.components.transform.height,
    };
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
