import type { ReactNode } from 'react';
import { SidebarHeading } from './SidebarHeading';

/**
 * Rows of one kind in a `Sidebar`'s list, under their name where they have one, with what adds to
 * them (`action`) at its end. The rows stand 6px apart and the groups 28px, so each reads as a
 * block of its own.
 */
export function SidebarGroup({
  label,
  action,
  children,
}: {
  label?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role={label ? 'group' : undefined}
      aria-label={label}
      // The list's own 6px between two groups is part of their 28.
      className='mt-[22px] flex min-w-0 flex-col gap-1.5 first:mt-7'
    >
      {label ? (
        <SidebarHeading action={action} className='my-0 h-[30px]'>
          {label}
        </SidebarHeading>
      ) : null}
      {children}
    </div>
  );
}
