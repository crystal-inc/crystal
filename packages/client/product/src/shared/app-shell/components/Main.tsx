import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function AppShellMain({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'main'>) {
  return (
    <main
      className={cn('relative flex min-h-0 min-w-0 w-full flex-col', className)}
      style={{
        gridColumn: 2,
        gridRow: 2,
        minWidth: 0,
        width: '100%',
        ...style,
      }}
      {...props}
    >
      {children}
    </main>
  );
}
