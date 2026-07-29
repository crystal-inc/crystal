import { type JSX, type ElementType } from 'react';
import { cn } from '../utils/cn';

interface IconButtonProps {
  icon: ElementType;
  active?: boolean;
  onClick?: () => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  onMouseUp?: () => void;
  title?: string;
  /** Accessible name for the button. Use when the visible content is icon-only
   *  and the tooltip alone shouldn't carry the name (e.g. a `Delete X` action a
   *  test queries by role+name). Falls back to `title` when omitted. */
  ariaLabel?: string;
  /** Exposes toggle state when this icon button selects one option. */
  ariaPressed?: boolean;
  /** Semantic value exposed to browser and native accessibility automation. */
  value?: string;
  className?: string;
  size?: number;
  variant?: 'default' | 'compact';
}

export function IconButton({
  icon: Icon,
  active = false,
  onClick,
  onMouseDown,
  onMouseUp,
  title,
  ariaLabel,
  ariaPressed,
  value,
  className,
  size,
  variant = 'default',
}: IconButtonProps): JSX.Element {
  const isCompact = variant === 'compact';
  const iconSize = size ?? (isCompact ? 11 : 18);

  return (
    <button
      type='button'
      onClick={onClick}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      value={value}
      className={cn(
        'flex items-center justify-center transition-colors cursor-pointer shrink-0',
        isCompact
          ? 'text-foreground-muted hover:text-foreground'
          : cn(
              'w-8 h-8 rounded-full',
              active
                ? 'text-primary'
                : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
            ),
        className,
      )}
    >
      <Icon size={iconSize} />
    </button>
  );
}
