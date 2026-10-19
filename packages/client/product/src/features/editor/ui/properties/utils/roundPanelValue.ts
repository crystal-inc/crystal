const PANEL_VALUE_PRECISION = 1e10;

/** Stabilize affine floating-point noise before applying the panel's integer display. */
export function roundPanelValue(value: number): number {
  const stable =
    Math.round(value * PANEL_VALUE_PRECISION) / PANEL_VALUE_PRECISION;
  return Math.round(stable);
}
