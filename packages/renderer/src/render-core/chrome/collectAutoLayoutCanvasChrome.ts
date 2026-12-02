import { autoLayoutCanvasPreviewStore } from '../../systems/AutoLayoutCanvasPreviewStore';
import { readAutoLayoutInsertion } from './AutoLayoutInsertionPreview';
import { mapAffinePoint, type Point } from '@repo/engine/geometry';
import {
  resolveInstanceTree,
  resolveSceneTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { FlatAutoLayoutMark, FlatChromeLabel } from './encodeChrome';
import { visibleSceneRead } from '../../rendering/helpers/visibleSceneRead';
import type { RendererSceneRead } from '../../selection/projectSceneSelection';
import type { AutoLayoutCanvasSegment } from './autoLayoutCanvasGeometry';
import {
  isEditableAutoLayoutHandle,
  resolveAutoLayoutCanvasState,
  type AutoLayoutCanvasHandle,
  type AutoLayoutCanvasHit,
} from './autoLayoutCanvasState';

const GAP_COLOR = 0xf24eabff;
const LABEL_FONT_PX = 11;

export interface CollectAutoLayoutCanvasChromeInputs {
  readonly context: SharedEngineContext;
  readonly sceneRead?: RendererSceneRead;
  readonly pointer: Point | null;
  /** Host permission, when present. The current product has no global read-only mode. */
  readonly readOnly?: boolean;
  readonly activeHit?: AutoLayoutCanvasHit | null;
  readonly hoverHit?: AutoLayoutCanvasHit | null;
  /** Labels already placed by selection and container-name chrome. */
  readonly occupiedLabels?: readonly FlatChromeLabel[];
}

export function collectAutoLayoutCanvasChrome(
  inputs: CollectAutoLayoutCanvasChromeInputs,
): { marks: FlatAutoLayoutMark[]; labels: FlatChromeLabel[] } {
  const result: { marks: FlatAutoLayoutMark[]; labels: FlatChromeLabel[] } = {
    marks: [],
    labels: [],
  };
  const selectionColor = inputs.context.state.getTheme().selectionColor;
  const insertion = inputs.readOnly
    ? null
    : readAutoLayoutInsertion(inputs.context);
  if (insertion?.presentation === 'arrow') {
    result.marks = dropArrow(
      insertion.segment,
      inputs.context.state.getViewport().scale,
      selectionColor,
    );
    return result;
  }
  const parentOutline = inputs.readOnly
    ? null
    : selectedChildAutoLayoutParentDash(inputs.context, inputs.sceneRead);
  if (parentOutline) result.marks.push(parentOutline.mark);
  const previewLabels: FlatChromeLabel[] = [];
  for (const preview of autoLayoutCanvasPreviewStore(
    inputs.context,
  ).resolve()) {
    result.marks.push({
      kind: 'content-dash',
      points: preview.points,
      color: selectionColor,
      state: 'emphasized',
    });
    const a = preview.points[preview.axis === 'horizontal' ? 0 : 1];
    const b = preview.points[preview.axis === 'horizontal' ? 1 : 2];
    const scale = inputs.context.state.getViewport().scale;
    const anchorX = (a.x + b.x) / 2;
    const anchorY = (a.y + b.y) / 2;
    const widthPx = preview.label.length * 7 + 12;
    if (Math.hypot(b.x - a.x, b.y - a.y) * scale < widthPx) continue;
    previewLabels.push({
      anchorX,
      anchorY,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      gapPx: 8,
      fontSize: LABEL_FONT_PX,
      color: selectionColor,
      align: 'center',
      text: preview.label,
    });
  }
  if (insertion) {
    const [a, b] = insertion.segment;
    result.marks.push({
      kind: 'insertion-slot',
      points: [a, b, a, b],
      color: selectionColor,
      state: 'emphasized',
    });
  }
  const state = resolveAutoLayoutCanvasState(
    inputs.context,
    inputs.pointer,
    inputs.readOnly,
    inputs.activeHit,
    inputs.sceneRead,
  );
  if (!state) {
    appendPreviewLabels(
      result.labels,
      previewLabels,
      inputs.occupiedLabels,
      inputs.context.state.getViewport().scale,
    );
    return result;
  }
  const { geometry, handles, scale } = state;
  const hit =
    inputs.activeHit || inputs.hoverHit === undefined
      ? state.hit
      : inputs.hoverHit;
  if (!state.selected) {
    // Selecting a child already identifies this parent by its outer edge.
    // Hovering empty space inside that same frame must not add child or
    // content dashes to the selected-child context.
    if (
      parentOutline &&
      sceneTargetKey(parentOutline.target) === sceneTargetKey(state.target)
    ) {
      appendPreviewLabels(
        result.labels,
        previewLabels,
        inputs.occupiedLabels,
        scale,
      );
      return result;
    }
    if (geometry.paddingHandles.some((handle) => handle.value !== 0))
      result.marks.push({
        kind: 'content-dash',
        points: geometry.contentQuad,
        color: selectionColor,
        state: 'emphasized',
      });
    result.marks.push(
      ...state.childQuads.map((points) => ({
        kind: 'content-dash' as const,
        points,
        color: selectionColor,
        state: 'emphasized' as const,
      })),
    );
    appendPreviewLabels(
      result.labels,
      previewLabels,
      inputs.occupiedLabels,
      scale,
    );
    return result;
  }
  // Native paint treats gap-band as a filled spacing quad. Reuse that wire
  // kind for blue padding areas without adding a protocol variant.
  for (const band of geometry.paddingBands) {
    if (hit?.handle.id !== band.id) continue;
    result.marks.push({
      kind: 'gap-band',
      points: band.quad,
      color: selectionColor,
      state: 'emphasized',
    });
  }
  const gapState: FlatAutoLayoutMark['state'] = hit?.handle.id.startsWith(
    'gap:',
  )
    ? 'emphasized'
    : 'quiet';
  if (gapState === 'emphasized') {
    result.marks.push(
      ...geometry.gapBands.map((band) => ({
        kind: 'gap-band' as const,
        points: band.quad,
        color: GAP_COLOR,
        state: gapState,
      })),
    );
  }
  for (const handle of handles) {
    if (!isEditableAutoLayoutHandle(handle)) continue;
    const padding = handle.id.startsWith('padding:');
    const [a, b] = handle.segment;
    result.marks.push({
      kind: padding ? 'padding-handle' : 'gap-handle',
      points: [a, b, a, b],
      color: padding ? selectionColor : GAP_COLOR,
      state: padding
        ? hit?.handle.id === handle.id
          ? 'emphasized'
          : 'quiet'
        : gapState,
    });
  }
  // A zero/negative gap has no area band. While gaps are revealed, represent
  // a hidden knob with a one-pixel seam at its projected logical boundary.
  for (const handle of geometry.gapHandles) {
    if (
      gapState !== 'emphasized' ||
      handles.includes(handle) ||
      geometry.gapBands.some((band) => band.id === handle.id)
    )
      continue;
    const [a, b] = handle.segment;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const dx = -(b.y - a.y) / length / scale / 2;
    const dy = (b.x - a.x) / length / scale / 2;
    result.marks.push({
      kind: 'gap-band',
      points: [
        { x: a.x + dx, y: a.y + dy },
        { x: b.x + dx, y: b.y + dy },
        { x: b.x - dx, y: b.y - dy },
        { x: a.x - dx, y: a.y - dy },
      ],
      color: GAP_COLOR,
      state: gapState,
    });
  }
  if (hit && labelFits(hit.handle, handles, scale)) {
    result.labels.push({
      anchorX: hit.handle.position.x,
      anchorY: hit.handle.position.y,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      gapPx: 8,
      fontSize: LABEL_FONT_PX,
      color: hit.handle.id.startsWith('padding:') ? selectionColor : GAP_COLOR,
      align: 'center',
      text: String(hit.handle.value),
    });
  }
  appendPreviewLabels(
    result.labels,
    previewLabels,
    inputs.occupiedLabels,
    scale,
  );
  return result;
}

/** A screen-sized arrow aimed into the seam between the destination's cards. */
function dropArrow(
  [tip, end]: AutoLayoutCanvasSegment,
  scale: number,
  color: number,
): FlatAutoLayoutMark[] {
  const dx = end.x - tip.x;
  const dy = end.y - tip.y;
  const length = Math.hypot(dx, dy);
  const x = length > 0 ? dx / length / scale : 0;
  const y = length > 0 ? dy / length / scale : 1 / scale;
  const tail = { x: tip.x - 12 * x, y: tip.y - 12 * y };
  const head = { x: tip.x - 5 * x, y: tip.y - 5 * y };
  return [
    tail,
    { x: head.x - 4 * y, y: head.y + 4 * x },
    { x: head.x + 4 * y, y: head.y - 4 * x },
  ].map((point) => ({
    kind: 'insertion-slot',
    points: [point, tip, point, tip],
    color,
    state: 'emphasized',
  }));
}

/** Selection context is independent of hover and can persist off canvas. */
function selectedChildAutoLayoutParentDash(
  context: SharedEngineContext,
  preparedRead?: RendererSceneRead,
): { mark: FlatAutoLayoutMark; target: SceneTarget } | null {
  const { state } = context;
  const selection = state.getSelection();
  const presence = context.presence.getLocalPresence();
  if (
    selection.targets.size !== 1 ||
    state.getActiveTool().activeTool !== 'move' ||
    state.getEditingPathId() !== null ||
    state.getEditingState().nodeId !== null
  )
    return null;
  const target = selection.targets.values().next().value;
  if (!target) return null;
  const sceneRead = preparedRead ?? visibleSceneRead(context, presence);
  // An occurrence tree already contains the selected instance layer and its
  // logical parent. Resolve it once rather than walking the instance twice on
  // every chrome frame.
  const tree =
    target.kind === 'instance-layer'
      ? resolveInstanceTree({
          ...sceneRead,
          instanceId: target.instanceId,
        })
      : null;
  const hierarchy = tree?.hierarchy;
  const child =
    target.kind === 'instance-layer'
      ? hierarchy?.find(target)
      : resolveSceneTarget({ ...sceneRead, target });
  const parentTarget = child?.parentTarget;
  if (!parentTarget) return null;
  // A move can reparent provisionally. Keep context only while it still names
  // the same logical parent; insertion chrome owns the destination otherwise.
  if (presence?.kind === 'drag') {
    const committed = resolveSceneTarget({
      pageId: state.getActivePageId(),
      graph: state.getGraph(),
      components: state.getComponentIndex(),
      target,
    });
    if (
      !committed?.parentTarget ||
      sceneTargetKey(committed.parentTarget) !== sceneTargetKey(parentTarget)
    )
      return null;
  }
  const parent =
    hierarchy && child
      ? hierarchy.parentOf(child)
      : resolveSceneTarget({ ...sceneRead, target: parentTarget });
  if (
    !parent?.node.components.children?.flexLayout ||
    !parent.node.components.appearance.visible
  )
    return null;
  const { width, height } = parent.node.components.transform;
  return {
    target: parentTarget,
    mark: {
      kind: 'content-dash',
      points: [
        mapAffinePoint(parent.worldAffine, { x: 0, y: 0 }),
        mapAffinePoint(parent.worldAffine, { x: width, y: 0 }),
        mapAffinePoint(parent.worldAffine, { x: width, y: height }),
        mapAffinePoint(parent.worldAffine, { x: 0, y: height }),
      ],
      color: state.getTheme().selectionColor,
      state: 'emphasized',
    },
  };
}

interface ScreenLabelBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Conservative screen-space box matching the native label's tangent, align
 * and outward gap. The same viewport pan moves every label equally, so only
 * scale matters when comparing their bounds. */
function screenLabelBox(label: FlatChromeLabel, scale: number): ScreenLabelBox {
  const tangentLength = Math.hypot(label.tangentX, label.tangentY);
  const ux = tangentLength > 0 ? label.tangentX / tangentLength : 1;
  const uy = tangentLength > 0 ? label.tangentY / tangentLength : 0;
  const vx = -uy;
  const vy = ux;
  const outward = vx * label.normalX + vy * label.normalY >= 0 ? 1 : -1;
  const width = label.text.length * label.fontSize * 0.65 + 4;
  const height = label.fontSize * 1.3 + 4;
  const x0 =
    label.align === 'start' ? 0 : label.align === 'end' ? -width : -width / 2;
  const y0 = outward > 0 ? label.gapPx : -label.gapPx - height;
  const anchorX = label.anchorX * scale;
  const anchorY = label.anchorY * scale;
  const corners = [
    [x0, y0],
    [x0 + width, y0],
    [x0 + width, y0 + height],
    [x0, y0 + height],
  ].map(([x, y]) => ({
    x: anchorX + ux * x! + vx * y!,
    y: anchorY + uy * x! + vy * y!,
  }));
  return {
    minX: Math.min(...corners.map((point) => point.x)),
    minY: Math.min(...corners.map((point) => point.y)),
    maxX: Math.max(...corners.map((point) => point.x)),
    maxY: Math.max(...corners.map((point) => point.y)),
  };
}

function boxesOverlap(a: ScreenLabelBox, b: ScreenLabelBox): boolean {
  return (
    a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY
  );
}

function appendPreviewLabels(
  labels: FlatChromeLabel[],
  previews: readonly FlatChromeLabel[],
  occupied: readonly FlatChromeLabel[] | undefined,
  scale: number,
): void {
  const boxes = [...(occupied ?? []), ...labels].map((label) =>
    screenLabelBox(label, scale),
  );
  for (const preview of previews) {
    const box = screenLabelBox(preview, scale);
    if (boxes.some((other) => boxesOverlap(box, other))) continue;
    labels.push(preview);
    boxes.push(box);
  }
}

/** A conservative text box in CSS pixels. Labels disappear before controls;
 * only the hovered label exists, so collisions are with neighboring handles. */
function labelFits(
  handle: AutoLayoutCanvasHandle,
  handles: readonly AutoLayoutCanvasHandle[],
  scale: number,
): boolean {
  const halfWidth = Math.max(12, (String(handle.value).length * 7) / 2) + 6;
  return !handles.some(
    (other) =>
      other.id !== handle.id &&
      Math.abs(other.position.x - handle.position.x) * scale < halfWidth &&
      (other.position.y - handle.position.y) * scale > -LABEL_FONT_PX - 14 &&
      (other.position.y - handle.position.y) * scale < -2,
  );
}
