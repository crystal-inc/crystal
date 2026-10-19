/**
 * Which way a panel is resized.
 *
 * `side` names the edge the panel is anchored to, and that single word answers
 * both questions the resize needs: which AXIS the drag is measured on, and
 * which DIRECTION along it makes the panel bigger. A left-docked panel and a
 * top region behave identically — the handle sits on the far edge and dragging
 * away from the anchor grows them — so they share one rule rather than two.
 */
export type PanelSide = 'left' | 'right' | 'top' | 'bottom';

export type PanelAxis = 'x' | 'y';

/** The axis a side is measured on: width for left/right, height for top/bottom. */
export function panelAxis(side: PanelSide): PanelAxis {
  return side === 'left' || side === 'right' ? 'x' : 'y';
}

/**
 * Whether moving in the axis's POSITIVE direction (right, or down) grows the
 * panel. True for the sides anchored at the origin end — left and top.
 */
export function panelGrowsPositive(side: PanelSide): boolean {
  return side === 'left' || side === 'top';
}

/** Clamp a live panel size; shared by docked panels and proportional splits. */
export function clampPanelSize(
  value: number,
  min: number,
  max: number,
): number {
  return Math.min(max, Math.max(min, value));
}
