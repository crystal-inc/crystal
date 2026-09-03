import type { ReactNode } from 'react';

interface DashboardSectionProps {
  /** Names the section for sighted readers and for its landmark alike. */
  title: string;
  /** `1` when this section IS the page — the titlebar carries no route title,
   *  so the page's first section names the screen. Defaults to a plain `2`. */
  headingLevel?: 1 | 2;
  /** Right-aligned affordance for the section's own primary action. */
  action?: ReactNode;
  children: ReactNode;
}

/**
 * One band of the dashboard: a heading, an optional action, and whatever the
 * collection renders under it.
 *
 * The dashboard is a single screen made of these, so a new collection is a new
 * section rather than a new route — which is what keeps every collection one
 * scroll apart instead of one navigation apart.
 */
export function DashboardSection({
  title,
  headingLevel = 2,
  action,
  children,
}: DashboardSectionProps) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <section aria-label={title} className='flex min-w-0 flex-col gap-3'>
      <div className='flex min-h-7 items-center justify-between gap-3'>
        <Heading className='text-section-label font-medium uppercase tracking-wide text-foreground-muted'>
          {title}
        </Heading>
        {action}
      </div>
      {children}
    </section>
  );
}
