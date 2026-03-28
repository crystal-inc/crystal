import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Glass } from './Glass';

interface PanelProps {
  children: React.ReactNode;
  className?: string;
}

/** Rounded panel container with glass morphism background. */
export function Panel({ children, className }: PanelProps): JSX.Element {
  return (
    <Glass>
      <div className={cn('relative rounded-xl p-4', className)}>
        {children}
      </div>
    </Glass>
  );
}
