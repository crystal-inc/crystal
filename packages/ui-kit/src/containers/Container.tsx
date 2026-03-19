import { type JSX } from 'react';
import { cn } from '../utils/cn';

interface ContainerProps {
  children: React.ReactNode;
  className?: string;
}

export function Container({ children, className }: ContainerProps): JSX.Element {
  return (
    <div
      className={cn(
        'bg-surface-elevated border border-border-elevated',
        className,
      )}
      style={{
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        boxShadow: 'var(--shadow-elevated)',
      }}
    >
      {children}
    </div>
  );
}
