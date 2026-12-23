/**
 * The secondary button of the dashboard, Settings and their dialogs: the raised near-white control with
 * the editor's control edge, 30px. It reads its colours from a `.dashboard-surface` scope, so it
 * stays visible on a card as well as on the container: in dark it sits a step above the
 * card's `surface`.
 */
export const SURFACE_BUTTON_CLASS =
  'flex h-[30px] shrink-0 items-center gap-2 rounded-[8px] bg-[var(--dashboard-button)] px-3 text-[13px] font-medium leading-5 text-[var(--dashboard-text)] [box-shadow:var(--app-control-shadow)] transition-colors hover:bg-[var(--dashboard-raised-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-50 disabled:hover:bg-[var(--dashboard-button)] [&_svg]:text-[var(--dashboard-text-secondary)]';
