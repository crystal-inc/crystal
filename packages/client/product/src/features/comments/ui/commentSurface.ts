import type { CSSProperties } from 'react';

/**
 * The comment cards wear the dashboard's raised card — `bg.raised`, the raised
 * shadow, `radius.xl` — and carry its token scope themselves (`dashboard-surface`),
 * as the dashboard's floating menus do.
 */
export const COMMENT_CARD_CLASS =
  'dashboard-surface pointer-events-auto absolute rounded-[12px]';
export const COMMENT_CARD_STYLE: CSSProperties = {
  background: 'var(--dashboard-raised)',
  boxShadow: 'var(--dashboard-shadow-raised)',
  color: 'var(--dashboard-text)',
};

/** A quiet row/text action, as the dashboard's menu rows. */
export const COMMENT_GHOST_BUTTON =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2 text-[13px] font-normal text-[var(--dashboard-text-secondary)] transition-colors hover:bg-[var(--dashboard-hover)] hover:text-[var(--dashboard-text)] focus-visible:bg-[var(--dashboard-hover)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40';

/** The primary action: the dashboard's inverse button. */
export const COMMENT_PRIMARY_BUTTON =
  'flex h-7 shrink-0 items-center rounded-[8px] bg-[var(--dashboard-inverse)] px-2.5 text-[13px] font-medium text-[var(--dashboard-on-inverse)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dashboard-text)]/30 disabled:opacity-40';
