import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { TITLEBAR_HEIGHT } from '../metrics';

export function AppShellFrame({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'section'>) {
  return (
    <section
      className={cn(
        'relative grid h-screen min-h-0 overflow-hidden',
        className,
      )}
      style={{
        ...style,
        gridTemplateColumns: 'auto minmax(0, 1fr) auto',
        gridTemplateRows: `${TITLEBAR_HEIGHT}px minmax(0, 1fr)`,
      }}
      {...props}
    >
      {children}
    </section>
  );
}
