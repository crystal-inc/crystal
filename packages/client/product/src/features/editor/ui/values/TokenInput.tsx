import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

const baseClass =
  'h-control px-2 rounded-md text-control bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono';

export function TokenInput({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(baseClass, className)} {...props} />;
}

export function TokenSelect({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(baseClass, className)} {...props} />;
}
