import { type ReactNode, type MouseEvent } from 'react';
import { cn } from '../../../utils/cn';

interface HoverActionProps {
  children: ReactNode;
  onClick?: (e: MouseEvent) => void;
  className?: string;
}

export function HoverAction({ children, onClick, className }: HoverActionProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'shrink-0 flex items-center opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity',
        className,
      )}
    >
      {children}
    </button>
  );
}
