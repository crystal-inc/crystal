export const PAGE_GROUP_GEOMETRY_CLASS_NAME = 'h-[30px] rounded-[12px]';

export const PAGE_TAB_HEIGHT_CLASS_NAME = 'h-[30px]';
export const PAGE_TAB_RADIUS_CLASS_NAME = 'rounded-[12px]';
/**
 * How wide a tab is — a BROWSER's answer rather than a label's. Every tab asks
 * for the same comfortable width and they all narrow together as the strip
 * fills, down to a floor past which the strip scrolls instead of shrinking
 * further, so a strip holding two pages reads like a strip rather than like
 * two chips.
 *
 * 118 is 168 — what a tab used to be allowed to grow to — taken down by 30%.
 *
 * Shrinking is the DEFAULT `flex-shrink`, so this deliberately does not say
 * `shrink-0` — every element on the sizing chain (the context-menu trigger,
 * the tab's own wrapper, the button) has to stay shrinkable or the floor is
 * the only width there is.
 */
export const PAGE_TAB_WIDTH_CLASS_NAME = 'w-[118px] min-w-[72px]';

export const PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME = `${PAGE_TAB_HEIGHT_CLASS_NAME} ${PAGE_TAB_RADIUS_CLASS_NAME}`;

export const PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME =
  'bg-[var(--page-tab-active-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]';

/**
 * The active tab once it is CONNECTED to the work surface: a 30px control,
 * followed by a 6px connector flush with the bar's bottom edge, plus the one
 * pixel it laps onto the canvas so no hairline shows through the join — 37px
 * of border box, bottom-anchored.
 *
 * The strip gives ordinary 30px controls 6px above and below. A connected tab
 * starts on that same top edge, then uses seven pixels below its 30px control
 * area for the 6px connector and 1px canvas overlap. The label therefore keeps
 * the same centre as every free-standing control.
 */
export const PAGE_TAB_CONNECTED_CENTER_CLASS_NAME =
  'h-[37px] self-start rounded-t-[12px] rounded-b-none pb-[7px] text-foreground';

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
 * (the 30px control, its 6px connector and 1px lap onto the canvas) without
 * its colour — which half reads as active is decided per half. The halves sit
 * on the bar's cutout, so neither paints a surface of its own.
 */
export const PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME =
  'h-[37px] self-start rounded-t-[12px] rounded-b-none pb-[7px]';

/**
 * One half of a FREE-STANDING split tab. The capsule surface belongs to the
 * whole tab (its wrapper), so each half only fills it and rounds its own hover.
 */
export const PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME = 'h-full rounded-[11px]';

/** The pane the keyboard acts on reads at full strength; the other recedes. */
export const PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME = 'text-foreground';
export const PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME =
  'text-foreground-secondary hover:text-foreground';
