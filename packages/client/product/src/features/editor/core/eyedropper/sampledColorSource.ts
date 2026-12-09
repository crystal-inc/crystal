import {
  asPureReference,
  type BindingTarget,
  type TokenType,
  parseBindingTargetKey,
} from '@repo/engine/tokens';
import {
  resolveSceneTarget,
  sceneTargetKey,
  type ResolvedSceneTarget,
  resolveInstanceCollectionItemsFromSource,
  textRangeReferenceForTarget,
  nodeHitContour,
} from '@repo/engine/scene';
import {
  captureTextRange,
  readTextFillRuns,
  resolveTextRange,
  type ValueSource,
  type BaseNode,
  getGeometryConfig,
} from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { screenPosToPMPos } from '@repo/renderer/shapes/text/hitTest';
import { inlineOffsetOfRun } from '@repo/renderer/shapes/text/caretPosition';
import { lineStartX } from '@repo/renderer/shapes/text/layout';
import {
  resolveLayoutSnapshotFromSource,
  resolveOccurrenceLayoutSnapshotFromSource,
} from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import type { EyedropperSample } from '@repo/renderer';
import { borderRegion, type Point } from '@repo/engine/geometry';
import { distanceToDrawnOutline, distanceToSubPaths } from '@repo/engine/paths';
import { expandCornerValue, uniformValue } from '@repo/shared';
import { strokeScalarWidth, type Paint, type Stroke } from '@repo/paint';
import { getCurrentDoc } from '../engine/currentDoc';
import { findScenePage } from '../engine/scenePage';
import { useSceneStore } from '../stores/scene';

export interface SampledColorSource {
  readonly path: string;
  readonly type: TokenType;
  readonly source: ValueSource;
}

function tokenSource(
  doc: WorkspaceDoc,
  source: ValueSource | undefined,
): SampledColorSource | null {
  const path = source && asPureReference(source.source);
  if (!path || !source) return null;
  const lookup = doc.tokenStore.getResolutionContext().lookup(path);
  const token = lookup.kind === 'Found' ? lookup.token : undefined;
  return token &&
    (token.type === 'color' ||
      token.type === 'stroke' ||
      token.type === 'effect')
    ? { path, type: token.type, source }
    : null;
}

function textSource(
  doc: WorkspaceDoc,
  resolved: ResolvedSceneTarget,
  sample: EyedropperSample,
  pageId: string,
): SampledColorSource | null {
  const fragment = resolved.node.components.text?.doc;
  const point = sample.sourceLocalPoint;
  if (!fragment || !point) return null;
  const layout =
    resolved.target.kind === 'instance-layer'
      ? resolveOccurrenceLayoutSnapshotFromSource({
          key: sceneTargetKey(resolved.target),
          node: resolved.node,
        })
      : (resolveLayoutSnapshotFromSource(resolved.node.id) ??
        resolveOccurrenceLayoutSnapshotFromSource({
          key: resolved.node.id,
          node: resolved.node,
        }));
  if (!layout) return null;
  const width = resolved.node.components.transform.width;
  let offset = screenPosToPMPos({
    screenX: point.x,
    screenY: point.y,
    layout,
    screenToLocal: (x, y) => ({ localX: x, localY: y }),
    containerInlineSize: width,
  });
  // A caret can snap to the next run at its boundary. Keep the sampled glyph
  // in the canonical run whose rendered advance contains this pointer.
  const line = layout.lines.find(
    (line) =>
      point.y >= line.blockStart && point.y < line.blockStart + line.blockSize,
  );
  const runIndex =
    line?.runs.findIndex((run, index) => {
      const left =
        lineStartX(line, width) + inlineOffsetOfRun(line.runs, index);
      return point.x >= left && point.x < left + run.inlineSize;
    }) ?? -1;
  const run = line?.runs[runIndex];
  if (run) offset = Math.max(run.pmStart, Math.min(offset, run.pmEnd - 1));
  const reference = textRangeReferenceForTarget(resolved) ?? fragment;
  const sampledRun = readTextFillRuns(
    fragment,
    resolved.node.components.fills?.fills ?? [],
  ).find((run) => offset >= run.from && offset < run.to);
  const index =
    sampledRun?.fills.findLastIndex(
      (fill) => fill.visible && fill.opacity > 0 && hasVisibleColor(fill.paint),
    ) ?? -1;
  const fill = index >= 0 ? sampledRun?.fills[index] : undefined;
  if (!sampledRun || !fill?.referenceId || fill.paint.type !== 'solid')
    return null;
  const sources = resolved.node.components.valueSources?.sources ?? {};
  for (const [key, source] of Object.entries(sources)) {
    let binding: BindingTarget;
    try {
      binding = parseBindingTargetKey(key);
    } catch {
      continue;
    }
    if (
      binding.kind !== 'fill' ||
      binding.fillKey !== fill.referenceId ||
      binding.field !== 'paint' ||
      binding.stopId !== undefined ||
      binding.range === undefined
    )
      continue;
    const range = resolveTextRange(reference, binding.range);
    if (offset >= range.from && offset < range.to)
      return tokenSource(doc, source);
  }
  const range = captureTextRange(reference, {
    from: sampledRun.from,
    to: sampledRun.to,
  });
  const source = doc.valueSourceIndex.getSource({
    pageId,
    sceneTarget: resolved.target,
    bindingTarget: {
      kind: 'fill',
      fillKey: fill.referenceId,
      field: 'paint',
      range,
    },
  });
  return tokenSource(
    doc,
    source ??
      (sampledRun.inherited
        ? doc.valueSourceIndex.getSource({
            pageId,
            sceneTarget: resolved.target,
            bindingTarget: {
              kind: 'fill',
              fillKey: fill.referenceId,
              field: 'paint',
            },
          })
        : undefined),
  );
}

function hasVisibleColor(paint: Paint): boolean {
  return paint.type === 'solid'
    ? paint.color.a > 0
    : paint.type === 'image' ||
        paint.type === 'program' ||
        paint.stops.some((stop) => stop.color.a > 0);
}

function strokeCoversPoint(
  node: BaseNode,
  stroke: Stroke,
  point: Point,
): boolean {
  const contour = nodeHitContour(node);
  if (!contour) return false;
  if (
    getGeometryConfig(node).primitive === 'rect' &&
    !stroke.dashPattern?.length
  ) {
    const radii = expandCornerValue(
      node.components.cornerRadius?.cornerRadius ?? uniformValue(0),
    );
    return (
      distanceToSubPaths(
        borderRegion(
          node.components.transform,
          radii,
          stroke.weight,
          stroke.position,
        ),
        point,
        'evenodd',
      ) === 0
    );
  }
  const inside =
    distanceToSubPaths(
      contour.subPaths,
      point,
      node.components.path?.fillRule ?? 'nonzero',
    ) === 0;
  const width = strokeScalarWidth(stroke.weight);
  const reach =
    stroke.position === 'center'
      ? width / 2
      : (stroke.position === 'inside' ? inside : !inside)
        ? width
        : 0;
  return distanceToDrawnOutline(contour.subPaths, point) <= reach;
}

function fillCoversPoint(node: BaseNode, point: Point | undefined): boolean {
  if (!point) return true;
  const contour = nodeHitContour(node);
  return (
    !contour ||
    distanceToSubPaths(
      contour.subPaths,
      point,
      node.components.path?.fillRule ?? 'nonzero',
    ) === 0
  );
}

/** Recover the sampled layer's authored source; rendered RGB alone has none. */
export function sampledColorSource(
  sample: EyedropperSample,
): SampledColorSource | null {
  const target = sample.sourceTarget;
  const doc = getCurrentDoc();
  const graph = useSceneStore.getState().graph;
  const page = doc && graph ? findScenePage(doc, graph) : undefined;
  if (!target || !doc || !graph || !page) return null;
  const context = { pageId: page.id, graph, components: doc.componentIndex };
  const resolved = resolveSceneTarget({ ...context, target });
  if (!resolved) return null;
  if (resolved.node.components.text)
    return textSource(doc, resolved, sample, page.id);
  for (const collection of ['strokes', 'fills'] as const) {
    const items =
      target.kind === 'instance-layer'
        ? collection === 'fills'
          ? resolved.node.components.fills?.fills
          : resolved.node.components.strokes?.strokes
        : resolveInstanceCollectionItemsFromSource(
            context,
            resolved.node,
            collection,
          );
    const index =
      items?.findLastIndex(
        (item) =>
          item.visible &&
          item.opacity > 0 &&
          hasVisibleColor(item.paint) &&
          (collection === 'fills'
            ? fillCoversPoint(resolved.node, sample.sourceLocalPoint)
            : sample.sourceLocalPoint !== undefined &&
              strokeCoversPoint(
                resolved.node,
                item as Stroke,
                sample.sourceLocalPoint,
              )),
      ) ?? -1;
    const item = items?.[index];
    if (!item) continue;
    // Contour geometry cannot attribute pixels in dash gaps. Use raw sampling
    // there until the rasterizer exposes paint-slot coverage.
    if (collection === 'strokes' && (item as Stroke).dashPattern?.length)
      return null;
    // The top painted slot owns attribution even if an underlying slot has a token.
    if (!item.referenceId) return null;
    const bindingTarget: BindingTarget =
      collection === 'fills'
        ? {
            kind: 'fill',
            fillKey: item.referenceId,
            field: 'paint',
            itemIndex: index,
          }
        : {
            kind: 'stroke',
            strokeKey: item.referenceId,
            field: 'paint',
            itemIndex: index,
          };
    const source = doc.valueSourceIndex.getSource({
      pageId: page.id,
      sceneTarget: target,
      bindingTarget,
    });
    return tokenSource(doc, source);
  }
  return null;
}
