import type { ComponentPropsWithRef, ReactNode } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SIDEBAR_ROW_CLASS_NAME,
  SIDEBAR_ROW_ICON_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';

/**
 * One quick action on the dashboard: a row like the sidebar's beside it.
 * Its icon starts where the prompt's text above it does.
 */
export function ActionRow({
  label,
  icon,
  className,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  readonly label: string;
  /** Replaces the plus for an action that does not create something. */
  readonly icon?: ReactNode;
}) {
  return (
    <button
      type='button'
      {...button}
      className={cn(SIDEBAR_ROW_CLASS_NAME, 'cursor-pointer', className)}
    >
      <span className={cn('flex', SIDEBAR_ROW_ICON_CLASS_NAME)}>
        {icon ?? <Plus aria-hidden='true' size={16} strokeWidth={1.5} />}
      </span>
      <span className='min-w-0 flex-1 truncate'>{label}</span>
    </button>
  );
}
