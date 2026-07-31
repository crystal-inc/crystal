import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function MenuSectionHeader({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      className={cn(
        'flex items-center px-4 py-2 mt-1.5 text-section-label font-normal leading-[1.3] text-foreground',
        className,
      )}
    />
  );
}
