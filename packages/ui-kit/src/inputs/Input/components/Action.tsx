import { type ReactNode, type MouseEvent } from 'react';
import { cn } from '../../../utils/cn';

interface ActionProps {
  children: ReactNode;
  onClick?: (e: MouseEvent) => void;
  className?: string;
}

export function Action({ children, onClick, className }: ActionProps) {
  return (
    <button type="button" onClick={onClick} className={cn('shrink-0 flex items-center', className)}>
      {children}
    </button>
  );
}
