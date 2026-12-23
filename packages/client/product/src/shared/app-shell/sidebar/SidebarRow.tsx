import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SIDEBAR_ROW_CLASS_NAME,
  SIDEBAR_ROW_ICON_CLASS_NAME,
  SIDEBAR_TRAILING_TEXT_CLASS_NAME,
} from './rowStyles';
import { useSidebar } from './SidebarContext';

/** An icon of the sidebar, from the icon set or drawn for it. */
export type SidebarIcon = ComponentType<{
  size?: number;
  strokeWidth?: number;
  className?: string;
  'aria-hidden'?: 'true';
}>;

/**
 * A row that does something or opens a place, led by its icon. In the folded
 * sidebar only the icon is in sight, and a tooltip carries the label.
 */
export function SidebarRow({
  icon: Icon,
  label,
  trailing,
  shortcut,
  active = false,
  className,
  ...button
}: {
  icon: SidebarIcon;
  label: string;
  /** What the row says at its end, such as a count. */
  trailing?: ReactNode;
  /** The keys that do the same, shown while the row is pointed at. */
  shortcut?: string;
  /** Whether the place it opens is the one on screen. */
  active?: boolean;
} & Omit<ComponentProps<'button'>, 'type' | 'children' | 'aria-current'>) {
  const { open } = useSidebar();
  return (
    <Tooltip text={open ? '' : label} placement='right'>
      <button
        type='button'
        aria-current={active ? 'page' : undefined}
        className={cn('group/keys', SIDEBAR_ROW_CLASS_NAME, className)}
        {...button}
      >
        <Icon
          aria-hidden='true'
          size={16}
          strokeWidth={1.5}
          className={SIDEBAR_ROW_ICON_CLASS_NAME}
        />
        <span className='min-w-0 flex-1 overflow-hidden whitespace-nowrap'>
          {label}
        </span>
        {open ? trailing : null}
        {open && shortcut ? (
          <kbd
            className={cn(
              SIDEBAR_TRAILING_TEXT_CLASS_NAME,
              'opacity-0 group-hover/keys:opacity-100 group-focus-visible/keys:opacity-100',
            )}
          >
            {shortcut}
          </kbd>
        ) : null}
      </button>
    </Tooltip>
  );
}
