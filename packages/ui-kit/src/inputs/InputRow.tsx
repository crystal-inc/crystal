import { type JSX } from 'react';
import { cn } from '../utils/cn';

interface InputRowProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Standard row container for panel inputs.
 * Provides consistent height, padding, background, and border radius.
 */
export function InputRow({ children, className }: InputRowProps): JSX.Element {
  return (
    <div
      className={cn('flex items-center gap-1.5 h-7 rounded-md px-2 transition-colors', className)}
      style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      {children}
    </div>
  );
}
