/** What is in effect, or the one action to take: the raised black button. */
export const ACTIVE_SURFACE_CLASS =
  '[background:var(--app-active-bg)] [box-shadow:var(--app-active-shadow)] text-[var(--app-active-fg)]';

/** The one action to take, pointed at: more light on the same surface. */
export const ACTIVE_ACTION_CLASS = `${ACTIVE_SURFACE_CLASS} enabled:hover:[background:var(--app-active-hover-bg)]`;

/**
 * The one action while there is nothing to do yet: a plain control with faint text, not a faded
 * black one. An action at work (`aria-busy`) stays black.
 */
export const ACTIVE_ACTION_IDLE_CLASS =
  'disabled:not-aria-busy:[background:var(--app-field-bg)] disabled:not-aria-busy:[box-shadow:var(--app-control-shadow)] disabled:not-aria-busy:text-app-label-faint';
