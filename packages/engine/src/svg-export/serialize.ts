import { encodeImageDataUrl } from '@repo/shared';
import {
  textFragmentToPmJson,
  type TextDocJson,
} from '../nodes/text/textDocFragment';
import { nodeImageKeysOfText } from '../nodes/imageKeys';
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
  invertAffine,
  nodeWorldAffine,
  type Affine2D,
} from '../geometry/affine';
import type {
  SerializeSvgOptions,
  SvgSerializationResult,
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
import type { MarkupTreeParts } from './emitMarkupTree';
import {
  emitSvgScene,
  projectSvgScene,
  svgTextOccurrence,
  type NodeExportOptions,
} from './emitSvgScene';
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
  const job = prepareNodeSvg(graph, rootId, options);
  return 'ok' in job ? job : job.render(options.image);
}

/** Load each visible image once, including resources inherited from a component on another page. */
export async function serializeNodeToSvgWithImages(
  graph: SceneGraphLike,
  rootId: string,
  options: Omit<SerializeSvgOptions, 'image'>,
  loadImage: (key: string) => Promise<Uint8Array | null> | null,
): Promise<SvgSerializationResult> {
  const job = prepareNodeSvg(graph, rootId, options);
  if ('ok' in job) return job;
  const images = new Map<string, string>();
  await Promise.all(
    [...job.captureImageInputs()].map(async (key) => {
      const bytes = await loadImage(key);
      if (bytes) images.set(key, encodeImageDataUrl(bytes));
    }),
  );
  return job.render((key) => images.get(key) ?? null);
}

function prepareNodeSvg(
  graph: SceneGraphLike,
  rootId: string,
  options: SerializeSvgOptions,
):
  | SvgSerializationResult
  | {
      captureImageInputs(): Set<string>;
      render(image: SerializeSvgOptions['image']): SvgSerializationResult;
    } {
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

  const slice = getExportConfig(root).framing === 'document-region';
  const { width, height } = root.components.transform;
  const f = (n: number) => fmt(n, precision);
  const cropId = slice ? ctx.nextId('slice-crop') : undefined;
  if (cropId) {
    ctx.defs.push(
      `<clipPath id="${cropId}"><rect x="0" y="0" width="${f(width)}" height="${f(height)}"/></clipPath>`,
    );
  }

  let scene: ReturnType<typeof projectSvgScene>;
  try {
    scene = projectSvgScene(graph, options, budget, slice ? undefined : root);
  } catch (error) {
    if (!(error instanceof SvgSceneWalkFailure)) throw error;
    return walkFailure(error);
  }
  const documentToSlice = slice
    ? affineTransformAttr(
        invertAffine(nodeWorldAffine(graph, root.id)),
        precision,
      )
    : undefined;
  const vb = scene.bounds ?? { x: 0, y: 0, width, height };
  return {
    captureImageInputs() {
      const keys = new Set<string>();
      const textDocuments = new Map<BaseNode, TextDocJson>();
      ctx.textDocuments = textDocuments;
      for (const entry of scene.ordered) {
        const { node } = entry;
        const text = node.components.text;
        const json = text && textFragmentToPmJson(text.doc);
        if (
          json &&
          !ctx.provider?.getPositionedText(
            node.id,
            svgTextOccurrence(entry, scene.subtree),
          )
        ) {
          textDocuments.set(node, json);
        }
        for (const key of nodeImageKeysOfText(node, json, {
          overrides: false,
        }))
          keys.add(key);
      }
      return keys;
    },
    render(image) {
      ctx.image = image;
      let body: string;
      try {
        body = emitSvgScene(
          scene,
          options,
          ctx,
          recordOutcome,
          (node, stripTransform, overrides) =>
            emitOneNodeParts(node, stripTransform, ctx, overrides),
        );
      } catch (error) {
        if (!(error instanceof SvgSceneWalkFailure)) throw error;
        return walkFailure(error);
      }
      if (cropId)
        body = `<g clip-path="url(#${cropId})"><g transform="${documentToSlice}">${body}</g></g>`;
      const defs =
        ctx.defs.length > 0 ? `<defs>${ctx.defs.join('')}</defs>` : '';
      const svg = `<svg xmlns="${SVG_NS}" width="${f(vb.width)}" height="${f(vb.height)}" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.width)} ${f(vb.height)}">${defs}${body}</svg>`;
      return { ok: true, svg, report: reportBuilder.build() };
    },
  };
}

function affineTransformAttr(matrix: Affine2D, precision: number): string {
  return `matrix(${coef(matrix.a)} ${coef(matrix.b)} ${coef(matrix.c)} ${coef(matrix.d)} ${fmt(matrix.tx, precision)} ${fmt(matrix.ty, precision)})`;
}

function emitOneNodeParts(
  node: BaseNode,
  isRoot: boolean,
  ctx: SerializeContext,
  overrides: NodeExportOptions,
): MarkupTreeParts {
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

  const childCount = overrides.childCount;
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
    : emitShapeBody(node, {
        ...ctx,
        paintBounds: {
          width: node.components.transform.width,
          height: node.components.transform.height,
        },
        ...(overrides.textOccurrence
          ? { textOccurrence: overrides.textOccurrence }
          : {}),
      });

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
