import type { ReactNode } from 'react';
import { moveFocusWithArrows, NAV_ITEM_ATTRIBUTE } from './arrowNavigation';

export function IconRail({
  label,
  children,
}: Readonly<{
  label: string;
  children: ReactNode;
}>) {
  return (
    <div
      role='group'
      aria-label={label}
      onKeyDown={moveFocusWithArrows}
      className='flex w-[60px] shrink-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto overscroll-contain border-r border-[var(--panel-separator)] px-3 py-1.5 [scrollbar-width:none]'
    >
      {children}
    </div>
  );
}

export function IconRailItem({
  name,
  selected,
  onSelect,
  children,
}: Readonly<{
  name: string;
  selected: boolean;
  onSelect(): void;
  children: ReactNode;
}>) {
  return (
    <button
      type='button'
      aria-label={name}
      aria-pressed={selected}
      tabIndex={selected ? 0 : -1}
      {...{ [NAV_ITEM_ATTRIBUTE]: '' }}
      onClick={onSelect}
      className={`relative flex size-9 shrink-0 items-center justify-center rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--toast-text)]/30 ${
        selected
          ? 'bg-[var(--app-control-hover-bg)] text-[var(--toast-text)]'
          : 'text-[var(--app-label-muted)]'
      }`}
    >
      {children}
    </button>
  );
}
