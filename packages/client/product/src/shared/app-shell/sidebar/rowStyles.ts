/** What the label of a section and a quiet row share with the rows: one text size. */
const TEXT_CLASS_NAME = 'text-[13px] leading-5';

/**
 * The shape of a row that is picked from, whatever its colours: an icon and a text. Its measures
 * are the window's (`--sidebar-row-*`): 30px in the editor, 34px on the dashboard.
 */
export const SIDEBAR_ROW_SHAPE_CLASS_NAME = `flex h-[var(--sidebar-row-height)] w-full min-w-0 shrink-0 items-center gap-[var(--sidebar-row-gap)] rounded-[10px] px-[var(--sidebar-row-inset)] text-left ${TEXT_CLASS_NAME}`;

/** The icon that leads a row. */
export const SIDEBAR_ROW_ICON_CLASS_NAME =
  'shrink-0 text-[var(--sidebar-row-icon)]';

/**
 * A row of the sidebar: an icon and a text. Every row that can be pressed
 * reads the same, wherever it stands; the one that is open is on the control's
 * grey and a step heavier, so no other has to look faded to say it is not. A row with a control of its own
 * beside it sits in a `group/row`, so pointing at that control still points at
 * the row.
 */
export const SIDEBAR_ROW_CLASS_NAME = `${SIDEBAR_ROW_SHAPE_CLASS_NAME} font-(--sidebar-row-weight) text-[var(--sidebar-row-text)] transition-colors hover:bg-[var(--editor-list-hover)] group-hover/row:bg-[var(--editor-list-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:pointer-events-none disabled:opacity-50 aria-[current=page]:bg-[var(--editor-list-control)] aria-[current=page]:text-[var(--sidebar-row-text)] aria-[current=page]:font-medium aria-pressed:bg-[var(--editor-list-control)] aria-pressed:text-[var(--sidebar-row-text)]`;

/** A row of what belongs to the row above it: its icon stands under that one's text. */
export const SIDEBAR_CHILD_ROW_CLASS_NAME = `${SIDEBAR_ROW_CLASS_NAME} pl-8`;

/** What is only read, not pressed: a section's label, a list with nothing in it. */
export const SIDEBAR_QUIET_TEXT_CLASS_NAME = `${TEXT_CLASS_NAME} text-[var(--editor-list-label)]`;

/**
 * The search among the rows, over the row's own style: a row at rest, and once
 * pointed at the field every other search is, with its corners.
 */
export const SIDEBAR_SEARCH_ROW_CLASS_NAME =
  'rounded-[8px] [transition:background-color_150ms,box-shadow_150ms] hover:bg-[var(--app-field-bg)] hover:[box-shadow:var(--app-control-shadow)]';

/** A row that opens a search of its own, over the row's style: that field, with its quiet text. */
export const SIDEBAR_FIELD_CLASS_NAME =
  'rounded-[8px] font-normal text-[var(--editor-list-label)] bg-[var(--app-field-bg)] [box-shadow:var(--app-control-shadow)] hover:bg-[var(--app-field-bg)]';

/** What a row says at its end: a shortcut, a count. */
export const SIDEBAR_TRAILING_TEXT_CLASS_NAME =
  'shrink-0 font-sans text-[11px] leading-4 font-normal tabular-nums text-[var(--editor-list-label)]';

/** Rows of one thing (a project's chats, what can be started) stand 1px apart. */
export const SIDEBAR_LIST_CLASS_NAME = 'flex min-w-0 flex-col gap-px';

/** Projects stand clear of each other, so the open one reads as one block with its chats. */
export const SIDEBAR_PROJECTS_CLASS_NAME = 'flex min-w-0 flex-col gap-1.5';
