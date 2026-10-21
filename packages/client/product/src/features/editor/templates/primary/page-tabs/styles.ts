export const PAGE_GROUP_GEOMETRY_CLASS_NAME = 'h-[30px] rounded-[12px]';

export const PAGE_TAB_HEIGHT_CLASS_NAME = 'h-[30px]';
export const PAGE_TAB_RADIUS_CLASS_NAME = 'rounded-[12px]';
/**
 * Tabs are at most 118px wide and shrink to 86px before the strip scrolls.
 * The full-width strip sizes its scroll viewport to the tabs, capped by the
 * available space minus the new-tab control. An explicit width preserves the
 * intrinsic size even though tab labels are positioned over their surfaces.
 * The 86px floor fits a single-digit Page title plus the 20px trailing control,
 * 22px horizontal padding and 2px gap, with a small font-metric allowance.
 */
export const PAGE_TAB_WIDTH_CLASS_NAME =
  'w-[118px] min-w-[86px] max-w-[118px] flex-[1_1_118px]';

export const PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME = `${PAGE_TAB_HEIGHT_CLASS_NAME} ${PAGE_TAB_RADIUS_CLASS_NAME}`;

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

export const PAGE_STRIP_DROP_RING_CLASS_NAME =
  'ring-2 ring-[var(--page-strip-feedback)]';

/**
 * The split tab — the active page's tab while a side pane shares the window —
 * carries both panes' titles, so it asks for two tabs' worth of room and keeps
 * a floor at which both halves still show a few characters. It narrows with
 * the strip exactly as a single tab does.
 */
export const PAGE_SPLIT_TAB_WIDTH_CLASS_NAME = 'w-[236px] min-w-[144px]';

/**
 * One half of a CONNECTED split tab: the connected tab's vertical geometry
 * (the 32px control, its 6px connector and 1px lap onto the canvas) without
 * its colour — which half reads as active is decided per half. The halves sit
 * on the bar's cutout, so neither paints a surface of its own.
 */
export const PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME =
  'h-[39px] self-start rounded-t-[12px] rounded-b-none pb-[7px]';

/**
 * One half of a FREE-STANDING split tab. The capsule surface belongs to the
 * whole tab (its wrapper), so each half only fills it and rounds its own hover.
 */
export const PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME = 'h-full rounded-[11px]';

/** The pane the keyboard acts on reads at full strength; the other recedes. */
export const PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME = 'text-foreground';
export const PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME =
  'text-foreground-secondary hover:text-foreground';
