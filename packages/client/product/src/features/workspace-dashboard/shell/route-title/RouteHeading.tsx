import type { ReactNode } from 'react';

export function RouteHeading({ children }: { children: ReactNode }) {
  return (
    <h1 className='pointer-events-auto min-w-0 truncate px-3 text-title font-medium text-foreground'>
      {children}
    </h1>
  );
}
