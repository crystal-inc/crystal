import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

const baseClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono';

export function VariableInput({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(baseClass, className)} {...props} />;
}

export function VariableSelect({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(baseClass, className)} {...props} />;
}
