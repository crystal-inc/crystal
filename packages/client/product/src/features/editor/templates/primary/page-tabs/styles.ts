export const PAGE_TAB_RADIUS_CLASS_NAME = 'rounded-[12px]';
/**
 * Tabs are at most 118px wide and shrink to 86px before the strip scrolls.
 * The full-width strip sizes its scroll viewport to the tabs, capped by the
 * available space minus the new-tab control. An explicit width preserves the
 * intrinsic size even though tab labels are positioned over their surfaces.
 * The 86px floor fits a short Page title plus the 20px trailing control,
 * symmetric 10px padding and a 2px gap, with room for font-metric differences.
 */
export const PAGE_TAB_WIDTH_CLASS_NAME =
  'w-[118px] min-w-[86px] max-w-[118px] flex-[1_1_118px]';

export const PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME =
  'bg-[var(--page-tab-active-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]';

/**
 * The active tab is 32px tall, rising 2px above ordinary 30px tabs while
 * keeping their bottom edge. Its connected surface adds a 6px connector and
 * 1px canvas overlap: a 39px box with 7px of bottom padding, so its text and
 * trailing control share the centre of the 32px activation wrapper.
 */
export const PAGE_TAB_CONNECTED_CENTER_CLASS_NAME =
  'h-[39px] self-start rounded-t-[12px] rounded-b-none pb-[7px] text-foreground';

export const PAGE_STRIP_FOCUS_RING_CLASS_NAME =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]';
