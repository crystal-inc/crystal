import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Glass } from './Glass';

interface PillProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

/** Rounded pill container with glass morphism background. */
export function Pill({ children, className, style }: PillProps): JSX.Element {
  return (
    <Glass style={style}>
      <div className={cn('flex items-center rounded-full p-1', className)}>
        {children}
      </div>
    </Glass>
  );
}
