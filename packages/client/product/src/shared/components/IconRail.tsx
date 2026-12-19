import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SIDEBAR_LIST,
  SIDEBAR_ROW,
} from '@/shared/app-shell/sidebar/sidebarMetrics';
import { moveFocusWithArrows, NAV_ITEM_ATTRIBUTE } from './arrowNavigation';

export function IconRail({
  label,
  role = 'group',
  className,
  children,
}: Readonly<{
  label: string;
  role?: 'group' | 'tablist';
  className: string;
  children: ReactNode;
}>) {
  return (
    <div
      role={role}
      aria-label={label}
      aria-orientation={role === 'tablist' ? 'vertical' : undefined}
      onKeyDown={moveFocusWithArrows}
      className={cn(
        SIDEBAR_LIST,
        'w-[57px] overflow-x-hidden overscroll-contain border-r p-3 [scrollbar-width:none]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function IconRailItem({
  name,
  selected,
  onSelect,
  panelId,
  className,
  children,
}: Readonly<{
  name: string;
  selected: boolean;
  onSelect(): void;
  panelId?: string;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <button
      type='button'
      aria-label={name}
      title={name}
      {...(panelId
        ? { role: 'tab', 'aria-controls': panelId, 'aria-selected': selected }
        : { 'aria-pressed': selected })}
      tabIndex={selected ? 0 : -1}
      {...{ [NAV_ITEM_ATTRIBUTE]: '' }}
      onClick={onSelect}
      className={cn(
        SIDEBAR_ROW,
        'relative justify-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--rail-focus)]',
        selected
          ? 'bg-[var(--rail-active)] font-medium shadow-[0_0_1px_#0002,0_1px_3px_#0001]'
          : 'text-[var(--rail-muted)] hover:bg-[var(--rail-hover)] hover:text-inherit',
        className,
      )}
    >
      {children}
    </button>
  );
}
