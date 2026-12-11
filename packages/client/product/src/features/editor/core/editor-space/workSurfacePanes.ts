/** A rectangle in the work area's own coordinates (its top-left is 0, 0). */
export interface PaneRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface WorkSurfacePanes {
  /** Main's pane: always a positive rectangle. */
  readonly main: PaneRect;
}

/**
 * Where the canvas sits in the work area — ALWAYS as a pane nested in it.
 *
 * The work area is the page's container; the canvas is never drawn edge to
 * edge in it but in a rounded pane `inset` from its edges. Every consumer —
 * the canvas, the tray around it, its shadow, the camera's visible rect and
 * the chrome floating over it — reads this one answer, so no state has a
 * geometry of its own.
 *
 * `inset` is a parameter rather than a constant read from the shell so this
 * stays a statement about panes; the shell decides how wide a margin is.
 */
export function workSurfacePanes(
  workWidth: number,
  workHeight: number,
  inset: number,
): WorkSurfacePanes {
  return {
    main: {
      left: inset,
      top: inset,
      width: Math.max(0, workWidth - inset * 2),
      height: Math.max(0, workHeight - inset * 2),
    },
  };
}

/** A box's distances from each edge of the work area. */
export interface PaneInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Main pane's box as insets from the work area — the form a containing block
 * wants. Canvas chrome floats in it, keeping the same margins from it.
 */
export function mainPaneInsets(
  workWidth: number,
  workHeight: number,
  panes: WorkSurfacePanes,
): PaneInsets {
  const { main } = panes;
  return {
    top: main.top,
    left: main.left,
    right: Math.max(0, workWidth - (main.left + main.width)),
    bottom: Math.max(0, workHeight - (main.top + main.height)),
  };
}
