/** Management uses the main Tokens view's 12px / medium labels and 30px controls. */
export const SIDEBAR_HEADING = 'text-label font-medium text-app-label-muted';

/** A quiet creation action, matching Add theme in the main view. */
export const SIDEBAR_QUIET_ROW =
  'flex h-[30px] w-24 shrink-0 items-center justify-center gap-1 rounded-md bg-app-tile px-2 text-label font-medium text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground';

/** A group / Theme row in the Themes area. */
export const SIDEBAR_ROW =
  'flex h-[30px] min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-left text-label font-medium transition-colors';

/** A square icon action beside a row (a group's "+"), quiet like the rows. */
export const SIDEBAR_ICON_BUTTON =
  'flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground';
