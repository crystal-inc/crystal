import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function Surface({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'w-full overflow-hidden rounded-2xl bg-app-surface [box-shadow:var(--app-surface-shadow)]',
        className,
      )}
      {...props}
    />
  );
}
