import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function MenuIndent({
  className,
  ...props
}: ComponentProps<'div'>) {
  return <div {...props} className={cn('ml-2', className)} />;
}
