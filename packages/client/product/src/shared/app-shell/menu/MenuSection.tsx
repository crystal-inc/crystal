import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function MenuSection({
  className,
  ...props
}: ComponentProps<'div'>) {
  return <div {...props} className={cn('mt-1.5', className)} />;
}
