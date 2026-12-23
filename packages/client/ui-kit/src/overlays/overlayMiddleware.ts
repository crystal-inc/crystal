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
 * Keeps the viewport cap without making the positioned element a scroll
 * container, for a surface that scrolls inside it (`MenuCard`).
 */
export const capHeightOnly: SizeOptions['apply'] = ({
  availableHeight,
  elements,
}) => {
  elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
};

/**
 * Shared middleware preset so every anchored overlay fits the viewport
 * identically. `size` caps the floating element's height to the available
 * space (it scrolls inside). This is what stops a tall popover (e.g. the
 * colour picker with its Advanced section open) from overflowing the bottom
 * edge. No hard-coded heights anywhere.
 */
export function overlayMiddleware({
  gap = 4,
  viewportPadding = OVERLAY_VIEWPORT_PADDING,
  attached = false,
  applySize,
}: {
  gap?: number;
  viewportPadding?: number;
  /**
   * Joined to what it opens from: the two share one edge, and it lines up with
   * the other end when there is no room from this one.
   */
  attached?: boolean;
  /** Custom sizing for surfaces that own their scroll container (e.g. selects). */
  applySize?: SizeOptions['apply'];
} = {}): Middleware[] {
  return [
    offset(attached ? -1 : gap),
    // Keep edge alignment on resize; shift supplies the smallest correction.
    // Main-side flipping still handles a trigger too close to an edge.
    flip({ padding: viewportPadding, flipAlignment: attached }),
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
