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

/** A box's distances from each edge of the work area. */
export interface PaneInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Where the canvas sits in the work area: what the page's container leaves it
 * once its own rows (the page header) have taken theirs. Every consumer (the
 * canvas, the camera's visible rect and the chrome floating over it) reads
 * this one answer, so no state has a geometry of its own.
 *
 * `insets` is a parameter rather than a constant read from the shell so this
 * stays a statement about panes; the shell decides what surrounds one.
 */
export function workSurfacePanes(
  workWidth: number,
  workHeight: number,
  insets: PaneInsets,
): WorkSurfacePanes {
  return {
    main: {
      left: insets.left,
      top: insets.top,
      width: Math.max(0, workWidth - insets.left - insets.right),
      height: Math.max(0, workHeight - insets.top - insets.bottom),
    },
  };
}

/**
 * Main pane's box as insets from the work area, the form a containing block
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
