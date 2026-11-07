/**
 * A menu in the dashboard's design, laid over the shared menu component: the Import menu's card
 * — `bg.raised`, `radius.xl`, the raised shadow, 4px padding — and its rows — 32px, `radius.lg`,
 * 13/400 in the primary text, transparent until hovered or reached by the keyboard. The shared
 * menu draws its card and rows its own way, so the dashboard restates them here, once, for every
 * menu it opens. It renders in a portal, so it carries the dashboard's token scope itself.
 */
export const DASHBOARD_MENU_CLASS = [
  'dashboard-surface min-w-44 gap-0.5! p-1! rounded-[12px]!',
  'bg-[var(--dashboard-raised)]!',
  'shadow-[var(--dashboard-shadow-raised)]!',
  '[&_[role=menuitem]]:min-h-8! [&_[role=menuitem]]:rounded-[8px]! [&_[role=menuitem]]:px-2! [&_[role=menuitem]]:py-1.5!',
  '[&_[role=menuitem]]:text-[13px]! [&_[role=menuitem]]:font-normal! [&_[role=menuitem]]:leading-5! [&_[role=menuitem]]:text-[var(--dashboard-text)]!',
  '[&_[role=menuitem]]:bg-transparent! [&_[role=menuitem]:hover]:bg-[var(--dashboard-hover)]! [&_[role=menuitem][tabindex="0"]]:bg-[var(--dashboard-hover)]!',
  '[&_[role=menuitem].text-red-400]:text-[var(--dashboard-danger)]!',
  '[&_[role=separator]]:mx-1 [&_[role=separator]]:my-1! [&_[role=separator]]:bg-[var(--dashboard-hover)]!',
].join(' ');
