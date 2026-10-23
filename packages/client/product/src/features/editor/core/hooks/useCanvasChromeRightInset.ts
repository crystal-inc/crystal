import { useWorkSurfaceLayout } from '../workspace/useWorkSurfacePanes';

/**
 * How far the canvas chrome column stops short of the work area's right edge:
 * at the right edge of the canvases — both panes when the side is a canvas,
 * Main's alone otherwise — so the inspector keeps the same margins from the
 * pane whatever the layout, including a maximized canvas.
 *
 * `inset` is the shell's pane margin (`WORK_SURFACE_PANE_INSET`), passed in so
 * this core hook stays free of shell metrics.
 */
export function useCanvasChromeRightInset(inset: number) {
  const layout = useWorkSurfaceLayout(inset);
  if (!layout) return 0;
  return layout.chrome.right;
}
