import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function MenuSectionLabel({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      className={cn(
        'px-2 pb-2 pt-4 text-section-label font-normal leading-[1.3] text-app-label-muted',
        className,
      )}
    />
  );
}
