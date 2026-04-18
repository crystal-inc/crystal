import { type ReactNode } from 'react';
import { cn } from '../../../utils/cn';
import { useInputContext } from '../context';

interface RootProps {
  variant?: 'default' | 'inline';
  className?: string;
  children: ReactNode;
}

export function Root({ variant = 'default', className, children }: RootProps) {
  const { state } = useInputContext();

  return (
    <div
      className={cn(
        'flex items-center h-7 rounded-md px-2 gap-1 text-[11px] group transition-colors',
        state.scrubbing && 'ring-1 ring-primary',
        className,
      )}
      style={
        variant === 'default'
          ? { background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }
          : undefined
      }
    >
      {children}
    </div>
  );
}
