export const CANVAS_PLACEMENT_CHANGE = 'canvasplacementchange';

/**
 * Call `moved` whenever a canvas opening is placed somewhere else.
 *
 * A pane can move across the work area at an unchanged size — the split drop
 * preview and a mirrored split slide Main from one side to the other — and a
 * ResizeObserver reports sizes only, so a native output clipped to the old
 * place would keep drawing there. The opening is positioned by its own inline
 * style (`EditorCanvases`), so that style changing is what a move looks like.
 * Returns the stop.
 */
export function observeOpeningPlacement(
  opening: HTMLElement,
  moved: () => void,
): () => void {
  const observer = new MutationObserver(() => moved());
  const observe = () => {
    observer.disconnect();
    const options = { attributes: true, attributeFilter: ['style'] };
    observer.observe(opening, options);
    // The stable canvas opening can move into a new layout box.
    const pane = opening.parentElement?.closest(
      '[data-panel-space-pane], [data-canvas-opening]',
    );
    if (pane) observer.observe(pane, options);
    const group = opening.closest('[data-code-canvas-group]');
    if (group) {
      observer.observe(group, {
        attributes: true,
        attributeFilter: ['style', 'data-code-canvas-group'],
      });
      const groupOpening = group.parentElement?.closest(
        '[data-canvas-opening]',
      );
      if (groupOpening) observer.observe(groupOpening, options);
    }
  };
  const placed = () => {
    observe();
    moved();
  };
  observe();
  opening.addEventListener(CANVAS_PLACEMENT_CHANGE, placed);
  return () => {
    observer.disconnect();
    opening.removeEventListener(CANVAS_PLACEMENT_CHANGE, placed);
  };
}
