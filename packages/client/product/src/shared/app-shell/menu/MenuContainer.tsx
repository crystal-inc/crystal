import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function MenuContainer({
  className,
  ...props
}: ComponentProps<'div'>) {
  return <div {...props} className={cn('flex flex-col px-2', className)} />;
}
