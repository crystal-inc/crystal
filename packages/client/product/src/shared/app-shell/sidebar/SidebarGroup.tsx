import type { ReactNode } from 'react';
import { SidebarHeading } from './SidebarHeading';

/**
 * Rows of one kind in a `Sidebar`'s list, under their name where they have one, with what adds to
 * them (`action`) at its end. The rows stand 1px apart and the groups 12px, with the name of the
 * second as tall as a row.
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
      // The list's own 6px between two groups is part of their 12.
      className='mt-1.5 flex min-w-0 flex-col gap-px first:mt-3'
    >
      {label ? (
        <SidebarHeading
          action={action}
          className='my-0 h-[var(--sidebar-row-height)] pr-2 pl-[var(--sidebar-row-inset)]'
        >
          {label}
        </SidebarHeading>
      ) : null}
      {children}
    </div>
  );
}
