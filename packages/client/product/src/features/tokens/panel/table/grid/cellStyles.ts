import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';

/** The Table's cell vocabulary (spec §3): 28px rows, 0.5px hairlines, 12px text. */
export const TABLE_CLASS =
  'w-full min-w-[520px] table-fixed border-collapse text-label';
export const HEADER_CELL =
  'h-7 border-b-[0.5px] border-[var(--panel-separator)] px-2 text-left text-caption font-medium text-app-label-muted';
export const BODY_CELL =
  'h-7 border-b-[0.5px] border-[var(--panel-separator)] px-1 align-middle whitespace-nowrap';
export const CELL_BUTTON =
  'flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-left text-label text-foreground outline-none hover:bg-app-control-hover focus-visible:ring-1 focus-visible:ring-foreground';
export const CELL_INPUT = `h-7 w-full min-w-0 rounded-md px-2 text-label text-foreground outline-none ${FIELD_SURFACE_CLASS}`;
export const SECTION_ROW =
  'h-9 px-2 text-left text-caption font-medium text-foreground';
export const PATH_HEADING =
  'h-6 px-2 text-left text-caption font-normal text-app-label-muted';
