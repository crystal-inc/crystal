import type { EditorPaneLayout } from './editorPaneLayout';
import { splitEditorWidth } from './splitEditorWidth';

/** A rectangle in the work area's own coordinates (its top-left is 0, 0). */
export interface PaneRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Which edge of the work area Main's pane sits on while split. */
export type MainPaneSide = 'left' | 'right';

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
  mainSide: MainPaneSide = 'left',
): SplitPaneGeometry {
  const contentWidth = Math.max(0, workWidth - inset * 3);
  const height = Math.max(0, workHeight - inset * 2);
  const { main, side } = splitEditorWidth(contentWidth, layout);
  // A mirrored split keeps each pane's share; only the order across changes.
  const leading = mainSide === 'left' ? main : side;
  const first = { left: inset, top: inset, height };
  const second = { left: inset * 2 + leading, top: inset, height };
  return {
    main:
      mainSide === 'left'
        ? { ...first, width: main }
        : { ...second, width: main },
    gap: { left: inset + leading, width: inset },
    side:
      mainSide === 'left'
        ? { ...second, width: side }
        : { ...first, width: side },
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
  mainSide: MainPaneSide = 'left',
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
    mainSide,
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

/**
 * The panes while a view is dragged over one side of an unsplit work area:
 * exactly the split dropping it opens. The new view's pane is `placeholder`,
 * empty until the drop, and Main has already moved aside to its share.
 */
export function splitDropPreviewPanes(
  workWidth: number,
  workHeight: number,
  layout: EditorPaneLayout | undefined,
  inset: number,
  placeholder: MainPaneSide,
): WorkSurfacePanes {
  return workSurfacePanes(
    workWidth,
    workHeight,
    layout,
    'split',
    inset,
    placeholder === 'left' ? 'right' : 'left',
  );
}

/** A box's distances from each edge of the work area. */
export interface PaneInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** The insets of the smallest box holding every given pane. */
function insetsOf(
  workWidth: number,
  workHeight: number,
  boxes: readonly PaneRect[],
): PaneInsets {
  const first = boxes[0]!;
  const left = Math.min(...boxes.map((box) => box.left));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  return {
    top: first.top,
    left,
    right: Math.max(0, workWidth - right),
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
  const boxes: PaneRect[] = [];
  if (panes.mainVisible && mainIsCanvas) boxes.push(panes.main);
  if (panes.side && spansSide) boxes.push(panes.side);
  return insetsOf(workWidth, workHeight, boxes.length ? boxes : [panes.main]);
}

/** Main pane's own box as insets from the work area — what belongs to Main alone. */
export function mainPaneInsets(
  workWidth: number,
  workHeight: number,
  panes: WorkSurfacePanes,
): PaneInsets {
  return insetsOf(workWidth, workHeight, [panes.main]);
}
