import type { EditorPaneLayout } from './editorPaneLayout';
import { splitEditorWidth } from './splitEditorWidth';

/** A rectangle in the work area's own coordinates (its top-left is 0, 0). */
export interface PaneRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SplitPaneGeometry {
  readonly main: PaneRect;
  readonly side: PaneRect;
  /** The strip between the panes; the divider handle is centred in it. */
  readonly gap: { readonly left: number; readonly width: number };
  /**
   * The width the two panes share — the work area less the three margins. The
   * layout's shares partition THIS, so a divider drag moves a pane edge by
   * exactly the distance the pointer moves.
   */
  readonly contentWidth: number;
}

/**
 * Where each pane sits while both are on screen: two rectangles NESTED in the
 * work area, each `inset` from its edges and `inset` from each other. The
 * split case of `workSurfacePanes`, which every layout reads.
 *
 * The work area itself stays one surface — the page — and the panes are
 * content laid out inside it. That is why the partition is applied to what is
 * left after the margins rather than to the whole width: the shares say how
 * the panes divide the room they actually have, and the margins are the same
 * whatever the split.
 *
 * `inset` is a parameter rather than a constant read from the shell so this
 * stays a statement about panes; the shell decides how wide a margin is.
 */
export function splitPaneGeometry(
  workWidth: number,
  workHeight: number,
  layout: EditorPaneLayout | undefined,
  inset: number,
): SplitPaneGeometry {
  const contentWidth = Math.max(0, workWidth - inset * 3);
  const height = Math.max(0, workHeight - inset * 2);
  const { main, side } = splitEditorWidth(contentWidth, layout);
  return {
    main: { left: inset, top: inset, width: main, height },
    gap: { left: inset + main, width: inset },
    side: { left: inset * 2 + main, top: inset, width: side, height },
    contentWidth,
  };
}

/** How the side pane is on screen, if at all. */
export type SidePanePresentation = 'none' | 'split' | 'maximized';

export interface WorkSurfacePanes {
  /**
   * Main's pane. Always a positive rectangle, even while the side pane is
   * maximized over it — a hidden canvas keeps a valid host rect, and native
   * visibility, never a zero-sized output, takes it off screen.
   */
  readonly main: PaneRect;
  readonly mainVisible: boolean;
  /** The side pane, or `null` when it is not on screen. */
  readonly side: PaneRect | null;
  /** The strip between two panes on screen, for the divider; else `null`. */
  readonly gap: { readonly left: number; readonly width: number } | null;
  /** The width a divider drag partitions (see `splitPaneGeometry`). */
  readonly contentWidth: number;
}

/**
 * Where the canvases sit in the work area — ALWAYS as panes nested in it.
 *
 * The work area is the page's container; a canvas is never drawn edge to edge
 * in it but in a rounded pane `inset` from its edges. One pane fills that
 * room when nothing is beside Main; two share it, `inset` apart, while split;
 * a maximized side pane takes the whole room and Main's keeps the place it
 * had. Every consumer — the canvases, the tray around them, their shadows,
 * the camera's visible rect and the chrome floating over them — reads this
 * one answer, so no state has a geometry of its own.
 */
export function workSurfacePanes(
  workWidth: number,
  workHeight: number,
  layout: EditorPaneLayout | undefined,
  side: SidePanePresentation,
  inset: number,
): WorkSurfacePanes {
  const room: PaneRect = {
    left: inset,
    top: inset,
    width: Math.max(0, workWidth - inset * 2),
    height: Math.max(0, workHeight - inset * 2),
  };
  if (side === 'none')
    return {
      main: room,
      mainVisible: true,
      side: null,
      gap: null,
      contentWidth: room.width,
    };
  const split = splitPaneGeometry(
    workWidth,
    workHeight,
    layout ? { ...layout, maximizedPaneId: null } : undefined,
    inset,
  );
  if (side === 'maximized')
    return {
      main: split.main,
      mainVisible: false,
      side: room,
      gap: null,
      contentWidth: split.contentWidth,
    };
  return {
    main: split.main,
    mainVisible: true,
    side: split.side,
    gap: split.gap,
    contentWidth: split.contentWidth,
  };
}

/** A box's distances from each edge of the work area. */
export interface PaneInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

function insetsOf(
  workWidth: number,
  workHeight: number,
  first: PaneRect,
  last: PaneRect,
): PaneInsets {
  return {
    top: first.top,
    left: first.left,
    right: Math.max(0, workWidth - (last.left + last.width)),
    bottom: Math.max(0, workHeight - (first.top + first.height)),
  };
}

/**
 * The box canvas chrome floats in, as insets from the work area — the form a
 * containing block wants. Chrome keeps the same margins from this box however
 * the panes are arranged.
 *
 * Two canvases are one editor, so their chrome spans BOTH panes (`spansSide`):
 * the layers panel on the left of Main, the inspector on the right of the side
 * canvas. Anything else beside Main — a browser — is not a canvas, and the
 * chrome stops at Main's own edge rather than float over it.
 */
export function canvasChromeInsets(
  workWidth: number,
  workHeight: number,
  panes: WorkSurfacePanes,
  spansSide: boolean,
  mainIsCanvas = true,
): PaneInsets {
  const first =
    panes.side && spansSide && (!panes.mainVisible || !mainIsCanvas)
      ? panes.side
      : panes.main;
  return insetsOf(
    workWidth,
    workHeight,
    first,
    spansSide && panes.side ? panes.side : first,
  );
}

/** Main pane's own box as insets from the work area — what belongs to Main alone. */
export function mainPaneInsets(
  workWidth: number,
  workHeight: number,
  panes: WorkSurfacePanes,
): PaneInsets {
  return insetsOf(workWidth, workHeight, panes.main, panes.main);
}
