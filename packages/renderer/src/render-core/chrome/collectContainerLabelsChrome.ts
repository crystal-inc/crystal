/**
 * Walk the scene + presence overrides into container-label chrome records
 * (`FlatChromeLabel[]`). The collector consumes the shared `layoutContainerLabels`
 * pass for eligibility, anchors, canvas-measured ellipsis, collision ordering,
 * and the fits-an-ellipsis visibility gate.
 *
 * THE DECISION (locked): TS does the full label LAYOUT here — including
 * synchronous canvas `measureText` — and emits the final surviving labels with
 * their already-ellipsized text, because the layout has to answer within the
 * frame that asks for it. The canvas-metrics-vs-Skia-metrics drift on ELLIPSIS
 * is one character at worst (labels are Inter-only, short, single-line), from an
 * advance-width difference under 1%; accepted.
 *
 * The renderer's `measureLabel` readback is sometimes proposed as the way to
 * close that. It is not: it returns an ADVANCE WIDTH and no height, so it
 * answers neither the drift above nor the taller seam documented on
 * `boxLabelPlacement` — and it is not wired to anything in production.
 *
 * Each emitted record carries the RESOLVED PLACEMENT the shared layout produced
 * — the world anchor on the frame's visual top edge, the readable tangent, the
 * outward normal and the gap — so render-core projects and paints that, rather
 * than finding a corner of the box for itself. That is what keeps the painted
 * name, the collision bounds and the click target one answer on a turned frame.
 * The COLOR is resolved TS-side (gray idle → label accent when
 * selected/hovered → component-family label accent for components/instances)
 * and baked straight into the record.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import type { ViewportState } from '@repo/engine/geometry';
import {
  CONTAINER_LABEL_ACTIVE_COLOR,
  CONTAINER_LABEL_COLOR_DARK,
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_HOVER_ALPHA,
  COMPONENT_LABEL_COLOR,
  COMPONENT_SELECTION_COLOR,
  SECTION_LABEL_PILL_DARK,
  SECTION_LABEL_PILL_LIGHT,
} from '../../config';
import {
  restyleContainerLabels,
  layoutPreparedContainerLabels,
  prepareContainerLabels,
  type PreparedContainerLabel,
  type ContainerLabelColors,
  type LabelMeasure,
  type LaidOutContainerLabel,
} from '../../rendering/helpers/containerLabelLayout';
import { labelPlacementFields, type FlatChromeLabel } from './encodeChrome';

export interface CollectContainerLabelsChromeInputs {
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  viewport: ViewportState;
  selectedIds: ReadonlySet<string>;
  hoveredId: string | null;
  theme: 'light' | 'dark';
  workingFrameIds?: ReadonlySet<string>;
  statusIds?: ReadonlySet<string>;
  persistentStatusIds?: ReadonlySet<string>;
  workingStatusIds?: ReadonlySet<string>;
  excludedIds?: ReadonlySet<string>;
  /**
   * Measure rendered text extent. Injected so the host can supply a real canvas
   * `measureText`; tests pass a deterministic
   * stub. Returns the screen-space width/height of `text` at `fontSize` CSS px.
   */
  measure: (text: string, fontSize: number) => LabelMeasure;
  /** The screen window to lay labels out for; the whole page when absent. */
  labelWindow?: { x: number; y: number; width: number; height: number };
}

/**
 * Build a canvas-backed text measurer (the production `measure` callback). Uses
 * an offscreen 2D context with an Inter font string — the same family the labels
 * render in. Height is approximated from the font ascent/descent so the
 * collision AABB has a real second axis. Returns null when no 2D canvas is
 * available (non-DOM host) — callers fall back to a font-size box.
 */
export function createCanvasLabelMeasurer():
  | ((text: string, fontSize: number) => LabelMeasure)
  | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return (text: string, fontSize: number): LabelMeasure => {
    ctx.font = `${fontSize}px Inter, sans-serif`;
    const m = ctx.measureText(text);
    const ascent = m.actualBoundingBoxAscent || fontSize * 0.8;
    const descent = m.actualBoundingBoxDescent || fontSize * 0.2;
    return { width: m.width, height: ascent + descent };
  };
}

function labelColors(
  theme: CollectContainerLabelsChromeInputs['theme'],
): ContainerLabelColors {
  return {
    ordinary: {
      idle:
        theme === 'dark'
          ? CONTAINER_LABEL_COLOR_DARK
          : CONTAINER_LABEL_COLOR_LIGHT,
      active: CONTAINER_LABEL_ACTIVE_COLOR,
    },
    component: {
      idle: COMPONENT_LABEL_COLOR >>> 8,
      active: COMPONENT_SELECTION_COLOR >>> 8,
    },
  };
}

/**
 * The same layout with only its selection and hover paint re-resolved — for a
 * frame on which collision priorities stayed the same.
 */
export function restyledContainerLabels(
  laid: readonly LaidOutContainerLabel[],
  inputs: CollectContainerLabelsChromeInputs,
): LaidOutContainerLabel[] {
  return restyleContainerLabels(laid, {
    graph: inputs.graph,
    selectedIds: inputs.selectedIds,
    hoveredId: inputs.hoveredId,
    colors: labelColors(inputs.theme),
    pill:
      inputs.theme === 'dark'
        ? SECTION_LABEL_PILL_DARK
        : SECTION_LABEL_PILL_LIGHT,
  });
}

/**
 * Run the shared container-label layout for the chrome inputs — the single pass
 * behind BOTH the drawn labels (`collectContainerLabelsChrome`, below) and the
 * click-to-select hit test (`ChromeProducer.hitTestLabel`), so the two can't
 * drift. Returns the laid-out survivors, each
 * carrying its resolved world placement and the screen quad that placement
 * paints into — the hit test consumes that quad, so a name is clickable exactly
 * where it is drawn, on a turned frame as much as on an upright one.
 */
export function laidOutContainerLabels(
  inputs: CollectContainerLabelsChromeInputs,
  prepared?: readonly PreparedContainerLabel[],
): LaidOutContainerLabel[] {
  const colors = labelColors(inputs.theme);

  const sources = prepared ?? prepareContainerLabels(inputs);
  return layoutPreparedContainerLabels(sources, {
    graph: inputs.graph,
    presence: inputs.presence,
    worldTransformCache: inputs.worldTransformCache,
    viewport: inputs.viewport,
    selectedIds: inputs.selectedIds,
    hoveredId: inputs.hoveredId,
    workingFrameIds: inputs.workingFrameIds,
    statusIds: inputs.statusIds,
    persistentStatusIds: inputs.persistentStatusIds,
    workingStatusIds: inputs.workingStatusIds,
    excludedIds: inputs.excludedIds,
    colors,
    pill:
      inputs.theme === 'dark'
        ? SECTION_LABEL_PILL_DARK
        : SECTION_LABEL_PILL_LIGHT,
    measure: inputs.measure,
    ...(inputs.labelWindow ? { window: inputs.labelWindow } : {}),
  });
}

/**
 * The wire records for the laid-out survivors — the placement carried across
 * unchanged, the resolved fill flattened onto the record's one colour field.
 */
export function collectContainerLabelsChrome(
  inputs: CollectContainerLabelsChromeInputs,
  prepared?: readonly PreparedContainerLabel[],
): FlatChromeLabel[] {
  return laidOutContainerLabels(inputs, prepared)
    .filter((label) => label.text)
    .map(containerLabelChrome);
}

export function containerLabelChrome(
  l: LaidOutContainerLabel,
): FlatChromeLabel {
  // 24-bit fill → 0xRRGGBBAA straight. A hovered-but-unselected label dims to
  // CONTAINER_LABEL_HOVER_ALPHA; everything else is opaque. The wire's only
  // per-label alpha is the color's A byte, so the dim is baked there.
  const alpha =
    l.hovered && !l.selected
      ? Math.round(CONTAINER_LABEL_HOVER_ALPHA * 255)
      : 0xff;
  return {
    ...labelPlacementFields(l.placement),
    fontSize: l.fontSize,
    color: ((l.color << 8) | alpha) >>> 0,
    text: l.text,
    fitBasedVisibility: true,
    ...(l.pill ? { pill: l.pill } : {}),
  };
}
