import {
  ACTIVE_ACTION_CLASS,
  ACTIVE_ACTION_IDLE_CLASS,
} from '@repo/ui-kit/buttons/activeSurface';
import { PROMPT_TRAY_CLASS } from '@/shared/styles/promptSurface';

/**
 * The card-on-a-tray surface a page or a panel draws its primary block on: the dashboard's prompt.
 * The white card is raised with a control's edge; the flat tray shows only beneath it, where
 * secondary actions live.
 */

/** The flat tray the card rests on, with the card's corners. */
export const WORK_SURFACE_TRAY_CLASS = `rounded-[12px] ${PROMPT_TRAY_CLASS}`;

/** The white card. */
export const WORK_SURFACE_CARD_CLASS =
  'rounded-[inherit] bg-[var(--app-prompt-card-bg)] [box-shadow:var(--app-control-shadow)]';

/** A panel's one primary action. */
export const WORK_SURFACE_PRIMARY_ACTION_CLASS = `flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[8px] px-3 text-label font-medium ${ACTIVE_ACTION_CLASS} ${ACTIVE_ACTION_IDLE_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted disabled:cursor-not-allowed`;

/** A secondary action beside the primary one: the same shape, raised in white. */
export const WORK_SURFACE_SECONDARY_ACTION_CLASS =
  'flex h-[30px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[8px] bg-[var(--app-prompt-card-bg)] px-3 text-label font-medium text-foreground [box-shadow:var(--app-control-shadow)] transition-colors hover:bg-app-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50';
