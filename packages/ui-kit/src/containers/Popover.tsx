import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Glass } from './Glass';

interface PopoverProps {
  children: React.ReactNode;
  className?: string;
}

/** Floating popover container with glass morphism background. */
export function Popover({ children, className }: PopoverProps): JSX.Element {
  return (
    <Glass>
      <div className={cn('relative flex flex-col gap-0.5 rounded-3xl p-1.5', className)}>
        {children}
      </div>
    </Glass>
  );
}
