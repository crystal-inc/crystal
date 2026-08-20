import type { ComponentPropsWithoutRef } from 'react';

export function CollectionPageContent({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={`mt-6 min-h-0 flex-1 overflow-y-auto px-6 ${className}`}
      {...props}
    />
  );
}
