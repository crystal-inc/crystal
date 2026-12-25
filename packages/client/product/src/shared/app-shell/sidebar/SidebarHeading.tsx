import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { SIDEBAR_QUIET_TEXT_CLASS_NAME } from './rowStyles';

/** The quiet name of a run of rows, with what adds to it (`action`) at its end. */
export function SidebarHeading({
  action,
  className,
  children,
}: {
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'mt-[21px] mb-0.5 flex h-5 shrink-0 items-center justify-between pr-1 pl-2',
        className,
      )}
    >
      <h2 className={cn('select-none', SIDEBAR_QUIET_TEXT_CLASS_NAME)}>
        {children}
      </h2>
      {action}
    </div>
  );
}
