import type { ReactNode } from 'react';
import { SidebarHeading } from '@/shared/app-shell/sidebar/SidebarHeading';

interface DashboardSectionProps {
  /** Names the section for sighted readers and for its landmark alike. */
  title: string;
  /** Right-aligned affordance for the section's own primary action. */
  action?: ReactNode;
  children: ReactNode;
}

/**
 * One band of the dashboard: a quiet heading like the sidebar's, 12px in as every line of the page
 * is, an optional action, and whatever the collection renders under it.
 */
export function DashboardSection({
  title,
  action,
  children,
}: DashboardSectionProps) {
  return (
    <section aria-label={title} className='flex min-w-0 flex-col gap-1'>
      <SidebarHeading action={action} className='my-0 h-[30px] pr-2 pl-3'>
        {title}
      </SidebarHeading>
      {children}
    </section>
  );
}
