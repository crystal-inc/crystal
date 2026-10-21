import type { SnapLine } from '@repo/engine/snapping';
import type {
  FlatAutoLayoutMark,
  FlatChromeCursor,
  FlatChromeHover,
  FlatChromeLabel,
  FlatChromeRect,
  FlatChromeState,
  FlatCornerHandles,
  FlatFocusDim,
  FlatLayoutGrid,
  FlatMeasureLine,
  FlatPathVertex,
  FlatPenGuide,
  FlatRemoteSelection,
} from './encodeChrome';
import { projectSnapLines } from './projectSnapLines';
import type { CollectedSelectionChrome } from './collectSelectionChrome';

/**
 * Pure builder for the chrome channel's per-frame `FlatChromeState`. The engine
 * gathers the imperatively-pushed chrome inputs each frame the chrome changes,
 * calls this, then `serializeChrome` → `core.setChrome(bytes)`.
 *
 * 7a wired the trivial chrome (marquee rectangle + snap guide lines). 7b.1 adds
 * the SELECTION block: per-node outlines + one shared handle-bearing box
 * and its size badge, all precomputed by
 * `collectSelectionChrome` (graph-walking, presence-aware) and handed in so this
 * function stays a pure transform. 7b.2
 * adds the HOVER outline (the world CONTOUR precomputed by `collectHoverChrome`,
 * which owns the move-tool gating). 7f.3 fills the REMOTE channel:
 * `remoteCursors` (the eased positions from `RemoteCursorInterpolator`) onto the
 * `cursors` wire array, and `remoteSelections` (each peer's box in their color)
 * onto the dedicated remote-selection wire path — both additive, the local
 * selection / cursor-empty path is untouched.
 */

/** A marquee drag's start + current world corners (the gesture's raw state). */
export interface MarqueeDragWorld {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export interface ChromeStateInputs {
  autoLayoutMarks?: readonly FlatAutoLayoutMark[];
  autoLayoutLabels?: readonly FlatChromeLabel[];
  /**
   * Precomputed selection chrome (selection records + one shared size badge) from `collectSelectionChrome`. `null` when nothing is selected.
   */
  selection: CollectedSelectionChrome | null;
  /**
   * Precomputed hover outline (the hovered element's world CONTOUR) from
   * `collectHoverChrome`, which owns the gating (move tool, hovered). `null`
   * when no outline. A SELECTED element still gets one — the selection frame is
   * a rectangle with handles, this is the element's own shape.
   */
  hover: FlatChromeHover | null;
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
   *
   * PEN-CREATION (9b.12) also feeds this slot: `collectPenCreationChrome` returns
   * the in-progress pen's vertex squares + last-vertex bezier handles as
   * `pathVertices` (same screen-space shapes as path-edit). Path-edit and
   * pen-creation are mutually exclusive (you can't path-edit a committed node
   * while drawing a new one), so the caller passes whichever is active.
   */
  pathVertices?: readonly FlatPathVertex[];
  /**
   * Precomputed pen-creation affordances from `collectPenCreationChrome` (9b.12):
   * the rubber-band segment (last vertex → cursor) + the vertex hint ring /
   * connect cross. Empty when no pen gesture is in progress.
   */
  penGuides?: readonly FlatPenGuide[];
  /**
   * Precomputed layout-grid overlay bands from `collectLayoutGridsChrome`, which
   * walks EVERY frame-with-grids in the scene (not just the selection — the
   * reference tool shows grids on unselected frames too). Empty when no frame carries a
   * visible layout grid.
   */
  layoutGrids?: readonly FlatLayoutGrid[];
  /** Persistent Component Set wrappers, independent of selection state. */
  componentSetOutlines?: readonly FlatChromeRect[];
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
  /**
   * Remote collaborators' cursors (7f.3) — already EASED world positions from
   * `RemoteCursorInterpolator.tick(now)`, which holds the per-user smoothing
   * state and is ticked by the caller each frame. The builder stays pure: it just
   * forwards the eased positions onto the `cursors` wire array. Empty until
   * multiplayer is live (no remote presences). Omitted defaults to empty.
   */
  remoteCursors?: readonly FlatChromeCursor[];
  /**
   * Remote collaborators' selection boxes (7f.3), each in THAT user's color.
   * Forwarded straight onto the dedicated remote-selection wire path so the local
   * selection draw is untouched. Empty until multiplayer is live. Omitted defaults
   * to empty.
   */
  remoteSelections?: readonly FlatRemoteSelection[];
  /** Active marquee drag (world corners), or null when not marqueeing. */
  marquee: MarqueeDragWorld | null;
  /**
   * Focus mode's clear region (`collectFocusDimChrome`), or null when nothing
   * is focused. Omitted defaults to null.
   */
  focusDim?: FlatFocusDim | null;
  /** Active snap guides (world-space), from the live transform/drag gesture. */
  snapLines: readonly SnapLine[];
  theme: 'light' | 'dark';
  /** Theme selection accent color, 0xRRGGBBAA straight. */
  selectionColor: number;
  /** Component-family selection accent color, 0xRRGGBBAA straight. */
  componentSelectionColor: number;
}

/** Build the per-frame chrome snapshot from the current imperative inputs. */
export function buildChromeState(inputs: ChromeStateInputs): FlatChromeState {
  // The shared size badge rides the labels array; container
  // labels (7b.5) are APPENDED alongside them — both feed the one Rust
  // label-draw path, but they're separate concerns. Where the two describe the
  // SAME box, `collectSelectionChrome` has already placed them on opposite
  // edges of it, so there is no collision check between the arrays here.
  const labels: FlatChromeLabel[] = [];
  if (inputs.selection) labels.push(...inputs.selection.sizeBadges);
  if (inputs.containerLabels) labels.push(...inputs.containerLabels);
  // Measurement distance numbers (7c.2) ride the same label-draw path (red color).
  if (inputs.autoLayoutLabels) labels.push(...inputs.autoLayoutLabels);
  if (inputs.measureLabels) labels.push(...inputs.measureLabels);

  return {
    autoLayoutMarks: inputs.autoLayoutMarks ? [...inputs.autoLayoutMarks] : [],
    selection: inputs.selection?.selection ?? [],
    snapLines: projectSnapLines(inputs.snapLines),
    marquee:
      inputs.marquee !== null
        ? {
            x: Math.min(inputs.marquee.startX, inputs.marquee.currentX),
            y: Math.min(inputs.marquee.startY, inputs.marquee.currentY),
            w: Math.abs(inputs.marquee.currentX - inputs.marquee.startX),
            h: Math.abs(inputs.marquee.currentY - inputs.marquee.startY),
          }
        : null,
    focusDim: inputs.focusDim ?? null,
    hover: inputs.hover,
    labels,
    cursors: inputs.remoteCursors ? [...inputs.remoteCursors] : [],
    cornerHandles: inputs.cornerHandles ? [...inputs.cornerHandles] : [],
    pathVertices: inputs.pathVertices ? [...inputs.pathVertices] : [],
    measureLines: inputs.measureLines ? [...inputs.measureLines] : [],
    remoteSelections: inputs.remoteSelections
      ? [...inputs.remoteSelections]
      : [],
    penGuides: inputs.penGuides ? [...inputs.penGuides] : [],
    layoutGrids: inputs.layoutGrids ? [...inputs.layoutGrids] : [],
    componentSetOutlines: inputs.componentSetOutlines
      ? [...inputs.componentSetOutlines]
      : [],
    selectionColor: inputs.selectionColor >>> 0,
    componentSelectionColor: inputs.componentSelectionColor >>> 0,
    theme: inputs.theme,
  };
}
