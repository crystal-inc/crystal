import type { ReactNode } from 'react';
import { moveFocusWithArrows, NAV_ITEM_ATTRIBUTE } from './arrowNavigation';

export function IconRail({
  label,
  role = 'group',
  children,
}: Readonly<{
  label: string;
  role?: 'group' | 'tablist';
  children: ReactNode;
}>) {
  return (
    <div
      role={role}
      aria-label={label}
      aria-orientation={role === 'tablist' ? 'vertical' : undefined}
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
  panelId,
  onSelect,
  children,
}: Readonly<{
  name: string;
  selected: boolean;
  panelId?: string;
  onSelect(): void;
  children: ReactNode;
}>) {
  return (
    <button
      type='button'
      aria-label={name}
      {...(panelId
        ? {
            role: 'tab',
            'aria-controls': panelId,
            'aria-selected': selected,
            title: name,
          }
        : { 'aria-pressed': selected })}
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
