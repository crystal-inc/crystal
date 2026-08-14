import type { ComponentPropsWithoutRef } from 'react';

export function WorkspaceGrid({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'ul'>) {
  return (
    <ul
      className={`grid list-none grid-cols-1 gap-x-4 gap-y-6 p-0 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 ${className}`}
      {...props}
    />
  );
}
