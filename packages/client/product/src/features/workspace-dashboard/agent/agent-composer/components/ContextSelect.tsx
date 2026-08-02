import type { SelectHTMLAttributes } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function ContextSelect({
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'min-w-0 max-w-48 cursor-pointer appearance-none truncate bg-transparent p-0 text-section-label font-medium text-foreground outline-none [field-sizing:content]',
        className,
      )}
      {...props}
    />
  );
}
