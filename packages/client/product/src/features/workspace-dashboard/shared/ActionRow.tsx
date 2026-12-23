import type { ComponentPropsWithRef, ReactNode } from 'react';
import { ChevronRight, Plus } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { SIDEBAR_ROW_CLASS_NAME } from '@/shared/app-shell/sidebar/rowStyles';

/**
 * One quick action on the dashboard: a row like the sidebar's beside it, with an arrow at its end.
 * Its content stands 12px in, where the prompt's text above it starts.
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
      className={cn(SIDEBAR_ROW_CLASS_NAME, 'cursor-pointer px-3', className)}
    >
      <span className='flex shrink-0'>
        {icon ?? <Plus aria-hidden='true' size={16} strokeWidth={1.5} />}
      </span>
      <span className='min-w-0 flex-1 truncate'>{label}</span>
      <ChevronRight
        aria-hidden='true'
        size={16}
        strokeWidth={1.5}
        className='shrink-0 text-app-label-muted'
      />
    </button>
  );
}
