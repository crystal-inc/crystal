import type { CSSProperties } from 'react';

/**
 * The secondary button of the dashboard's design (`Button / Secondary`): `color.bg.raised` with
 * the ring + drop shadow, 32px, `radius.lg`, 12px sides, 13/500. It reads its colours from a
 * `.dashboard-surface` scope, so it stays visible on a card as well as on the content tray: in
 * dark, `raised` sits a step above the card's `surface`.
 */
export const SURFACE_BUTTON_CLASS =
  'flex h-8 shrink-0 items-center gap-2 rounded-[8px] px-3 text-[13px] font-medium leading-5 text-[var(--dashboard-text)] transition-colors hover:!bg-[var(--dashboard-raised-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-50 disabled:hover:!bg-[var(--dashboard-raised)]';

export const SURFACE_BUTTON_STYLE: CSSProperties = {
  background: 'var(--dashboard-raised)',
  boxShadow: 'var(--dashboard-shadow)',
};
