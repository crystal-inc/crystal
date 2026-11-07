import { WORK_SURFACE_TRAY_RADIUS } from './metrics';

/**
 * The card-on-a-tray surface a work-space panel draws its primary block on —
 * the AI composer, the Tokens panel's first-run card. The white card carries
 * the edge the canvas container has, so it reads as one more of the editor's
 * surfaces; the flat tray shows only beneath it, where secondary actions live.
 */

/** The flat tray the card rests on; it casts no shadow of its own. */
export const WORK_SURFACE_TRAY_STYLE = {
  background: 'var(--app-prompt-tray-bg)',
  borderRadius: WORK_SURFACE_TRAY_RADIUS,
} as const;

/** The white card with the canvas container's contour. */
export const WORK_SURFACE_CARD_STYLE = {
  background: 'var(--app-surface-bg)',
  boxShadow: 'var(--app-contour-shadow)',
  borderRadius: WORK_SURFACE_TRAY_RADIUS,
} as const;

/** A quiet text action on the tray strip ("Add images or files"). */
export const WORK_SURFACE_TRAY_ACTION_CLASS =
  'flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-[7px] px-1.5 text-label font-[420] whitespace-nowrap text-app-label-faint transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50';

/** The card's one primary action, in the composer's send-button treatment. */
export const WORK_SURFACE_PRIMARY_ACTION_CLASS =
  'flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[12px] bg-app-inverted px-3 text-label font-medium text-app-inverted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted disabled:cursor-not-allowed disabled:opacity-50';

/** A secondary action beside the primary one: the same shape, drawn as the
 *  white card with the canvas container's contour. */
export const WORK_SURFACE_SECONDARY_ACTION_CLASS =
  'flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[12px] bg-[var(--app-surface-bg)] px-3 text-label font-medium text-foreground shadow-[var(--app-contour-shadow)] transition-colors hover:bg-app-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50';
