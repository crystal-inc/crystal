import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function PanelContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'm-1 flex min-h-0 flex-1 flex-col overflow-hidden',
        className,
      )}
      {...props}
    />
  );
}
