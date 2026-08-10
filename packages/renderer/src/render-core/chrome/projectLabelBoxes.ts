/**
 * Container-LABEL boxes projected into captured device-pixel space, for the
 * SSIM harness's divergence attribution (the sibling of `projectNodeBoxes`,
 * which only covers scene NODES).
 *
 * Container labels are chrome: screen-space text derived from the shared
 * `layoutContainerLabels` pass and rasterized by render-core's Skia `TextBlob`.
 * Their pixels can differ from an approved golden by a couple of pixels of glyph
 * placement or antialiasing, exactly like scene text runs — but a
 * label region overlaps no node AABB, so the attributor saw `kinds: []` and the
 * classifier escalated it to a must-fix parity failure. Worse, the regions ROAM:
 * when surrounding pixels shift (e.g. a compose change), the same label diff
 * merges with a neighboring frame's region (`kinds: [frame]` → re-baseline) or
 * stands alone (`kinds: []` → must-fix) — a nondeterministic gate.
 *
 * The fix: hand the attributor one box per SURVIVING label (same shared layout,
 * same anchor math as the chrome collector), kind `text` with `reBaseline: true` — a
 * label diff then classifies exactly like any other glyph-rasterizer
 * divergence: re-baseline class, surfaced for human sign-off, never a silent
 * pass and never a roaming must-fix.
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import { WorldTransformCache, type ViewportState } from '@repo/engine/geometry';
import type { PresenceProvider } from '../../core/PresenceProvider';
import {
  layoutContainerLabels,
  type LabelMeasure,
} from '../../rendering/helpers/containerLabelLayout';
import type { ProjectedNodeBox } from '../instrumentation/parityAttribution';

/** Margin (device px) padded around each label box — covers AA fringe + the
 *  ≤2px glyph-placement difference between the two text rasterizers. */
const LABEL_BOX_PAD_PX = 3;

export interface ProjectLabelBoxesInputs {
  graph: SceneGraphLike;
  presence: PresenceProvider;
  /** CSS-px viewport (the SAME camera both captures rendered). */
  viewport: ViewportState;
  /** Device-pixel ratio of the captures. */
  dpr: number;
  /** Capture bounds in device px — boxes are clamped/culled to them. */
  deviceWidth: number;
  deviceHeight: number;
}

/**
 * One attribution box per surviving container label, in capture device px.
 * Uses a canvas-2d measure (the collector's convention) — the box is padded,
 * so one-character ellipsis drift from the golden measure is immaterial.
 */
export function projectLabelBoxes(inputs: ProjectLabelBoxesInputs): ProjectedNodeBox[] {
  const { graph, presence, viewport, dpr, deviceWidth, deviceHeight } = inputs;

  const ctx = document.createElement('canvas').getContext('2d');
  const measure = (text: string, fontSize: number): LabelMeasure => {
    if (!ctx) return { width: text.length * fontSize * 0.6, height: fontSize * 1.2 };
    ctx.font = `${fontSize}px Inter, sans-serif`;
    const m = ctx.measureText(text);
    const ascent = m.actualBoundingBoxAscent || fontSize * 0.8;
    const descent = m.actualBoundingBoxDescent || fontSize * 0.2;
    return { width: m.width, height: ascent + descent };
  };

  const labels = layoutContainerLabels({
    graph,
    presence,
    worldTransformCache: new WorldTransformCache(),
    viewport,
    selectedIds: new Set(),
    hoveredId: null,
    // Attribution only cares about geometry — colors are irrelevant here.
    colors: {
      ordinary: { idle: 0, active: 0 },
      component: { idle: 0, active: 0 },
    },
    measure,
  });

  const out: ProjectedNodeBox[] = [];
  for (const label of labels) {
    // The anchor is the text's BOTTOM-left (both renderers' convention).
    const x = label.anchorX * dpr - LABEL_BOX_PAD_PX;
    const y = (label.anchorY - label.screenHeight) * dpr - LABEL_BOX_PAD_PX;
    const width = label.screenWidth * dpr + 2 * LABEL_BOX_PAD_PX;
    const height = label.screenHeight * dpr + 2 * LABEL_BOX_PAD_PX;
    if (x + width < 0 || y + height < 0 || x > deviceWidth || y > deviceHeight) continue;
    out.push({ id: `label:${label.nodeId}`, kind: 'text', x, y, width, height, reBaseline: true });
  }
  return out;
}
