import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { FILE_PANEL_HEADING_CLASS } from '@/shared/app-shell/filePanelRows';

export const ROW_ACTIVE_CLASS =
  'bg-[var(--editor-list-control)] text-[var(--editor-list-emphasis)] hover:bg-[var(--editor-list-control)]';

export const DROP_OVER_CLASS =
  'data-[drop-over]:bg-[var(--editor-list-hover)] data-[drop-over]:text-[var(--editor-list-emphasis)] data-[drop-over]:outline data-[drop-over]:outline-1 data-[drop-over]:outline-[var(--accent)]';

export const CAPTION_CLASS = `group/caption ${FILE_PANEL_HEADING_CLASS}`;

export const CAPTION_ACTION_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-app-label-muted opacity-0 transition hover:bg-app-control-hover hover:text-foreground group-hover/caption:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

export const RENAME_FIELD_CLASS = `h-6 min-w-0 flex-1 rounded-[5px] px-1.5 text-foreground outline-none ${FIELD_SURFACE_CLASS}`;

export const INDENT_PX = 24;
/** `FILE_PANEL_ROW_CLASS`'s own inset, which a nested row's indent adds to. */
export const ROW_INSET_PX = 8;
