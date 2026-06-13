import type { SnapLine } from '@repo/engine/snapping';
import type {
  FlatChromeBox,
  FlatChromeLabel,
  FlatChromeState,
  FlatCornerHandles,
  FlatMeasureLine,
  FlatPathVertex,
} from './encodeChrome';
import type { CollectedSelectionChrome } from './collectSelectionChrome';

/**
 * Pure builder for the chrome channel's per-frame `FlatChromeState`. The engine
 * gathers the imperatively-pushed chrome inputs each frame the chrome changes,
 * calls this, then `serializeChrome` → `core.setChrome(bytes)`.
 *
 * 7a wired the trivial chrome (marquee rectangle + snap guide lines). 7b.1 adds
 * the SELECTION block: per-node + combined-bbox selection boxes (+ handles) and
 * the size badge, all precomputed by `collectSelectionChrome` (graph-walking,
 * presence-aware) and handed in so this function stays a pure transform. 7b.2
 * adds the HOVER outline (the world box precomputed by `collectHoverChrome`,
 * which owns the move-tool / not-selected gating). Remote cursors slot in next
 * without changing the call shape.
 */

/** A marquee drag's start + current world corners (the gesture's raw state). */
export interface MarqueeDragWorld {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export interface ChromeStateInputs {
  /**
   * Precomputed selection chrome (selection records + size badge) from
   * `collectSelectionChrome`. `null` when nothing is selected.
   */
  selection: CollectedSelectionChrome | null;
  /**
   * Precomputed hover outline (world box) from `collectHoverChrome`, which owns
   * the gating (move tool, hovered, not in selection). `null` when no outline.
   */
  hover: FlatChromeBox | null;
  /**
   * Precomputed corner-radius drag handles from `collectCornerHandlesChrome`,
   * which owns the gating (single node + cornerRadius component + ≥40px screen +
   * no active transform gesture). Empty array when no handles are shown.
   */
  cornerHandles?: readonly FlatCornerHandles[];
  /**
   * Precomputed path-edit overlay vertices from `collectPathEditChrome`, which
   * owns the gating (a node with a `path` component is being path-edited). Empty
   * array when nothing is being edited.
   */
  pathVertices?: readonly FlatPathVertex[];
  /**
   * Precomputed container labels from `collectContainerLabelsChrome`, which owns
   * the full layout (eligibility + anchor + ellipsis + collision + LOD gate).
   * APPENDED to the selection size-badge in the final `labels` array. Empty when
   * LOD hides labels or nothing is eligible.
   */
  containerLabels?: readonly FlatChromeLabel[];
  /**
   * Precomputed live-measurement dimension segments — the union of the drag-gap
   * (`collectMeasurementChrome`, 7c.2), equal-spacing (`collectEqualSpacingChrome`,
   * 7c.3, carrying the `equalMark` flag), and alt-measure
   * (`collectAltMeasureChrome`, 7c.3) collectors. The caller concatenates whichever
   * are active this frame. Empty when no measurement chrome is showing.
   */
  measureLines?: readonly FlatMeasureLine[];
  /**
   * Precomputed red distance-number labels for the measurement segments, from the
   * same collectors as `measureLines`. APPENDED to the final `labels` array (they
   * ride the one Rust label-draw path, red color). Empty when no measurements.
   */
  measureLabels?: readonly FlatChromeLabel[];
  /** Active marquee drag (world corners), or null when not marqueeing. */
  marquee: MarqueeDragWorld | null;
  /** Active snap guides (world-space), from the live transform/drag gesture. */
  snapLines: readonly SnapLine[];
  theme: 'light' | 'dark';
  /** Theme selection accent color, 0xRRGGBBAA straight. */
  selectionColor: number;
  /** Theme primary accent color, 0xRRGGBBAA straight. */
  primaryColor: number;
}

/** Build the per-frame chrome snapshot from the current imperative inputs. */
export function buildChromeState(inputs: ChromeStateInputs): FlatChromeState {
  // The size badge rides the labels array (its own label record); container
  // labels (7b.5) are APPENDED alongside it — both feed the one Rust label-draw
  // path, but they're separate concerns (different anchor zones), so no
  // collision check between them.
  const labels: FlatChromeLabel[] = [];
  if (inputs.selection?.sizeBadge != null) labels.push(inputs.selection.sizeBadge);
  if (inputs.containerLabels) labels.push(...inputs.containerLabels);
  // Measurement distance numbers (7c.2) ride the same label-draw path (red color).
  if (inputs.measureLabels) labels.push(...inputs.measureLabels);

  return {
    selection: inputs.selection?.selection ?? [],
    snapLines: inputs.snapLines.map((line) => ({
      axis: line.axis === 'x' ? 0 : 1,
      value: line.value,
    })),
    marquee:
      inputs.marquee !== null
        ? {
            x: Math.min(inputs.marquee.startX, inputs.marquee.currentX),
            y: Math.min(inputs.marquee.startY, inputs.marquee.currentY),
            w: Math.abs(inputs.marquee.currentX - inputs.marquee.startX),
            h: Math.abs(inputs.marquee.currentY - inputs.marquee.startY),
          }
        : null,
    hover: inputs.hover,
    labels,
    cursors: [],
    cornerHandles: inputs.cornerHandles ? [...inputs.cornerHandles] : [],
    pathVertices: inputs.pathVertices ? [...inputs.pathVertices] : [],
    measureLines: inputs.measureLines ? [...inputs.measureLines] : [],
    selectionColor: inputs.selectionColor >>> 0,
    primaryColor: inputs.primaryColor >>> 0,
    theme: inputs.theme,
  };
}
