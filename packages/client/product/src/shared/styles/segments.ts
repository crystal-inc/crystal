import { cn } from '@repo/ui-kit/utils/cn';

/** Icons to choose one of: a well, and the chosen one raised in it at the well's own size. */
export const SEGMENT_TRACK_CLASS =
  'inline-flex h-[30px] shrink-0 items-center rounded-[8px] bg-[var(--app-well-bg)] [box-shadow:var(--app-track-shadow)]';

export function segmentClass(active: boolean) {
  return cn(
    'flex size-[30px] cursor-pointer items-center justify-center rounded-[8px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
    active
      ? 'bg-[var(--panel-raised-bg)] text-app-ink [box-shadow:var(--app-control-shadow)]'
      : 'text-app-label-muted hover:text-app-ink',
  );
}
