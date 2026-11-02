import {
  offset,
  flip,
  shift,
  size,
  type Middleware,
  type SizeOptions,
} from './floating';
import { OVERLAY_VIEWPORT_PADDING } from './constants';

/**
 * Shared middleware preset so every anchored overlay fits the viewport
 * identically. `size` caps the floating element's height to the available
 * space (it scrolls inside) — this is what stops a tall popover (e.g. the
 * colour picker with its Advanced section open) from overflowing the bottom
 * edge. No hard-coded heights anywhere.
 */
export function overlayMiddleware({
  gap = 4,
  viewportPadding = OVERLAY_VIEWPORT_PADDING,
  applySize,
}: {
  gap?: number;
  viewportPadding?: number;
  /** Custom sizing for surfaces that own their scroll container (e.g. selects). */
  applySize?: SizeOptions['apply'];
} = {}): Middleware[] {
  return [
    offset(gap),
    // Keep edge alignment on resize; shift supplies the smallest correction.
    // Main-side flipping still handles a trigger too close to an edge.
    flip({ padding: viewportPadding, flipAlignment: false }),
    shift({ padding: viewportPadding }),
    size({
      padding: viewportPadding,
      apply:
        applySize ??
        (({ availableHeight, elements }) => {
          // Cap to the viewport AND let the floating element scroll, so a tall
          // overlay (or a short viewport) scrolls instead of clipping. `auto`
          // only shows a scrollbar when the cap is actually hit.
          elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
          elements.floating.style.overflowY = 'auto';
        }),
    }),
  ];
}
