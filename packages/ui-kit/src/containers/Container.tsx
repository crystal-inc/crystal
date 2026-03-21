import { type JSX } from 'react';
import { cn } from '../utils/cn';

interface ContainerProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export function Container({ children, className, style }: ContainerProps): JSX.Element {
  const defaultStyle: React.CSSProperties = {
    background: 'var(--glass-bg)',
    backdropFilter: `blur(var(--glass-blur)) saturate(180%)`,
    WebkitBackdropFilter: `blur(var(--glass-blur)) saturate(180%)`,
    border: '0.5px solid var(--glass-border)',
    boxShadow: 'var(--glass-shadow)',
  };

  return (
    <div
      className={cn('relative', className)}
      style={{ ...defaultStyle, ...style }}
    >
      {children}
    </div>
  );
}
