export const PAGE_TAB_RADIUS_CLASS_NAME = 'rounded-[12px]';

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
