export const PAGE_GROUP_GEOMETRY_CLASS_NAME = 'h-[32px] rounded-xl';

export const PAGE_TAB_HEIGHT_CLASS_NAME = 'h-[28px]';
/* The whole strip carries the SURFACE radius, active or not. The connected tab
   has no choice — it is the work surface reaching up into the bar and has to
   match its corner — and a plain tab sitting beside it at a tighter one would
   make the two read as different objects, which is the one thing a tab strip
   must not do. */
export const PAGE_TAB_RADIUS_CLASS_NAME = 'rounded-xl';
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
 * The active tab once it is CONNECTED to the work surface: a 36px shape flush
 * with the bar's bottom edge, plus the one pixel it laps onto the canvas so no
 * hairline shows through the join — 37px of border box, bottom-anchored.
 *
 * The 6px of bottom padding is what keeps its LABEL on the bar's line rather
 * than on its own. The shape runs 6..43 while a plain tab is `h-[28px]`
 * centred in the strip, so centring the label in the shape would drop it 2.5px
 * below every sibling. Padding the content box back to 6..37 puts its middle
 * where theirs already is.
 */
export const PAGE_TAB_CONNECTED_CENTER_CLASS_NAME =
  'page-tab-connected-surface h-[37px] self-end rounded-t-xl rounded-b-none pb-[6px] text-foreground';

export const PAGE_STRIP_FOCUS_RING_CLASS_NAME =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]';

export const PAGE_STRIP_DROP_RING_CLASS_NAME =
  'ring-2 ring-[var(--page-strip-feedback)]';
