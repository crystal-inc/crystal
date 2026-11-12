import { type JSX, type ElementType } from 'react';
import { Tooltip } from '../overlays/Tooltip';
import { cn } from '../utils/cn';

interface IconButtonProps {
  icon: ElementType;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  onMouseUp?: () => void;
  tooltip?: string;
  tooltipSize?: 'default' | 'compact';
  /** Accessible name for the button. Use when the visible content is icon-only
   *  and the tooltip alone shouldn't carry the name (e.g. a `Delete X` action a
   *  test queries by role+name). Falls back to the tooltip when omitted. */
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
  disabled = false,
  onClick,
  onMouseDown,
  onMouseUp,
  tooltip,
  tooltipSize,
  ariaLabel,
  ariaPressed,
  value,
  className,
  size,
  variant = 'default',
}: IconButtonProps): JSX.Element {
  const isCompact = variant === 'compact';
  const iconSize = size ?? (isCompact ? 11 : 18);

  const button = (
    <button
      type='button'
      disabled={disabled}
      onClick={onClick}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      value={value}
      className={cn(
        'flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:cursor-not-allowed disabled:opacity-40',
        isCompact
          ? 'text-foreground-muted enabled:hover:text-foreground'
          : cn(
              'w-8 h-8 rounded-full',
              active
                ? 'text-primary'
                : 'text-foreground-secondary enabled:hover:bg-surface-hover enabled:hover:text-foreground',
            ),
        className,
      )}
    >
      <Icon size={iconSize} />
    </button>
  );
  return tooltip ? (
    <Tooltip label={tooltip} size={tooltipSize}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
