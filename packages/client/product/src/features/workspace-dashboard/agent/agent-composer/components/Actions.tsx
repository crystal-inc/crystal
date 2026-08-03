import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function Actions({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'flex min-h-9 items-center justify-between gap-3 px-3 pb-2',
        className,
      )}
      {...props}
    />
  );
}
