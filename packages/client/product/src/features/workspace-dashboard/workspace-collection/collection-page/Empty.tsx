import type { ComponentPropsWithoutRef } from 'react';

export function CollectionPageEmpty({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center ${className}`}
      {...props}
    />
  );
}
