/**
 * The Components panel's rows: a compact sidebar list. Rows are 28px with
 * 13px labels; a group's heading starts on the same left edge as its rows'
 * icons, so the eye runs straight down one column. Ink is quiet at rest and
 * full under the pointer; the component selected on the canvas takes the
 * active page's capsule.
 */
export const ROW_CLASS =
  'group/row flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[6px] pr-1.5 text-left text-[13px] font-[450] leading-4 text-foreground-secondary transition-[color,background-color,box-shadow] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** The page strip's active capsule. */
export const ROW_ACTIVE_CLASS =
  'bg-[var(--page-tab-active-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)] hover:bg-[var(--page-tab-active-bg)]';

/** A drop target under a dragged component. */
export const DROP_OVER_CLASS =
  'data-[drop-over]:bg-[var(--page-tab-hover-bg)] data-[drop-over]:text-foreground data-[drop-over]:outline data-[drop-over]:outline-1 data-[drop-over]:outline-[var(--accent)]';

/**
 * A row's leading glyph. As wide as a component's thumbnail, so folder,
 * shared-scope and component labels all start at the same x.
 */
export const ROW_ICON_CLASS =
  'flex h-4 w-5 shrink-0 items-center justify-center text-[var(--page-tab-resource-icon)] transition-colors group-hover/row:text-foreground';

export const ROW_COUNT_CLASS =
  'shrink-0 text-[12px] leading-4 tabular-nums text-foreground-subtle';

/** A group's heading: small and quiet, the rows carry the weight. */
export const CAPTION_CLASS =
  'group/caption flex h-7 min-w-0 select-none items-center gap-1.5 rounded-[6px] pl-2 pr-1.5 text-[12px] font-medium leading-4 text-foreground-subtle';

/** A heading's action, shown when the heading is hovered or focused. */
export const CAPTION_ACTION_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-foreground-subtle opacity-0 transition hover:bg-app-control-hover hover:text-foreground group-hover/caption:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** The inline name field that takes a row's label place while renaming. */
export const RENAME_FIELD_CLASS =
  'h-6 min-w-0 flex-1 rounded-[5px] bg-[var(--panel-input-bg)] px-1.5 text-[13px] font-[450] text-foreground outline-none ring-1 ring-[var(--accent)]';

/** Rows indent by this much per folder level. */
export const INDENT_PX = 16;
/** A row's own inset from the panel's edge — the heading's, too. */
export const ROW_INSET_PX = 8;
