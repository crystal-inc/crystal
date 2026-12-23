import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';

export const ROW_CLASS =
  'flex h-[30px] w-full min-w-0 cursor-pointer items-center gap-2 rounded-[6px] pr-3 text-left hover:bg-[var(--editor-list-hover)] hover:text-[var(--editor-list-emphasis)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground';

export const ROW_ACTIVE_CLASS =
  'bg-[var(--editor-list-control)] text-[var(--editor-list-emphasis)] hover:bg-[var(--editor-list-control)]';

export const DROP_OVER_CLASS =
  'data-[drop-over]:bg-[var(--editor-list-hover)] data-[drop-over]:text-[var(--editor-list-emphasis)] data-[drop-over]:outline data-[drop-over]:outline-1 data-[drop-over]:outline-[var(--accent)]';

export const ROW_ICON_CLASS = 'grid size-4 shrink-0 place-items-center';

export const ROW_COUNT_CLASS = 'shrink-0 text-[var(--editor-list-text)]';

export const CAPTION_CLASS =
  'group/caption flex h-[30px] min-w-0 select-none items-center gap-1.5 rounded-[6px] px-3 font-medium';

export const CAPTION_ACTION_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-app-label-muted opacity-0 transition hover:bg-app-control-hover hover:text-foreground group-hover/caption:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

export const RENAME_FIELD_CLASS = `h-6 min-w-0 flex-1 rounded-[5px] px-1.5 text-foreground outline-none ${FIELD_SURFACE_CLASS}`;

export const INDENT_PX = 24;
export const ROW_INSET_PX = 12;
