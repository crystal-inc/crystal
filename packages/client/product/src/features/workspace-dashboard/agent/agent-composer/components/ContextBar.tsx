import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function ContextBar({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'agent-context-bar-enter flex min-w-0 items-center gap-3 px-1 text-section-label text-app-label-muted',
        className,
      )}
      {...props}
    />
  );
}
