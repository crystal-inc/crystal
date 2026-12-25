import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { SIDEBAR_ROW_SHAPE_CLASS_NAME } from '@/shared/app-shell/sidebar/rowStyles';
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
        'flex w-[57px] shrink-0 flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain border-r p-3 [scrollbar-width:none]',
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
        SIDEBAR_ROW_SHAPE_CLASS_NAME,
        'relative justify-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--rail-focus)]',
        selected
          ? 'bg-[var(--rail-active)] font-medium [box-shadow:var(--app-control-shadow)]'
          : 'text-[var(--rail-muted)] hover:bg-[var(--rail-hover)] hover:text-inherit',
        className,
      )}
    >
      {children}
    </button>
  );
}
