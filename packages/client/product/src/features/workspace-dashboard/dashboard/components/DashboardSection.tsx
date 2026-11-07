import type { ReactNode } from 'react';

interface DashboardSectionProps {
  /** Names the section for sighted readers and for its landmark alike. */
  title: string;
  /** Right-aligned affordance for the section's own primary action. */
  action?: ReactNode;
  children: ReactNode;
}

/**
 * One band of the dashboard: its heading (`type.heading`, 16/600, in the quieter tertiary
 * text so the greeting and the work lead), an optional action, and whatever the collection renders under it.
 */
export function DashboardSection({
  title,
  action,
  children,
}: DashboardSectionProps) {
  return (
    <section aria-label={title} className='flex min-w-0 flex-col gap-3'>
      <div className='flex h-6 items-center justify-between gap-2 px-0.5'>
        <h2 className='text-[16px] font-semibold leading-6 tracking-[-0.01em] text-[var(--dashboard-text-tertiary)]'>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
