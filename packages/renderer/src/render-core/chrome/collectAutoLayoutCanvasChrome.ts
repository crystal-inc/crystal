import { autoLayoutCanvasPreviewStore } from '../../systems/AutoLayoutCanvasPreviewStore';
import { readAutoLayoutInsertion } from './AutoLayoutInsertionPreview';
import type { Point } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { FlatAutoLayoutMark, FlatChromeLabel } from './encodeChrome';
import {
  resolveAutoLayoutCanvasState,
  type AutoLayoutCanvasHandle,
  type AutoLayoutCanvasHit,
} from './autoLayoutCanvasState';

const PADDING_COLOR = 0x0d99ffff;
const GAP_COLOR = 0xf24eabff;
const LABEL_FONT_PX = 11;

export interface CollectAutoLayoutCanvasChromeInputs {
  readonly context: SharedEngineContext;
  readonly pointer: Point | null;
  /** Host permission, when present. The current product has no global read-only mode. */
  readonly readOnly?: boolean;
  readonly activeHit?: AutoLayoutCanvasHit | null;
  readonly hoverHit?: AutoLayoutCanvasHit | null;
}

export function collectAutoLayoutCanvasChrome(
  inputs: CollectAutoLayoutCanvasChromeInputs,
): { marks: FlatAutoLayoutMark[]; labels: FlatChromeLabel[] } {
  const result: { marks: FlatAutoLayoutMark[]; labels: FlatChromeLabel[] } = {
    marks: [],
    labels: [],
  };
  for (const preview of autoLayoutCanvasPreviewStore(
    inputs.context,
  ).resolve()) {
    result.marks.push({
      kind: 'content-dash',
      points: preview.points,
      color: PADDING_COLOR,
      state: 'emphasized',
    });
    const a = preview.points[preview.axis === 'horizontal' ? 0 : 1];
    const b = preview.points[preview.axis === 'horizontal' ? 1 : 2];
    const scale = inputs.context.state.getViewport().scale;
    const anchorX = (a.x + b.x) / 2;
    const anchorY = (a.y + b.y) / 2;
    const widthPx = preview.label.length * 7 + 12;
    if (
      Math.hypot(b.x - a.x, b.y - a.y) * scale < widthPx ||
      result.labels.some(
        (label) =>
          Math.abs(label.anchorX - anchorX) * scale < widthPx &&
          Math.abs(label.anchorY - anchorY) * scale < 24,
      )
    )
      continue;
    result.labels.push({
      anchorX,
      anchorY,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      gapPx: 8,
      fontSize: LABEL_FONT_PX,
      color: PADDING_COLOR,
      align: 'center',
      text: preview.label,
    });
  }
  const insertion = inputs.readOnly
    ? null
    : readAutoLayoutInsertion(inputs.context);
  if (insertion) {
    const [a, b] = insertion.segment;
    result.marks.push({
      kind: 'insertion-slot',
      points: [a, b, a, b],
      color: PADDING_COLOR,
      state: 'emphasized',
    });
  }
  const state = resolveAutoLayoutCanvasState(
    inputs.context,
    inputs.pointer,
    inputs.readOnly,
    inputs.activeHit,
  );
  if (!state) return result;
  const { geometry, handles, scale } = state;
  const hit =
    inputs.activeHit || inputs.hoverHit === undefined
      ? state.hit
      : inputs.hoverHit;
  if (!state.selected) {
    if (geometry.paddingHandles.some((handle) => handle.value !== 0))
      result.marks.push({
        kind: 'content-dash',
        points: geometry.contentQuad,
        color: PADDING_COLOR,
        state: 'quiet',
      });
    return result;
  }
  const gapState: FlatAutoLayoutMark['state'] = hit?.handle.id.startsWith(
    'gap:',
  )
    ? 'emphasized'
    : 'quiet';
  result.marks.push(
    ...geometry.gapBands.map((band) => ({
      kind: 'gap-band' as const,
      points: band.quad,
      color: GAP_COLOR,
      state: gapState,
    })),
  );
  for (const handle of handles) {
    const padding = handle.id.startsWith('padding:');
    const [a, b] = handle.segment;
    result.marks.push({
      kind: padding ? 'padding-handle' : 'gap-handle',
      points: [a, b, a, b],
      color: padding ? PADDING_COLOR : GAP_COLOR,
      state: padding
        ? hit?.handle.id === handle.id
          ? 'emphasized'
          : 'quiet'
        : gapState,
    });
  }
  // A zero/negative gap has no area band. When its knob no longer fits,
  // keep a one-pixel translucent seam at the same projected logical boundary.
  for (const handle of geometry.gapHandles) {
    if (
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
      state: 'quiet',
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
      color: hit.handle.id.startsWith('padding:') ? PADDING_COLOR : GAP_COLOR,
      align: 'center',
      text: String(hit.handle.value),
    });
  }
  return result;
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
