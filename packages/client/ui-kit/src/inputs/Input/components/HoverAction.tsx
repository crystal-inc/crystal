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
        // Collapsed to zero width while idle so it doesn't steal space from the
        // value (it slides in on hover). Without this a hidden bind affordance
        // squeezes narrow numeric fields (e.g. the Fill opacity %).
        'shrink-0 flex items-center w-0 overflow-hidden opacity-0 transition-all duration-150 group-hover:w-4 group-hover:opacity-50 hover:!opacity-100',
        className,
      )}
    >
      {children}
    </button>
  );
}
