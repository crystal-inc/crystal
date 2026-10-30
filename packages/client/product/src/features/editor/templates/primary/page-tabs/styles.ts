export const PAGE_TAB_RADIUS_CLASS_NAME = 'rounded-[12px]';
/**
 * The active tab — and any tab being renamed — keeps a steady width: at most
 * 118px, shrinking to 94px before the strip scrolls.
 * The full-width strip sizes its scroll viewport to the tabs, capped by the
 * available space minus the new-tab control. An explicit width preserves the
 * intrinsic size even though tab labels are positioned over their surfaces.
 * The 94px floor fits a short Page title plus the 20px trailing control,
 * symmetric 14px padding and a 2px gap, with room for font-metric differences.
 */
export const PAGE_TAB_WIDTH_CLASS_NAME =
  'w-[118px] min-w-[94px] max-w-[118px] flex-[1_1_118px]';

/**
 * An inactive tab is as wide as its title plus its padding and the room its
 * trailing control needs (see `PageTab`), so the gaps between titles are even
 * and the control never covers the title; at most 160px, past which it fades.
 */
export const PAGE_TAB_INACTIVE_WIDTH_CLASS_NAME =
  'w-max min-w-0 max-w-[160px] flex-[0_1_auto]';

export const PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME =
  'bg-[var(--page-tab-active-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]';

/**
 * The active tab is as tall as the ordinary ones, 30px, on the same top and
 * bottom edges. Its connected surface adds a 6px connector and 1px canvas
 * overlap: a 37px box with 7px of bottom padding, so its text and trailing
 * control share the centre of the 30px activation wrapper.
 */
export const PAGE_TAB_CONNECTED_CENTER_CLASS_NAME =
  'h-[37px] self-start rounded-t-[12px] rounded-b-none pb-[7px] text-foreground';

export const PAGE_STRIP_FOCUS_RING_CLASS_NAME =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]';
