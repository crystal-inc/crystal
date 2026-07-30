import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function MenuNav({ className, ...props }: ComponentProps<'nav'>) {
  return (
    <nav
      {...props}
      className={cn('flex flex-col gap-0.5', className)}
    />
  );
}
