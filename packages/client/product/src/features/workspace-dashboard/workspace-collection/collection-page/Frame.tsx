import type { ComponentPropsWithoutRef } from 'react';

export function CollectionPageFrame({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'section'>) {
  return (
    <section
      className={`flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden px-6 pb-6 ${className}`}
      {...props}
    />
  );
}
