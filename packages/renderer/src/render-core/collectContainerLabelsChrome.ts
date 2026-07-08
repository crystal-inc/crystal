/**
 * Walk the scene + presence overrides into the container-label chrome the
 * engine-drawn chrome pass consumes (`FlatChromeLabel[]`). This is the
 * world-space sibling of the live PixiJS `ContainerLabelRenderer`, which paints
 * the same labels in SCREEN space. BOTH consume the ONE shared layout pass
 * (`layoutContainerLabels`) — eligibility + anchor + canvas-measure ellipsis +
 * collision (largest-node-area-first) + min-width gate — so the two TS paths
 * can't drift.
 *
 * THE DECISION (locked): the label READBACK (`measureLabel`) is async, so it
 * can't drive a synchronous per-frame collect. TS therefore does the full label
 * LAYOUT here — including the synchronous canvas `measureText` the legacy
 * renderer used — and emits the FINAL surviving labels with their already-
 * ellipsized text. Rust draws each label dumb at its box's projected top-left
 * (the existing label-draw path, unchanged). The canvas-metrics-vs-Skia-metrics
 * drift is one-character cosmetic on ellipsis (labels are Inter-only, short,
 * single-line) — accepted v1; switching to the `measureLabel` readback is a
 * flip-time precision refinement.
 *
 * Each emitted label record carries the node's WORLD box (`x,y,w,h,rotation`);
 * render-core projects it to the same viewport the tile blit used and anchors
 * the text just above the box's top-left (no swim). The COLOR is resolved
 * TS-side (gray idle → selection accent when selected/hovered → component purple
 * when the node is a component/component-set) and baked straight into the record.
 *
 * LOD: emits NOTHING when `lodFlags.showContainerLabels` is false (zoomed too
 * far out) — the whole layout pass is skipped, matching the renderer.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../core/PresenceProvider';
import type { LodFlags } from '../core/lod';
import type { ViewportState } from '@repo/engine/geometry';
import {
  CONTAINER_LABEL_COLOR_DARK,
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_COMPONENT_COLOR,
  CONTAINER_LABEL_HOVER_ALPHA,
} from '../config';
import {
  layoutContainerLabels,
  type ContainerLabelColors,
  type LabelMeasure,
  type LaidOutContainerLabel,
} from '../rendering/helpers/containerLabelLayout';
import { degToRad, type FlatChromeLabel } from './encodeChrome';

export interface CollectContainerLabelsChromeInputs {
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  viewport: ViewportState;
  selectedIds: Set<string>;
  hoveredId: string | null;
  theme: 'light' | 'dark';
  /**
   * The theme selection accent, 0xRRGGBBAA straight (the chrome-wire format).
   * Labels apply their OWN alpha policy (opaque, or dimmed on hover), so only
   * this accent's RGB is used — the alpha byte is dropped where `colors` is built.
   */
  selectionColor: number;
  /** Drives the LOD gate — labels vanish when `showContainerLabels` is false. */
  lodFlags: LodFlags;
  /**
   * Measure rendered text extent. Injected so the host can supply a real canvas
   * `measureText` (matching the legacy renderer); tests pass a deterministic
   * stub. Returns the screen-space width/height of `text` at `fontSize` CSS px.
   */
  measure: (text: string, fontSize: number) => LabelMeasure;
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

/**
 * Build the container-label chrome records, or an empty array when LOD hides
 * labels. Eligibility / anchor / ellipsis / collision live in the shared
 * `layoutContainerLabels`; this maps its survivors to wire records (world box,
 * rotation via `degToRad`, color as 0xRRGGBBAA straight).
 */
/**
 * Run the shared container-label layout for the chrome inputs — the single pass
 * behind BOTH the drawn labels (`collectContainerLabelsChrome`, below) and the
 * click-to-select hit test (`ChromeProducer.hitTestLabel`), so the two can't
 * drift. Empty when LOD hides labels. Returns the laid-out survivors (screen
 * anchor + measured TEXT extent per label) — the hit test consumes the text
 * extent only, so a label is clickable exactly where its name is painted.
 */
export function laidOutContainerLabels(
  inputs: CollectContainerLabelsChromeInputs,
): LaidOutContainerLabel[] {
  if (!inputs.lodFlags.showContainerLabels) return [];

  const colors: ContainerLabelColors = {
    default: inputs.theme === 'dark' ? CONTAINER_LABEL_COLOR_DARK : CONTAINER_LABEL_COLOR_LIGHT,
    // The accent arrives packed 0xRRGGBBAA; the label color model is 24-bit RGB
    // (each label composes its own alpha below), so drop the accent's alpha byte.
    selection: inputs.selectionColor >>> 8,
    component: CONTAINER_LABEL_COMPONENT_COLOR,
  };

  return layoutContainerLabels({
    graph: inputs.graph,
    presence: inputs.presence,
    worldTransformCache: inputs.worldTransformCache,
    viewport: inputs.viewport,
    selectedIds: inputs.selectedIds,
    hoveredId: inputs.hoveredId,
    colors,
    measure: inputs.measure,
  });
}

export function collectContainerLabelsChrome(
  inputs: CollectContainerLabelsChromeInputs,
): FlatChromeLabel[] {
  return laidOutContainerLabels(inputs).map((l) => {
    // 24-bit fill → 0xRRGGBBAA straight. A hovered-but-unselected label dims to
    // CONTAINER_LABEL_HOVER_ALPHA (matching the live ContainerLabelRenderer's
    // Pixi alpha); everything else is opaque. The wire's only per-label alpha is
    // the color's A byte, so the dim is baked there.
    const alpha =
      l.hovered && !l.selected ? Math.round(CONTAINER_LABEL_HOVER_ALPHA * 255) : 0xff;
    return {
      x: l.world.x,
      y: l.world.y,
      w: l.world.width,
      h: l.world.height,
      rotation: degToRad(l.world.rotationDeg),
      fontSize: l.fontSize,
      color: (((l.color << 8) | alpha) >>> 0),
      selected: l.selected,
      hovered: l.hovered,
      text: l.text,
    };
  });
}
