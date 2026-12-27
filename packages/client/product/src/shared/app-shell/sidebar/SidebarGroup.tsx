import type { ReactNode } from 'react';
import { SIDEBAR_PROJECTS_CLASS_NAME } from './rowStyles';
import { SidebarHeading } from './SidebarHeading';

/** Rows of one kind in a `Sidebar`'s list, under their name, with what adds to them (`action`) at its end. */
export function SidebarGroup({
  label,
  action,
  children,
}: {
  label: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role='group'
      aria-label={label}
      className={SIDEBAR_PROJECTS_CLASS_NAME}
    >
      <SidebarHeading action={action}>{label}</SidebarHeading>
      {children}
    </div>
  );
}
