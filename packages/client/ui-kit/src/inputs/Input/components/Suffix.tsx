import { type ReactNode } from 'react';
import { cn } from '../../../utils/cn';

export function Suffix({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn('text-foreground-muted shrink-0', className)}>
      {children}
    </span>
  );
}
