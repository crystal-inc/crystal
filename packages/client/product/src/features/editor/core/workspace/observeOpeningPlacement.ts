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
  observer.observe(opening, { attributes: true, attributeFilter: ['style'] });
  return () => observer.disconnect();
}
