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
 * The fix: hand the attributor one box per SURVIVING label — the screen AABB the
 * shared layout already derived for it — kind `text` with `reBaseline: true`. A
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
import { createCanvasLabelMeasurer } from './collectContainerLabelsChrome';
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
export function projectLabelBoxes(
  inputs: ProjectLabelBoxesInputs,
): ProjectedNodeBox[] {
  const { graph, presence, viewport, dpr, deviceWidth, deviceHeight } = inputs;

  // The chrome collector's own measurer, so the font string and the
  // ascent/descent height are stated once and attribution measures what the
  // drawn labels were measured with. Where there is no 2-D canvas to measure
  // against, a rough box is enough: every box here is padded anyway, and this
  // is a broad phase.
  const measure: (text: string, fontSize: number) => LabelMeasure =
    createCanvasLabelMeasurer() ??
    ((text, fontSize) => ({
      width: text.length * fontSize * 0.6,
      height: fontSize * 1.2,
    }));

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
    // Geometry only: a tag's padding counts, its colours do not.
    pill: { background: 0, border: 0, ink: 0 },
    measure,
  });

  const out: ProjectedNodeBox[] = [];
  for (const label of labels) {
    // The label's own screen AABB — already the bounds of the oriented quad the
    // name is painted into, so a turned frame's label is attributed where its
    // pixels actually are. Attribution is a broad phase, so the AABB (not the
    // quad) is the right shape here.
    const { aabb } = label.bounds;
    const x = aabb.x * dpr - LABEL_BOX_PAD_PX;
    const y = aabb.y * dpr - LABEL_BOX_PAD_PX;
    const width = aabb.width * dpr + 2 * LABEL_BOX_PAD_PX;
    const height = aabb.height * dpr + 2 * LABEL_BOX_PAD_PX;
    if (x + width < 0 || y + height < 0 || x > deviceWidth || y > deviceHeight)
      continue;
    out.push({
      id: `label:${label.nodeId}`,
      kind: 'text',
      x,
      y,
      width,
      height,
      reBaseline: true,
    });
  }
  return out;
}
