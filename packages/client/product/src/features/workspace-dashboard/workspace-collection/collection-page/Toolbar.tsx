import type { ComponentPropsWithoutRef } from 'react';

export function CollectionPageToolbar({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      role='toolbar'
      className={`mt-4 flex min-h-7 shrink-0 flex-wrap items-center gap-2 ${className}`}
      {...props}
    />
  );
}
