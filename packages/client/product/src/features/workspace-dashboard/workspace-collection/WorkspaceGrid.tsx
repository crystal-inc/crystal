import type { ComponentPropsWithoutRef } from 'react';

export function WorkspaceGrid({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'ul'>) {
  return (
    <ul
      className={`grid list-none grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-5 gap-y-7 p-0 ${className}`}
      {...props}
    />
  );
}
