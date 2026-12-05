export const TOP_BAR_BUTTON_HOVER_CLASS_NAME =
  'hover:bg-app-control-hover hover:text-foreground';

const TOP_BAR_BUTTON_SURFACE_CLASS_NAME =
  `shrink-0 items-center rounded-[9px] text-foreground-secondary transition-[color,background-color,transform] ${TOP_BAR_BUTTON_HOVER_CLASS_NAME} active:scale-95`;

const TOP_BAR_BUTTON_FOCUS_CLASS_NAME =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

export const TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME = `flex size-[30px] justify-center ${TOP_BAR_BUTTON_SURFACE_CLASS_NAME}`;

export const TOP_BAR_ICON_BUTTON_CLASS_NAME = `${TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME} ${TOP_BAR_BUTTON_FOCUS_CLASS_NAME}`;

/** A labelled top-bar action: icon-button metrics and states, sized to its text. */
export const TOP_BAR_TEXT_BUTTON_CLASS_NAME = `flex h-[30px] px-2 text-label font-medium ${TOP_BAR_BUTTON_SURFACE_CLASS_NAME} ${TOP_BAR_BUTTON_FOCUS_CLASS_NAME} motion-reduce:transition-none motion-reduce:active:scale-100`;

/** Shared divider between titlebar navigation and action clusters. */
export const TOP_BAR_SEPARATOR_CLASS_NAME =
  'h-4 w-px shrink-0 bg-foreground/15';
