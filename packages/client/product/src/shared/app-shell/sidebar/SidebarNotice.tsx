import { use, type ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { SidebarContext } from './SidebarContext';

/** What a control says under itself, in line with the rows where it stands in a sidebar. */
export function SidebarNotice({
  role,
  className,
  children,
}: {
  role: 'status' | 'alert';
  className?: string;
  children: ReactNode;
}) {
  const inSidebar = use(SidebarContext) !== null;
  return (
    <p
      role={role}
      className={cn(
        'text-caption text-foreground-muted',
        inSidebar && 'px-[var(--sidebar-row-inset)] py-1',
        className,
      )}
    >
      {children}
    </p>
  );
}
