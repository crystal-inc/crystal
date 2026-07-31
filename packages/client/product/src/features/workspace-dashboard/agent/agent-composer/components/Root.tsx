import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function Root({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div className={cn('flex w-full flex-col gap-2', className)} {...props} />
  );
}
