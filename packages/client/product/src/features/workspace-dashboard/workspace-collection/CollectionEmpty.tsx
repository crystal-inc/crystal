import type { ReactNode } from 'react';

interface CollectionEmptyProps {
  title: string;
  description: string;
  children?: ReactNode;
}

/**
 * An empty collection, said once and quietly in the middle of the page: what is missing in the
 * primary text, how to fill it in the tertiary, and any action under both.
 */
export function CollectionEmpty({
  title,
  description,
  children,
}: CollectionEmptyProps) {
  return (
    <div className='flex flex-col items-center gap-1 pt-12 text-center'>
      <h2 className='text-[14px] font-semibold leading-5 text-[var(--dashboard-text,var(--foreground))]'>
        {title}
      </h2>
      <p className='max-w-sm text-[13px] leading-5 text-[var(--dashboard-text-tertiary,var(--foreground-muted))]'>
        {description}
      </p>
      {children ? <div className='mt-3'>{children}</div> : null}
    </div>
  );
}
