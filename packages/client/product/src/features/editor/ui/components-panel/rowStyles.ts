/**
 * The Components panel's rows, in the page strip's states: muted label ink
 * at rest, full ink under the pointer, and the active page's capsule for the
 * component selected on the canvas. A quiet 11px caption heads each group, as
 * in the dashboard sidebar.
 */
export const ROW_CLASS =
  'group/row flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[8px] pr-2 text-left text-label font-[420] leading-[1.25] text-app-label-muted transition-[color,background-color,box-shadow] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** The page strip's active capsule. */
export const ROW_ACTIVE_CLASS =
  'bg-[var(--page-tab-active-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)] hover:bg-[var(--page-tab-active-bg)]';

/** A drop target under a dragged component. */
export const DROP_OVER_CLASS =
  'data-[drop-over]:bg-[var(--page-tab-hover-bg)] data-[drop-over]:text-foreground data-[drop-over]:outline data-[drop-over]:outline-1 data-[drop-over]:outline-[var(--accent)]';

/** The page strip's resource icon ink, full ink with its row. */
export const ROW_ICON_CLASS =
  'flex size-4 shrink-0 items-center justify-center text-[var(--page-tab-resource-icon)] transition-colors group-hover/row:text-foreground';

export const ROW_COUNT_CLASS =
  'shrink-0 text-[12px] leading-4 tabular-nums text-foreground-subtle';

export const CAPTION_CLASS =
  'flex h-6 min-w-0 select-none items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium leading-4 text-foreground-subtle';

/** The inline name field that takes a row's label place while renaming. */
export const RENAME_FIELD_CLASS =
  'h-6 min-w-0 flex-1 rounded-[5px] bg-[var(--panel-input-bg)] px-1.5 text-label font-[420] text-foreground outline-none ring-1 ring-[var(--accent)]';

/** Rows indent by this much per folder level. */
export const INDENT_PX = 12;
/** A row's own inset from the panel's edge. */
export const ROW_INSET_PX = 8;
/** The chevron column before a folder's icon, which a component row keeps empty. */
export const CHEVRON_COLUMN_PX = 14;
