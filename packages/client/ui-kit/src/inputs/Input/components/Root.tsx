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
        'flex items-center h-control rounded-md px-2 gap-1 text-control group transition-colors',
        state.scrubbing && 'ring-1 ring-foreground',
        className,
      )}
      style={
        variant === 'default'
          ? { background: 'var(--panel-input-bg)' }
          : undefined
      }
    >
      {children}
    </div>
  );
}
