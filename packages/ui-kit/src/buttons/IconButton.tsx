import { type JSX, type ElementType } from 'react';
import { cn } from '../utils/cn';

interface IconButtonProps {
  icon: ElementType;
  active?: boolean;
  onClick?: () => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  onMouseUp?: () => void;
  title?: string;
  className?: string;
  size?: number;
}

export function IconButton({
  icon: Icon,
  active = false,
  onClick,
  onMouseDown,
  onMouseUp,
  title,
  className,
  size = 18,
}: IconButtonProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      title={title}
      className={cn(
        'flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer',
        active
          ? 'bg-primary text-primary-foreground'
          : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
        className,
      )}
    >
      <Icon size={size} />
    </button>
  );
}
