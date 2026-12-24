import type { ComponentProps } from 'react';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { cn } from '@repo/ui-kit/utils/cn';

export const TOKEN_INPUT_CLASS = `h-control px-2 rounded-md text-control text-[var(--foreground)] border-none outline-none focus-visible:ring-1 focus-visible:ring-foreground ${FIELD_SURFACE_CLASS}`;

export function TokenInput({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(TOKEN_INPUT_CLASS, className)} {...props} />;
}
