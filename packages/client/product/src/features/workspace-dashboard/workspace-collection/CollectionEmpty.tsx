import type { ReactNode } from 'react';

interface CollectionEmptyProps {
  title: string;
  description: string;
  children?: ReactNode;
}

export function CollectionEmpty({
  title,
  description,
  children,
}: CollectionEmptyProps) {
  return (
    <>
      <h2 className='font-display text-title font-medium text-foreground'>
        {title}
      </h2>
      <p className='max-w-sm text-section-label text-foreground-muted'>
        {description}
      </p>
      {children}
    </>
  );
}
