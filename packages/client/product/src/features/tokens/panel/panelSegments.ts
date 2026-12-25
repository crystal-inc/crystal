/**
 * A segmented control as wide as the panel, one of the fields around it: their height, corners,
 * fill and edge. The fill does not set the chosen segment apart, so the others' text is lighter.
 */
export const PANEL_SEGMENTS_CLASS =
  'h-[30px] rounded-[8px] bg-[var(--app-field-bg)] shadow-[var(--app-control-shadow)] [&>button]:h-full [&>button[aria-pressed=false]:not(:hover)]:text-[var(--app-menu-fg)] [&>button[aria-pressed=true]]:rounded-[8px] [&>button:first-child]:rounded-l-[8px] [&>button:last-child]:rounded-r-[8px]';
