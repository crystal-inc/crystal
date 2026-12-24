/**
 * The columns right of the canvas, Components and Tokens, keep the lines of their own title
 * row: a box stands 12px from both edges, an icon 8px inside it, and a text under the title.
 */
export const FILE_PANEL_INSET_CLASS = 'px-3';

export const FILE_PANEL_TEXT_CLASS =
  'text-[12px] leading-[18px] font-normal tracking-[-0.07px] text-[var(--editor-list-text)]';

/** Rows of one thing stand 1px apart, as the Projects sidebar's do. */
export const FILE_PANEL_LIST_CLASS = 'flex min-w-0 flex-col gap-px';

export const FILE_PANEL_ROW_CLASS =
  'flex h-[30px] w-full min-w-0 cursor-pointer items-center gap-2 rounded-[8px] px-2 text-left transition-colors hover:bg-[var(--editor-list-hover)] hover:text-[var(--editor-list-emphasis)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground';

/** The name of a run of rows. */
export const FILE_PANEL_HEADING_CLASS =
  'flex h-[30px] min-w-0 select-none items-center gap-1.5 rounded-[8px] px-2 font-medium text-[var(--editor-list-emphasis)]';

/** Holds a row's icon, or keeps its place, so every text starts on one line. */
export const FILE_PANEL_ICON_CLASS = 'grid size-4 shrink-0 place-items-center';

/** What a row or a heading says at its end: a value, a count. */
export const FILE_PANEL_TRAILING_CLASS =
  'shrink-0 font-normal tabular-nums text-app-label-muted';
