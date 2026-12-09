import { type JSX, type ReactNode } from 'react';
import { cn } from '../utils/cn';

interface RowProps {
  label: string;
  children: ReactNode;
  className?: string;
}

export function Row({ label, children, className }: RowProps): JSX.Element {
  return (
    <div className={cn('flex items-center justify-between', className)}>
      <span className='text-section-label text-foreground-muted'>{label}</span>
      {children}
    </div>
  );
}
