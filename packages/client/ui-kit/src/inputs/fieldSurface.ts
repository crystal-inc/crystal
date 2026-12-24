/** The fill of a control that holds a value. */
export const FIELD_FILL = 'var(--app-field-bg)';

/**
 * The surface of a control that holds a value (a number, a choice, a paint) and of a
 * plain button: set off from whatever it stands on by one edge.
 */
export const FIELD_SURFACE_CLASS =
  'bg-[var(--app-field-bg)] shadow-[var(--app-control-shadow)]';

/** A field of the inspector's grid that is pressed rather than typed in: what it says, on one line. */
export const FIELD_BUTTON_CLASS = `flex h-control w-full min-w-0 cursor-pointer items-center rounded-md ${FIELD_SURFACE_CLASS} text-left text-control text-foreground-secondary transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none`;
