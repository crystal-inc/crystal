import { useDocumentQuery } from '../core/useDocumentQuery';

/**
 * The first element matching `selector` that takes up room on screen and can be used. An inert
 * copy (the loading surface draws the editor's tools row inert while a file opens) is skipped.
 */
export function findTourAnchor(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest('[inert]')) continue;
    const { width, height } = element.getBoundingClientRect();
    if (width > 0 && height > 0) return element;
  }
  return null;
}

/**
 * The element a step points at, or `null` until it is on screen. Anchors are selectors so a
 * step can point at what the UI already names: a role, an `aria-label`, an `id`.
 */
export function useTourAnchor(selector: string): HTMLElement | null {
  return useDocumentQuery(() => findTourAnchor(selector));
}
